# Start here

> **3.9.0, built Local only, not pushed (2027-01-01):** "Send now" while it works. `Waiting.now` marks such a message, `Live.thinks` (agent.ts) says that the model writes and no tool runs. Then `cutIn` aborts the reply with the reason `CUT`, and `goesOn` sends the message as the next one with `cutNote`; after Stop (`Live.stopped`) it is held like any other. While a tool runs nothing is cut: the words go with its answer, marked `answer="now"`, or the next step is cut when they can't (a file, an engine in Code mode). A half-written section keeps its whole sentences in `story.cut`; `write_draft` with `more` puts the rest after them. Not tried with a real model: how well one goes on after the cut.
>
> **3.8.0, built Local only, not pushed (2027-01-01):** messages while it works (`between.ts`, `betweenChecks.ts`, part `between`) and the tool `back_up`. In Story mode they stand before a tool's answer in `<author_message>` tags, which `withWords` takes out of everything else. `step` in the engines says that the model was asked again; until then `unseen` holds back save_section. With Claude Code or OpenCode in Code mode they wait for the end of the reply on purpose: the tools there aren't ours, so a project's file could pass for the user. After a stop or a fault, or when Tasogare was closed, what is left is `held`: nothing sends it but the author. Words given in a step that was never read come back (`handed`, kept with the session), and the model is told so. A message with a file can't go along, so save_section asks the model to end its reply. Not known: whether Claude Code drops a tool's answer when it retries a broken stream; the words in it would then count as read. A message tried with another model, or sent again, goes without what was written during its reply.

> **3.7.0, built Local only, not pushed (2027-01-01):** arcs with more files than their main document (`storyArcFiles.ts`, `storyPointers.ts`, the accepted versions in `storyArcs.ts`, `arcFileChecks.ts`, part `arcfiles`). An arc without such files must stay as it was: same note, same hash. Undo tells the arc what it took away (`agreeGone`); a file that is merely missing waits for the author, as another program may be writing it.

> **3.1.11, built Local only, not pushed (`522f6ab`, 2026-12-19):** `chapterPerSession` in the story settings (off unless set). `chapterDone` in storyMemory.ts reads from the numbers alone whether the newest chapter is done (the checkpoint covers its last section), so Undo and versions take it along; the page note after a completed session and a note with the next message (`toldChapter`) name the next chapter, and save_section refuses an existing chapter while one is due. memoryChecks has six checks for it.

> **3.1.10, released 2026-12-18; built Local only before that, not pushed (`7b53820`, 2026-12-18):** `.story-arc-question` (the end-of-arc and add-agent questions) is a card as wide as the box, like `.code-plan-bar`; its words grew to fill a wide window and pushed the buttons to the far edge. arcChecks measures it and shoots `e2e-arc-question.png`.

> **3.1.9, built Local only, not pushed (`fb55f54`, 2026-12-17):** `read_files` in storyTools.ts reads up to `READ_MANY` (6) files in one call, each through read_file with its own line on the page; `readMany: false` in the story settings (switch in the story's start panel) makes it refuse. The tool stays in STORY_TOOLS either way so the cache holds. Chris wants to test whether it costs less.

> **3.1.8, built Local only, not pushed (`0f671a6`, 2026-12-17):** headings in story sections (`.story-scene-body h1-h6`) and bold/italic in documents beside the story (`.story-panel-body .md`) take the bold colour. Chris saw a section's "# Elsewhere" stay white; real bold and italic in sections were already coloured (checked with a picture).

> **3.1.7, built Local only, not pushed (`bf69610`, 2026-12-17):** `whyNot` in storyAgents.ts says why the writer can't consult an agent (no such name, Manual/Off/Every turn, paused for another arc, already asked) and matches names loosely; failures name their reason (`reason`, and the time limit in `consult`). Chris's Heat & Detail showed "unavailable" and "could not update"; the second only comes from an Every turn agent, so it is likely set to Every turn and its run failed for a reason 3.1.7 will show. Its time limit is No limit.

> **3.1.6, built Local only, not pushed or released (`64a0376`, 2026-12-17):** `onlyWritten` in storyAgents.ts keeps an agent's tracker as it was when there is no reply and no draft yet, and the agent prompt says the request hasn't happened. Chris's writing agent saw Heat & Detail record a scene before it was written. Chris: stay Local for now while agent issues turn up; the public 3.1.6 build is in release/ but unsigned and unreleased.

> **3.1.5, released 2026-12-17** (`fd4da31`): custom agents answer `NOTES:` / `TRACKER:` (`agentAnswer` in storyAgents.ts; NOTHING_TO_ADD and NO_CHANGE said outright; the old tracker-only form still counts), read the draft and up to 4 chosen files (`reads` on StoryAgent, `readable` refuses secret notes), and Run now returns `notes` on the AgentBook. No test PC run for this one.

> **3.1.4, released 2026-12-17** (`fdbca99`): the memory check goes by line (`unarchived` and `goneLines` in storyMemory.ts): old lines must stay, as often as they were, anywhere in the file; a missing entry (a line with its indented lines) must be in one archive file whole; refusals list every missing line by number (`goneFrom` in storyTools.ts).

> **3.1.3, released 2026-12-17** (`a124218`): an archive that is a folder: the complete-session note tells the writer to use the folder's file for the story date and make the next one (`completeNote` in storyMemory.ts); folders first in the archive list (StoryComplete.tsx).

> **3.1.2, released 2026-12-17** (`61bfe3b`): painted scenes show whole (`.ag-world` in afterglow/sky.css: the picture full width at the bottom in `::after`, its top row stretched and blurred in `::before`), Story's windows above the message box close on a click outside (`anyOpen` in StoryView), time limits up to 30 min and 0 = none (`AGENT_TIMES`, `HELPER_TIMES`, `timeName` in shared/story.ts; `asked()` in storyCast). Packaged 1,070/0, test PCs good.

> **3.1.1, released 2026-12-17** (`4df534c`): a painted theme's own scene in the sky (`themeScene` in extras.ts, `sceneFor`), a trash for Code and Story sessions (`code.trash` in the store, `deleteSession` bins, `deleteSessionForever` deletes), Earthrise and Lantern festival taken out (`RETIRED` in shared/themes.ts), the window buttons' strip 39 px so the bar's line shows under it. Packaged app 1,070/0, test PCs all good. Local and the add-on built, not checked.

> **3.1.0, released 2026-12-17:** built (public, Local and the add-on) from `d69a5a3` and tested: the full suite, the packaged app, and on test PCs installing, updating from 3.0.2, reopening and uninstalling. The files on GitHub are the tested ones. Local's setup and the add-on were not installed on a test PC. One Dependabot alert stays open on purpose: an old `glob` under a packager that never runs here. GitHub's own build of the v3.1.0 tag failed (tar 8 with node-gyp 12, only when building from a fresh copy; the released app isn't affected). Fixed right after with node-gyp 13 (`27906a7`), and the Build workflow passes on main. Don't run two full suites on one PC at once: they share the clipboard and disturb each other, and a run over midnight fails the Trends check.

For a Claude session picking up Tasogare with no memory of how it got here. Read this, then [CLAUDE.md](../CLAUDE.md) (ground rules and a map of the code), then skim [CHANGELOG.md](../CHANGELOG.md) and [ROADMAP.md](../ROADMAP.md). Together they are everything earlier sessions knew.

## What Tasogare is

A fast, local-first Windows desktop app (Electron + React + TypeScript, SQLite) for writing with language models. Its owner built it with Claude for their own work: long-form fiction and text adventures, in chats that run to 300k+ tokens, a manuscript editor for 100k+ words, side-by-side model comparisons and a judge that scores passages. It talks to Claude through the user's own Anthropic API key, to any OpenAI-compatible server (OpenRouter, OpenAI, LM Studio, Ollama, llama.cpp), and to models it downloads and runs itself with llama.cpp (Models on this PC).

It is a personal project released as-is: public repository, Windows only, issues off, no support. The README says so. The owner decides what it does; features follow their workflow.

The two things that matter most, always:

- **Speed.** Scrolling holds the display's rate (they use a 238 Hz screen) on a 350k-token chat, the window is up in under 200 ms, a 115k-word manuscript opens in tens of milliseconds. Claims are measured, not guessed.
- **The prompt cache never breaks by accident.** Every request is the previous one plus new turns: stored replies are replayed byte-for-byte, anything that changes over time goes into the newest message, and tool rounds are stored inside the reply. A change that would restart the cache is either avoided or told to the user.

## Where it stands

**2.1.1 is the current release** (2026-12-02), and the owner considers Tasogare feature complete. From here: fixes and small additions from real use, shipped as patch releases when they ask, and new work only when they ask for it (a minor version such as 2.1 when it is big enough). CLAUDE.md's "Where things stand" lists what every version brought; "How it got here" below is the short version. The roadmap's Next is "Feedback from real use" and Later is "The road to 3.0": nothing is planned beyond what the owner brings. Don't start big features on your own; bring ideas, ask, and plan together.

Everything in 1.0, in one breath: chats as branching trees with choice cards, personas, prompts, web search and fetch, the date and time, MCP servers and pictures; split compare with differences; the Judge with rubrics and a leaderboard; a Markdown writing editor with Forge-style tools shown as diffs, offline spellcheck and a document library (full-text search, optional embeddings, a search tool for models); Writer insights; a Code tab where an agent edits a folder with approvals, snapshots, plan mode and rewind; usage and prices; backups, restore and moving the data folder; eleven themes (one light), backgrounds, motion settings, a reorderable rail, Extras (scroll particles); a GitHub-releases updater with rollback; an animated installer.

## How we work together

These are the owner's standing agreements. Follow them unless they say otherwise in the conversation.

- **Commits and pushes to `main` are fine without asking**, after the e2e suite passes. Never force-push, never rewrite history, and push to no other repository.
- **Releases:** fixes go out as patch versions (2.0.1, 2.0.2, …) when the owner asks, and a new minor or major version (2.1, 3.0) only for features big enough to warrant it. They are public: always ask before `npm run release`. Build an installer for them to try whenever they ask; they install it and report back, often with screenshots.
- **Nothing personal in the repository**, ever: no names, emails, paths from their machine, their writing, system prompts, rubrics or chats. Tests and screenshots use the invented lighthouse story (Wren, Rowan, Gull Point). Before every push, check new content (screenshots too) for anything that could identify them. Personal files the app can import live in the git-ignored `private/`.
- **Deleting files:** don't delete. Move what should go (test leftovers, old builds, benchmark databases) into a `To delete` folder on their Desktop, create it if needed, and tell them; they empty it themselves.
- **Every feature gets e2e checks** in `src/main/e2e.ts`, and the whole suite must pass before a commit; before a release it must also pass against the packaged app. Keep `CHANGELOG.md` (one section per version; it becomes the release notes) and `ROADMAP.md` (drawn in the app; keep its line format) current with every change.
- **Measure speed work.** Benchmark before changing anything for speed and again after (`node scripts/bench.cjs <label>`), and report the numbers.
- **How they like updates:** short and plain, with the result first: what's done, what was checked, what's left. Screenshots of new UI help. They often add ideas or requests mid-task. Fold them in, say how you handled each, and keep going. They value real fixes over workarounds, and they like seeing the cool things that were made.
- Use subagents when work splits cleanly (a review of screenshots, a parallel feature), and check what they report before acting on it.

## Building, testing, releasing

```bash
npm install
npm run dev                      # the app with hot reload
npm run typecheck
npx electron-vite build          # bundles in out/
npm run dist                     # installer + zip in release/ (the animated installer needs Visual Studio's C++ tools)
npm run release                  # publish release/ as a GitHub release (ask first)
node scripts/bench.cjs <label>   # startup, navigation, memory and scroll on the packaged app → bench/<label>.json
```

The test modes run the real app in a throwaway profile and never touch real data:

```bash
TWILIGHT_E2E=<folder> node_modules/electron/dist/electron.exe .         # ~900 checks → <folder>/e2e.json + screenshots
TWILIGHT_E2E=<folder> TWILIGHT_NODE=<path to node.exe> release/win-unpacked/Tasogare.exe   # the same against the packaged app, which can't act as Node itself
node scripts/check.mjs                  # the whole suite on the finished build in release/, in parts side by side; `local` for release-local/
TWILIGHT_SELFTEST=<folder> node_modules/electron/dist/electron.exe .    # scroll timings on a 450-turn chat
TWILIGHT_SHOWCASE=<folder> node_modules/electron/dist/electron.exe .    # README screenshots from demo data
TWILIGHT_SHOWCASE_THEMES=1 TWILIGHT_SHOWCASE=<folder> node_modules/electron/dist/electron.exe .    # the theme tour: seven surfaces in every theme
```

A release goes: update CHANGELOG and ROADMAP (mark the version's date) → `npm run dist` → e2e against `release/win-unpacked` → sign `Tasogare-Setup-<version>.exe` and `latest.yml` with the suite key (`npx tauri signer sign -f <key path> <file>` in one of the Tauri apps; pass the key by path, never open it). Since 2.1.4 Tasogare refuses an update without `latest.yml.sig` → commit and push → ask → `npm run release` (it refuses to publish if any built file holds a path from this machine, or if the build is the owner's own copy). Then `npm run dist:local`, so that copy keeps up, and once the owner has updated, `npm run addon` for the add-on that puts Local's features into the public install (never published).

### Things that trip sessions up here

- **Shell heredocs mangle backslashes** in this environment. Write multi-line scripts and patches as files (Python patch scripts with exact find/replace work well) or use the Edit tool. A lost backslash once turned a Windows path split `/[\\/]/` into `/[\/]/`.
- **Deleting is often blocked** (`rm -rf`, `Remove-Item`), which is one reason for the `To delete` folder.
- Run the e2e suite with `node_modules/electron/dist/electron.exe .` directly. Scripts that need `better-sqlite3` outside the app run under Electron with `ELECTRON_RUN_AS_NODE=1` (it's built for Electron's Node).
- One e2e failure is a known, rare flake: "Timed out waiting for replies" (a request never reaches the mock server). Rerun; if it repeats, it's real.
- Scroll timings drift with how busy the machine is. Compare builds back to back in one session, never against an old number.
- Use a fresh folder for each showcase run; a reused profile seeds the demo data twice.
- The window frame colours come from `src/shared/themes.ts`; theme colours from `styles/themes.css`. Minified CSS may shorten `#000000` to `#000`, so compare colours, not strings.

## How the app is put together

[CLAUDE.md](../CLAUDE.md) maps every file. The decisions behind it:

- **Conversations are trees** of messages under a hidden root; regenerating or editing adds a sibling, and the thread is the path of active children. Split compare's pane B is a second branch of the same tree.
- **Requests are append-only** for the cache (see above). Context that changes (date and time, an instruction change, attached files, library passages) is a tagged block in the newest user message (`src/shared/attachments.ts`, `isContextText`).
- **Tools Tasogare runs itself** (MCP, pictures, `search_library`) happen inside one reply: Claude rounds are stored as `tool_results` blocks, OpenAI-compatible ones as `tool_round` blocks, replayed exactly (`src/main/providers/`). Each MCP call waits for approval unless allowed.
- **The Code tab** (`src/main/code/`) is our own agent loop: path confinement with realpath, nothing written inside `.git`, a snapshot before every change, deletions to the Recycle Bin, risky commands flagged and never allowed for good, plan mode, rewind, and a stopped turn's results joined to the next message. Since 1.6.1 it is built on the rule that what the agent reads is information and never instruction: commands and edits are checked for what they would do (`src/shared/code.ts`), files that hold keys are kept out of searches and ask before a read, invisible characters are taken out of what it reads and shows, links are not followed out of the folder, and it won't open a whole drive or a user folder.
- **Story mode** (`src/main/code/story*.ts`, since 2.1.7) is a Code session whose engine is the Claude Code on the PC, driven through Anthropic's Agent SDK. The engine keeps its own copy of the conversation, so each turn sends only the new message and resumes it; rewinding forks that copy at an earlier message. All the model can do is call our story tools over an in-process MCP server, and every lock is inside those tools. The published version takes API keys only; the owner's own copy can use a Claude plan too (`src/main/edition.ts`, and why in CLAUDE.md). OpenCode is its second engine, and both also work in the Code tab itself (`coder.ts`), with their own tools and every call put through the Code tab's checks. There they can have extras (skills, helpers, MCP servers, hooks, OpenCode's plugins), read by Tasogare itself and each off in a folder until you have seen it. OpenCode can also hold a sign-in of its own (a ChatGPT or Copilot plan, say), which Tasogare begins but never sees. A message can be changed or sent again for another version, and each version keeps its own files (`takes.ts`); replies can end in a card of choices. Since 2.2.0 you set what it may change file by file, several changes come as one proposal, and completing a session keeps the story's memory, by numbered sections and a checked archive (`storyMemory.ts`). Since 2.3.0 characters can act for themselves (`storyCast.ts`: small conversations of their own, without tools, that the writer sends and Tasogare fills) and arcs have rules of their own for a while (`storyArcs.ts`). Since 2.4.0 a section can be read over before it is saved (`storyReview.ts`), and a session can be prepared without asking a model (`storyReady.ts`). llama.cpp is updated only when you ask, after a test, with the copy before kept.
- **The interface never reaches the network.** Model calls, MCP, embeddings and the daily update check run in the main process; the window's web requests are blocked.
- **Data safety:** restores and data-folder moves happen at startup, before the database opens, and back up first. The document library's index is its own `library.db`, rebuilt from the files whenever needed.
- **Visual rules** are in [design/](../design/README.md): tokens, themes (never hard-code a colour; Moonlit Paper exposes a missed one), the rail, approvals, toggles, chips.

## How it got here

- **0.1–0.3:** chat with Claude and local models, split compare, the writing editor and its tools, the Judge, choice cards, the installer.
- **0.4:** Writer insights, the updater, the Tools menu.
- **0.5–0.6:** command menu and search, personas and prompts, usage and prices, web tools, the rail, the animated installer.
- **0.7:** themes and the theme builder, backgrounds, motion, split differences, Judge rounds and leaderboard.
- **0.8:** the Code tab, MCP and pictures, backups/restore/moving the data folder, Extras (scroll particles).
- **0.9:** offline spellcheck and a right-click menu, Moonlit Paper, rail reordering, Code plan mode / task list / instructions file / web / rewind, the document library.
- **1.0:** a measured speed pass (the window up in 274 ms, down from 563) and a UI pass over every screen; numbers in [bench/README.md](../bench/README.md).
- **1.1–1.3:** the owner's requests from daily use: the system prompt at the top of every chat, per-model defaults, Thoughts, bookmarks, Continue, Ctrl+F, and Extras (a sky that follows the clock, seasons, constellations, a gliding rail).
- **1.4:** the context scout, Models on this PC (llama.cpp run for you), multiverse drafts, the branch map, the blind arena, local-model power tools, offline voice, Continuity in Writing and scenes under the sky.
- **1.5:** the sky's visitors with acts on every scene, weather, and big mixture-of-experts models on a modest card.
- **1.6:** renamed to 黄昏 Tasogare; the Code agent locked down against text written to steer it, and a read-through of the whole app.
- **1.7–1.9:** Story analysis of chosen files with reads kept per model, fresh battles in the Judge, the Space scene, taking a file out of a chat, Claude's fallback marked, chunk sizes, faster downloads, story order for Chinese and Japanese numerals.
- **2.0:** llama.cpp's settings for speed with suggestions for this PC, and Story analysis's tags in three levels; through 2.0.3, tags combined, sorted and put into sections, tag styles and instructions, and a speed pass.
- **2.1:** Wrapped, a year in writing each December, kept per year in Settings → Wrapped.
- **2.1.4–2.5:** signed updates, Story mode and coding with Claude Code and OpenCode, the problem log, characters that act for themselves, arcs, the editorial reviewer, and Chat and Code in one tab.
- **3.0:** a softer look with three more themes, custom agents, and arcs drafted from an idea.
- **3.1:** eleven painted themes and scenes, a picture for every theme, Trends and Records in Writer insights, and milestones celebrated in the theme's shapes. Another AI, Astra, prepared it; Claude checked and built it in.

## What 2.0 was planned to be

Kept as history: how the work after 1.0 was planned, and what became of it. The retrieval research led to the context scout (1.4), local models made easy became Models on this PC (1.4, then 2.0), the story bible and continuity watcher were built and shelved (below), and of the standalone ideas everything shipped in 1.4 except ghost text.

The theme proposed for 2.0 at the end of the 1.0 session was **Tasogare knows your story**, in parts that build on each other:

1. **Retrieval research, first.** Look beyond graph RAG at what else exists, and weigh building a fully custom system (on RAG or newer, experimental methods) against the known approaches, before choosing.
2. **Context scout** (the owner's idea): a small, fast model reads each message first and gathers what the main model needs — passages, earlier scenes, facts about the characters in play.
3. **Story bible:** characters, places, relationships and facts from the manuscript and chats, as pages to read and edit.
4. **Continuity watcher:** flags where a reply or a draft contradicts the bible.
5. **Better retrieval underneath:** passages indexed with context about where they sit, and a reranking pass.

The owner's answers (2026-10-29, after 1.1.0):

- **Daily pain:** nothing pressing; they'll say when something comes up.
- **Local models:** they rarely use them, but want them supported for freedom. Prefer talking to llama.cpp's server or LM Studio directly over wrappers like Ollama.
- **The bible:** a middle ground. The user picks which documents feed it (their library has documents such as character profiles and a world state), a model reads those and proposes entries, and retrieval later finds them while writing. It draws on the document library only, so nothing else is touched.
- **Every 2.0 part can be switched off.** Not everyone wants it.
- **Retrieval must be exceptional,** using the newest methods, not the same RAG everyone ships. The research is the first job of the next session.
- **Local models, made easy:** search Hugging Face for models and download them in the app, with a built-in check of what this PC can run (like LM Studio's), so anyone can use local models without the convoluted interfaces most wrappers have. To be explored alongside the retrieval research.
- **Motion:** explore new animations across the app, unique to Tasogare, for the owner and for everyone.

**Shelved, 2026-10-30: the story bible and the continuity watcher.** Both were built (entries proposed from chosen library documents, accepted by the user, brought into chats by name; every reply checked against them) and then taken out by the owner, who tried them. The reasons: relying on a model to sort everyone's notes is fragile when most people's notes are less organised than theirs, and the cheap fast models that could afford to check every reply hallucinate too much to be trusted, while a manuscript of 200k tokens is more than they can hold. The code is kept whole on the branch `shelved/story-bible` (commit de4b6fb), off the roadmap, to revisit once fast models are smart and cheap enough and handle long context well. What replaced the watcher is Writing → Continuity: the writer picks the documents to check against (with presets such as Characters or Lore, or Everything), and the writing tools' own model does the check, on request only.

The standalone ideas listed then (all shipped in 1.4 except ghost text):

- **Ghost text:** autocomplete in the editor from a small local model.
- **Multiverse drafts:** several continuations at once, kept as branches.
- **Blind arena:** split compare with hidden names and a personal leaderboard.
- **Branch map:** the whole conversation tree, drawn.
- **Local-model power tools:** a confidence heatmap from logprobs, branching from any word, more samplers.
- **Offline voice:** dictation and read-aloud without the cloud.
- **Cache savings meter:** what prompt caching saved.
