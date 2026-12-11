// Tasogare's part of a coding session's OpenCode: openCode.ts writes this file beside the settings
// of each message and OpenCode loads it, so it is plain JavaScript with nothing to import. It puts
// every call of OpenCode's own tools before Tasogare first, has Tasogare itself run commands and
// searches, and sends the model OpenCode's instructions and the session's rules, and nothing about
// this PC or from a folder. Without it nothing is allowed: OpenCode's own permissions say no, and
// Tasogare answers yes only to a call that came this way.
//
// With a sign-in of OpenCode's own (openCodeSignIns.ts) the model is asked by OpenCode itself and
// not through Tasogare, so the request can't be looked over there. Then this is loaded for a story
// too, and does here what the door does otherwise: only the rules, only Tasogare's tools, no
// endless asking, and the reply passed along as it comes, so a scene shows while it is written.

/** OpenCode takes edit and write from models named gpt- by those names, for a tool that can't be shown beforehand. */
const COPIES = { edit: 'change_file', write: 'create_file' }

export default {
  id: 'tasogare.gate',
  async setup(ctx) {
    const { url, key, rules, tools, own, runs, shell, story, signIn } = ctx.options

    const tell = async (what, body) => {
      let answer = null
      try {
        // An answer can wait for you for hours, so the wait has no end of its own.
        const r = await fetch(`${url}/${what}`, { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify(body), timeout: false })
        if (r.ok) answer = await r.json()
      } catch {
        // Said below, in words the model can use.
      }
      if (!answer) throw new Error("Tasogare didn't answer, so this was not done.")
      return answer
    }

    await ctx.tool.hook('execute.before', async (e) => {
      // Tasogare's own tools are checked where they run.
      if (own.includes(e.tool)) return
      const answer = await tell('call', { tool: e.tool, id: e.id, session: e.sessionID, input: e.input })
      if (!answer.input) throw new Error(answer.refuse || "Tasogare didn't let this run.")
      e.input = answer.input
    })

    await ctx.tool.hook('execute.after', async (e) => {
      if (own.includes(e.tool)) return
      const done = e.status === 'completed'
      let answer
      try {
        answer = await tell('ran', { id: e.id, ...(done ? { result: e.result } : { error: e.error?.message ?? 'It failed.' }) })
      } catch {
        answer = { content: "It was done, but Tasogare couldn't look the result over, so it is left out. Check what it did." }
      }
      const had = e.result?.content
      const content = answer.content ?? (answer.note && [...(typeof had === 'string' ? [{ type: 'text', text: had }] : (had ?? [])), { type: 'text', text: answer.note }])
      if (done && content) e.result = { output: e.result.output, metadata: e.result.metadata, content }
    })

    await ctx.tool.transform((editor) => {
      if (signIn && !story)
        for (const [name, copy] of Object.entries(COPIES)) {
          const { id: _, ...tool } = editor.get(name) ?? {}
          if (tool.name) editor.add({ ...tool, name: copy })
        }
      for (const name of runs)
        editor.update(name, (tool) => {
          if (name === 'shell') tool.description = shell
          tool.execute = async (_input, context) => {
            const answer = await tell('run', { id: context.id })
            if (answer.error) throw new Error(answer.error)
            return { output: name === 'shell' ? { exitCode: answer.code ?? null, wallTimeSeconds: answer.seconds ?? 0, output: answer.content } : [], content: answer.content }
          }
        })
    })

    // OpenCode adds the date, this PC's folders and any notes it finds near a file it reads.
    const tidy = (e) => {
      e.messages = e.messages.filter((m) => !m.metadata?.instruction)
      // A story's rules are all there is: they are the first part already.
      e.system = [e.system[0]?.text, story ? '' : rules].filter(Boolean).map((text) => ({ type: 'text', text }))
      // It tells some models to be brief, which is no way to write a scene.
      if (story && e.options) delete e.options.textVerbosity
      // Its own way of running Claude Code takes the rules from here instead.
      if (e.options && 'claudeCodeInstructions' in e.options) e.options.claudeCodeInstructions = rules
      // A copy goes by the name it is a copy of again, and OpenCode runs it as that.
      if (signIn)
        for (const [name, copy] of Object.entries(COPIES)) {
          const tool = e.tools?.[copy]
          if (!tool) continue
          delete e.tools[name]
          delete e.tools[copy]
          e.tools[name] = tool
        }
      for (const name of Object.keys(e.tools ?? {})) if (!tools.includes(name)) delete e.tools[name]
    }
    for (const name of ['context', 'compaction', 'generate']) await ctx.session.hook(name, tidy)

    if (signIn) {
      // Left to itself it asks a service that is down, or a plan that has run out, for a long time.
      await ctx.session.hook('retry', (e) => {
        if (e.attempt > 3 || e.decision?.delay > 60_000) e.decision = { retry: false }
      })
    }
    if (signIn && story) {
      let replies = 0
      let sent = Promise.resolve()
      await ctx.session.hook('http.response', (e) => {
        const was = e.response
        // Only a reply being written: a sign-in being renewed answers in JSON, with the tokens in it.
        if (!was?.ok || !was.body || !/text\/event-stream/i.test(was.headers?.get?.('content-type') ?? '')) return
        const reply = ++replies
        const letters = new TextDecoder()
        const along = new TransformStream({
          transform(piece, out) {
            out.enqueue(piece)
            const text = letters.decode(piece, { stream: true })
            // In order, and never in the way: a piece that gets lost only shows later, with the whole.
            sent = sent.then(() => tell('heard', { reply, text })).catch(() => {})
          }
        })
        e.response = new Response(was.body.pipeThrough(along), { status: was.status, statusText: was.statusText, headers: was.headers })
      })
    }

    // Commands run in Tasogare, so nothing should ever start one here.
    await ctx.shell.hook('create.before', () => {
      throw new Error("Tasogare didn't let this run.")
    })
  }
}
