import { createPublicKey, verify } from 'node:crypto'

// Releases are signed with the 生活 Suite's minisign key, which never leaves the maker's PC. The
// updater only runs an installer whose checksum file carries that signature, so a release put up
// by someone else (a stolen GitHub account, say) is refused.

/** The public half of the suite's key. */
export const SUITE_KEY = 'RWTvWn+I0H+4jU0AK8kQllyIqMUQRXg/QL2jwxh4LCdH7JDIxERoRXyL'

const MASK = (1n << 64n) - 1n
const IV = [0x6a09e667f3bcc908n, 0xbb67ae8584caa73bn, 0x3c6ef372fe94f82bn, 0xa54ff53a5f1d36f1n, 0x510e527fade682d1n, 0x9b05688c2b3e6c1fn, 0x1f83d9abfb41bd6bn, 0x5be0cd19137e2179n]
const SIGMA = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
  [11, 8, 12, 0, 5, 2, 15, 13, 10, 14, 3, 6, 7, 1, 9, 4],
  [7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8],
  [9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13],
  [2, 12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9],
  [12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11],
  [13, 11, 7, 14, 12, 1, 3, 9, 5, 0, 15, 4, 8, 6, 2, 10],
  [6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5],
  [10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0]
]
const MIX = [[0, 4, 8, 12], [1, 5, 9, 13], [2, 6, 10, 14], [3, 7, 11, 15], [0, 5, 10, 15], [1, 6, 11, 12], [2, 7, 8, 13], [3, 4, 9, 14]]

/** BLAKE2b-512 (RFC 7693), which minisign hashes with and Electron's crypto lacks. For small files only. */
export function blake2b(data: Uint8Array): Buffer {
  const rotr = (x: bigint, n: bigint): bigint => ((x >> n) | (x << (64n - n))) & MASK
  const h = [...IV]
  h[0] ^= 0x01010040n
  const blocks = Math.max(1, Math.ceil(data.length / 128))
  const padded = Buffer.alloc(blocks * 128)
  padded.set(data)
  for (let b = 0; b < blocks; b++) {
    const last = b === blocks - 1
    const w = Array.from({ length: 16 }, (_, i) => padded.readBigUInt64LE(b * 128 + i * 8))
    const v = [...h, ...IV]
    v[12] ^= BigInt(last ? data.length : (b + 1) * 128)
    if (last) v[14] ^= MASK
    for (let round = 0; round < 12; round++) {
      const s = SIGMA[round % 10]
      MIX.forEach(([i, j, k, l], n) => {
        v[i] = (v[i] + v[j] + w[s[2 * n]]) & MASK
        v[l] = rotr(v[l] ^ v[i], 32n)
        v[k] = (v[k] + v[l]) & MASK
        v[j] = rotr(v[j] ^ v[k], 24n)
        v[i] = (v[i] + v[j] + w[s[2 * n + 1]]) & MASK
        v[l] = rotr(v[l] ^ v[i], 16n)
        v[k] = (v[k] + v[l]) & MASK
        v[j] = rotr(v[j] ^ v[k], 63n)
      })
    }
    for (let i = 0; i < 8; i++) h[i] ^= v[i] ^ v[i + 8]
  }
  const out = Buffer.alloc(64)
  h.forEach((x, i) => out.writeBigUInt64LE(x, i * 8))
  return out
}

/** Whether a .sig file (as the suite's signing tool writes it) is this key's signature of the data. */
export function signedBy(key: string, data: Uint8Array, sigFile: string): boolean {
  try {
    const pub = Buffer.from(key, 'base64')
    const sig = Buffer.from(Buffer.from(sigFile.trim(), 'base64').toString('utf8').split(/\r?\n/)[1] ?? '', 'base64')
    // "ED": the signature is of the BLAKE2b hash. Then the key's id, which must be this key's.
    if (pub.length !== 42 || sig.length !== 74 || sig.toString('latin1', 0, 2) !== 'ED' || !sig.subarray(2, 10).equals(pub.subarray(2, 10))) return false
    const der = Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), pub.subarray(10)])
    return verify(null, blake2b(data), createPublicKey({ key: der, format: 'der', type: 'spki' }), sig.subarray(10))
  } catch {
    return false
  }
}
