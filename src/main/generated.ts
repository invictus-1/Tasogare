import { app } from 'electron'
import { lookup } from 'node:dns/promises'
import { get, type RequestOptions } from 'node:https'
import { BlockList, isIP } from 'node:net'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { key } from '@shared/words'

// Pictures made during chats (by the Pictures tool, or by an image model answering itself),
// kept in Tasogare's data folder and served to the window as twilight-bg://generated/<file>.

const TYPES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' }
const EXT: Record<string, string> = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp' }

export const generatedFolder = (): string => join(app.getPath('userData'), 'generated')

/** A generated picture's bytes, by file name only (nothing outside the folder can be asked for). */
export async function readGenerated(file: string): Promise<{ data: Buffer; type: string } | null> {
  const name = basename(file)
  const type = TYPES[extname(name).toLowerCase()]
  if (!type) return null
  try {
    return { data: await readFile(join(generatedFolder(), name)), type }
  } catch {
    return null
  }
}

export async function savePicture(data: Buffer, type: string): Promise<string> {
  await mkdir(generatedFolder(), { recursive: true })
  const file = `${randomUUID()}${EXT[type] ?? '.png'}`
  await writeFile(join(generatedFolder(), file), data)
  return file
}

/** A data: URL or an address a server gave, saved; returns the file name. */
const MAX_PICTURE = 60 * 1024 * 1024

// Image models often answer with a link on a server of their own (DALL·E's is a storage server),
// so the link may be on any server, but only over HTTPS, at an address on the public internet, with
// that address kept for the download, no redirects and only so much of a picture. So an address on
// this PC or your network can't be read through it and sent on with the chat.
const refused = key('The picture must come directly from a public HTTPS server.')
const tooBig = key('The picture was too big to keep.')
const invalid = key("What came back wasn't a supported picture, so it wasn't kept.")
const ipv4 = new BlockList()
for (const [address, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]
] as const) ipv4.addSubnet(address, bits)
const global6 = new BlockList()
global6.addSubnet('2000::', 3, 'ipv6')
const special6 = new BlockList()
for (const [address, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const)
  special6.addSubnet(address, bits, 'ipv6')

function publicNumber(address: string): boolean {
  if (isIP(address) === 4) return !ipv4.check(address)
  return isIP(address) === 6 && !address.includes('%') && global6.check(address, 'ipv6') && !special6.check(address, 'ipv6')
}

export async function savePictureFrom(url: string, signal?: AbortSignal): Promise<string> {
  signal?.throwIfAborted()
  if (typeof url !== 'string' || url.length > (MAX_PICTURE * 4) / 3 + MAX_PICTURE / 32 + 64) throw new Error(tooBig)
  // Base64 may come broken into lines, which say nothing.
  const m = /^data:(image\/(?:png|jpeg|webp));base64,([a-z0-9+/=\s]+)$/i.exec(url)
  if (m) {
    const text = m[2].replace(/\s+/g, '')
    if (!/^[a-z0-9+/]+={0,2}$/i.test(text)) throw new Error(invalid)
    const bytes = Buffer.from(text, 'base64')
    if (!bytes.length || bytes.length > MAX_PICTURE) throw new Error(invalid)
    return savePicture(bytes, m[1].toLowerCase())
  }
  if (url.length > 16384 || !URL.canParse(url)) throw new Error(refused)
  const target = new URL(url)
  if (target.protocol !== 'https:' || target.username || target.password) throw new Error(refused)
  const name = target.hostname.replace(/^\[|\]$/g, '')
  const family = isIP(name)
  if (!family && (!name.includes('.') || /(?:^|\.)(?:local|localhost|internal|lan|home|home\.arpa)\.?$/i.test(name))) throw new Error(refused)
  const timer = AbortSignal.timeout(30000)
  const stop = signal ? AbortSignal.any([signal, timer]) : timer
  const answers = family ? [{ address: name, family }] : await lookup(name, { all: true })
  stop.throwIfAborted()
  if (!answers.length || !answers.every(a => publicNumber(a.address))) throw new Error(refused)
  const pin = answers[0]
  // A fresh socket, checked IP and original TLS hostname. No redirects, cookies, proxy or key.
  const { bytes, type } = await new Promise<{ bytes: Buffer; type: string }>((resolve, reject) => {
    const options: RequestOptions & { autoSelectFamily: false } = {
      signal: stop, agent: false, family: pin.family, autoSelectFamily: false,
      lookup: (_host, _opts, done) => done(null, pin.address, pin.family)
    }
    const req = get(target, options, res => {
      const type = res.headers['content-type']?.split(';')[0].trim().toLowerCase() ?? ''
      const fail = (reason: string): void => { reject(new Error(reason)); res.destroy() }
      res.on('error', reject)
      res.on('aborted', () => reject(new Error(invalid)))
      if (res.statusCode !== 200) return fail(refused)
      if (!Object.hasOwn(EXT, type) || (res.headers['content-encoding'] && res.headers['content-encoding'] !== 'identity')) return fail(invalid)
      if (Number(res.headers['content-length']) > MAX_PICTURE) return fail(tooBig)
      let size = 0
      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer) => {
        size += chunk.length
        if (size > MAX_PICTURE) return fail(tooBig)
        chunks.push(chunk)
      })
      res.on('end', () => {
        if (size && res.complete) resolve({ bytes: Buffer.concat(chunks), type })
        else reject(new Error(invalid))
      })
    })
    req.on('error', reject)
  })
  stop.throwIfAborted()
  return savePicture(bytes, type)
}
