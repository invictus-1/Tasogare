// Runs a search pattern the model wrote. Some patterns take longer than the universe on a long line
// of the wrong letters, and one can't be stopped once it starts, so it runs here, where Tasogare can
// end the whole thread after a while and the window never waits on it.
import { parentPort } from 'node:worker_threads'

parentPort!.on('message', (m: { id: number; source: string; flags: string; lines: string[] }) => {
  try {
    const re = new RegExp(m.source, m.flags)
    parentPort!.postMessage({ id: m.id, at: m.lines.map((line) => line.search(re)) })
  } catch (err) {
    parentPort!.postMessage({ id: m.id, error: String(err) })
  }
})
