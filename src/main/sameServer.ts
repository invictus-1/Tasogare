// Requests that carry a key in a header of their own (x-api-key, or whatever a tool server wants).
// fetch() follows a server that sends it on to another address, and leaves only the usual
// Authorization header behind: any other would go along, key and all.

/** The server sent the request on to somebody else's address, where nothing was sent. */
export class SentElsewhere extends Error {}

/**
 * fetch() that stays with the server it was given. Another path there is followed, and so is the same
 * address with https in place of http; anywhere else is refused, as is anything from https to http.
 */
export async function fetchSameServer(address: string | URL | Request, init: RequestInit = {}): Promise<Response> {
  let url = new URL(address instanceof Request ? address.url : String(address))
  for (let hops = 0; hops < 5; hops++) {
    const res = await fetch(hops === 0 ? (address as string) : url.href, { ...init, redirect: 'manual' })
    const to = [301, 302, 307, 308].includes(res.status) ? res.headers.get('location') : null
    if (!to) return res
    void res.body?.cancel().catch(() => undefined)
    const next = URL.canParse(to, url.href) ? new URL(to, url) : null
    const safer = url.protocol === 'http:' && next?.protocol === 'https:' && next.hostname === url.hostname
    if (!next || (next.origin !== url.origin && !safer))
      throw new SentElsewhere(`${url.host} sent Tasogare on to another address${next ? ` (${next.origin.slice(0, 100)})` : ''}, so nothing was sent there. If that's where it is now, put the new address in Settings.`)
    url = next
  }
  throw new SentElsewhere(`${url.host} keeps sending Tasogare on to another page.`)
}
