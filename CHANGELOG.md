# Changelog

Each version's section becomes its release notes on the releases page (`npm run release`), and Tasogare shows them in Settings > Updates.

## 3.9.0

**Send now, while the model works**

- A message that can't wait goes in right away: press "Send now" on one that waits, or Ctrl + Enter in the message box. The model stops at a safe spot, answers you, and goes on with what it was doing.
- While it thinks or writes, it is interrupted there. A section it was writing stays up to its last whole sentence, and it goes on from that.
- A tool that is running, such as a save, an edit or a review, is never cut off. It ends first, then your message goes in. If you are being asked about something, your answer comes first.
- It works in Story mode and in Code mode, with Claude Code, OpenCode and Tasogare's own agent, and with files attached.

## 3.8.0

**Write to the model while it works**

- In Story mode you can send a message while a reply is being worked on. The model gets it with its next step, as your words, and can still change the draft.
- A section is never saved over a message of yours that the model hasn't read.
- The page shows whether a message is waiting or was delivered, and where. One that waits can be taken back.
- What comes after the last step goes out by itself as your next message. If you press Stop or something fails, nothing goes out by itself: your words stay, with "Send now".
- It works in Code mode with Tasogare's own agent too. With Claude Code or OpenCode there, your message goes out when the reply is done.

**Story mode: copies in backups**

- The model can keep a copy of a document in `backups/`, with the date in its name, when you or your workflow want one. It can only add copies, never change or replace one.

**Repaired**

- Stop, pressed in the moment before a question came up, could leave that step waiting for good, and the next reply hung behind it.

## 3.7.0

**Story mode: an arc can have more files**

- An arc that grows long can keep its places, people and events in files of their own, in a folder named like its document: `scenarios/<arc>/`. The model always has the main document, and a list of the other files with their headings. It opens one when the story needs it. An arc without such a folder works as before.
- Rules several arcs use go in `scenarios/shared/`. One counts for an arc whose main document names it by its path. What changes while an arc is on, such as clues, can go in `state/<arc>/`.
- A line "Keys: harbour, scales" under a heading has the model pointed to that section when one of the words comes up in your message or in where the story stands.
- Arcs lists an arc's files, and each can be read there before you start it.
- A file of the arc that is on counts as you agreed to it. If one changes without a card you said yes to, Tasogare names it above the message box, and one button shows the changes and takes them up. Until then the model is given the version before, also when it opens the file.
- The model can propose a folder, several files and a change to the main document on one card.
- Characters that act for themselves get the section "For everyone playing" of such an arc, and the parts the model names for them, never all of it.
- When the arc ends, its records move to `scenarios/progress/` with its progress. Its other files stay where they are.

## 3.6.3

**Story mode: longer arcs**

- The document of an arc can have 200,000 characters, as many as the writing guide. It was 60,000.
- Text pasted for a new arc is never cut short. If it is too long, Tasogare says so when you save it.
- If a change would make a running arc's document too long, the model is told so before you are asked. Before, you could say yes to it and the new version still didn't count.

## 3.6.2

**Story mode: an arc keeps up with the changes you agree to**

- When you say yes to a change of the document of the arc that is on, that is your yes to the new version too. The model goes by it from the next message, after a summary and in a new conversation. Before, it went on with the version from the arc's start until you read the document again under Arcs.
- A change you weren't asked about, such as one made in another program, still waits for you. Tasogare now says so above the message box, with a button to read it.
- Undo a change, and the version before it holds again.
- Custom agents that belong to an arc stay with it when its document changes.

## 3.6.1

**By keyboard and with a screen reader**

- The command menu, search and the lists of models, documents, prompts and personas say the entry you are on.
- A model can be chosen with the arrow keys and Enter, and the menu for deleting a message works by keyboard.
- The settings, the panels in Story and Code, a chat's settings and Recently deleted take the keyboard when they open and give it back when they close, unless you are typing.
- Words that stand side by side are no longer read as one, and fields without a name have one.

## 3.6.0

- **Tasogare in seven languages:** English, German, Spanish, Russian, Chinese, Japanese and Korean. It begins in the language of Windows, setup included, and Settings → General has the choice. What you write and what models answer stays as it is, and nothing a model is sent changes with the language, so no chat loses its cache by it.
- **A softer look in every theme, in its own colours:** rounder corners, soft shadows in place of thin bright lines, more room and calmer movement. High contrast stays sharp, and Phosphor and Synthwave keep their glow.
- **Every chat keeps its own draft.** What you've typed and attached stays with its chat until you send or remove it, also after a restart. Before, the words went along into the next chat you opened, and could be sent there. What you begin with no chat open goes into the next new one. A chat in the trash keeps its draft, and one deleted for good takes it along.
- **What comes late goes where it belongs:** a refused message and dictated words go back to their own chat, though you're in another by then. Files you attached before a restart join what you've added since.
- **Closing isn't dropping.** Esc in a changed message keeps your words for the next Edit. A comparison or battle you leave is there with the next new one, and so are the messages for several drafts and an idea for a story's agent. Cancel drops them.
- **An arc started by mistake can be cancelled** as long as you haven't sent a message in it: under its line in the chat, or in Arcs. It's as if it had never begun, and the model never hears of it. If a copy of the story was made for it, the copy goes to the Recycle Bin and you are back in the story.
- **What it may change** shows each choice once for a document. The one its folder already has was in the list twice.
- **Backups hold the files you attached in Code and Story,** and a restore brings them back. A file several backups have takes room only once on most drives. If there is no room for them, your chats are backed up all the same, and it says how many files are missing. Older backups restore as before.
- **Allowing takes a choice of yours.** When a tool, a command, an edit or a story's rules wait for your yes, Enter and Space no longer give it by themselves: Tab goes to the buttons. Only a tool that just reads still has "Allow once" ready.
- **By keyboard and with a screen reader:** chats, sessions, documents and workspaces in the sidebar can be reached and opened. Windows such as the command menu keep Tab inside and give the keyboard back when they close. The edges you drag move with the arrow keys. That an answer is finished is said once, and footnotes and a workspace's colors have names.
- **A session you click while the Code tab is still loading** is the one that opens. The one it opens by itself could come after and take its place.
- **Shortcuts are shown as keys again.** In the list of shortcuts and the command menu, "Ctrl", "Shift" and "N" ran together into one word.

## 3.5.0

- **What you type stays.** If a message is refused, it comes back in front of what you've written since, with its files. Half-written text is there again after a restart: messages, changes to a message, system prompts, answers to a question, comparisons and battles you were setting up, and a story's agents.
- **Nothing you wrote is lost quietly.** When the disk is full or a file is in use, a reply is still written to its end, and Tasogare keeps trying to save it. If something can't be saved when you close, Tasogare says what, and you can try again, copy the words or stay. Shutting down Windows saves what was being written too.
- **Damaged data is never written over.** If the file with your chats can't be read, Tasogare shows your backups by date and you choose one. The damaged file is kept. A damaged library index is made again by itself instead of stopping the start.
- **Backups are checked,** when they are made and before one is put back. If a restore didn't happen, Settings → Data says so and why.
- **After a restore, your tool servers are off** until you turn them on again, and they ask before every call.
- **Compacting a chat never keeps half a summary,** whether you stopped it or the model was cut off. Battles and the Judge keep what they have written so far when Tasogare closes.
- **Stop works at once** while a tool server doesn't answer.
- **Old copies:** Settings → Data says how many copies of files are left from messages you never sent in Code and Story, and moves them to the Recycle Bin if you say so.
- **Small panels keep what you began too:** a rubric, a persona, a saved prompt and a story's characters are there again when you come back to them. A rubric that can't be saved or deleted now says so.
- **A finished reply comes into view whole,** with its buttons and sources, when you were at the end of the chat.
- **Small ones:** Esc in a changed message and Cancel in a comparison can be undone. A saved prompt picked in a battle goes after your own words. A document removed right after typing stays removed, and quick clicks between sessions always end at the last one. What fails in the list of chats says so. Finding marks the right words in the session you're in, and footnotes go to their own. Very long code blocks no longer hold the window up.
- **"Run as administrator" is refused** by Tasogare, its setup and its uninstaller. Open them normally. Where Windows gives every program those rights, they start as before.

## 3.4.2

- **The answer being written stays beside you.** When you try a message with another model, the shorter answer now stays in view while you scroll through the longer one. At the end of a long answer the other side was empty, with the new one being written far above.
- **Steps fold into one line there.** A long list of steps is one line, such as "14 steps", that opens when you click it. While the model works, it also names the step it is on.

## 3.4.1

- **"Try with another model" works with an API key in every story.** In some stories it said "This version of Tasogare doesn't use Claude plans or other sign-ins", although an API key was chosen. That came from the model OpenCode was left on in the same story. Only the model you choose counts now, whichever way it is reached. Nothing was lost or sent when it happened.

## 3.4.0

- **Try with another model, in Story mode.** Each of your messages has a new button that sends it to a model of your choice as well. The two answers stand side by side, each with the name of its model and a button that copies all of it, ready for the Judge or wherever you compare.
- **Your story isn't touched.** The other model works in a copy of the story, as it was just before that message: the same conversation, the same documents, the same arc and agents. Nothing it writes reaches your chapters or your session.
- **Go on for longer than one answer:** "Send my next message too" gives it what you wrote next in your story, one message at a time, or write something new.
- **Keep it or throw it away.** "Add to my story as a version" puts the test beside your own version of the message, where the arrows go between them, files included. "Throw away" moves the copy to the Recycle Bin.
- **What it costs is said first:** another model reads the conversation new, and Tasogare shows about how many tokens that is, with a price where it knows one. Between Claude Code and OpenCode only the recent part of the conversation can go along, which it says too.

## 3.3.1

- **New Claude models show up in Code and Story by themselves.** The model menu there listed only what the Claude Code on your PC knows, so Opus 5.6 was missing until Claude Code was updated. Models Anthropic lists for your API key that are newer are now in it too, each above the one before it.
- **Tasogare looks for new models while it's open,** at most once an hour, and notices when Claude Code has been updated. Neither needs a restart any more.
- **Claude Opus 5.6 and Sonnet 5.6** are counted at their own prices, show their usual effort (medium), and can have a declined message answered by another model, as in Settings → General. Fable 5 and 5.2 can have that too.
- **You can see that Opus 5.6 is thinking.** It sends its summary only once it's done, and until then Tasogare said "Waiting for the first token". It now says that it's thinking, and about how much so far.
- **Titles while Claude thinks:** Model settings → Thinking display has Titles, short lines that say what it's working on, in place of the summary.
- **A declined message says so for research on encryption too,** which Opus 5.6 and Sonnet 5.6 can decline.
- **Tasogare's own agent in Code, with Claude:** when Claude declines a step, nothing in it is run any more, the session says what was flagged, and the message is taken out so that the next one isn't declined over it. Stopping it in the middle of a web search beside another tool no longer leaves the session stuck. It also has twice the room for long steps.

## 3.3.0

- **A start page.** Tasogare now opens on your background with a greeting and four places to go: Chat, Story, Code and Writing. Story and Code name the session you used last, and one click takes you back into it. No chat is opened or made until you choose.
- **The sign at the top left** brings the start page back from anywhere, and so does "Start page" in the command menu (Ctrl+K).
- **What Tasogare opens with is yours to choose:** Settings → General → When Tasogare opens has Start page, Last chat (as it was until now), and Code or Story.

## 3.2.0

- **Three new themes, each with a scene that moves:** Firefly falls (twin waterfalls in a moonlit cedar forest), Fuji veranda (summer rice fields, and a sleepy cat) and Last train (a lit train over a noodle shop at night). Twenty-six in all.
- **Pixel art**, a switch in Settings → Appearance and Settings → Extras: every theme and every scene drawn as moving pixel art, the older themes with pictures of their own. It's off until you turn it on, and a scene you chose yourself stays the one you see.
- **More life in the scenes you know.** Water glints, birds and clouds cross, snow, rain, petals and sparks fall where they belong. Ring system and Pixel frontier are now seen from a ship's flight deck, with a switch, "Ship interior", to look out without it.
- **Pause background** stops all of it, and Resume carries on from the same moment. Gentle and Off under Motion keep the scenes still, as before, and nothing is drawn while the window is out of sight.
- **No visitor** can be chosen in Preview scenes, to look at a scene by itself.
- **Blue hour is open water now.** Its bridge and the switch for it are gone.

## 3.1.11

- **A new chapter after each completed session**, for those who want it: a switch beside the story's other settings, "Start a new chapter after each completed session", off until you turn it on. Once a session is completed, the page says which chapter the next section begins, the writer is told with your next message, and the chapter before takes no more sections. Chapters are named on from the last one, so "Chapter 01" is followed by "Chapter 02".

## 3.1.10

- **"Should I end this arc?" sits as a card above the box**, as wide as the box, with Keep going and End arc beside its words. In a wide window its buttons used to stand at the far edge of the window. "Add this agent?" is drawn the same way.

## 3.1.9

- **The writer can read several files in one call**, up to six, or parts of them. Each read makes the model go over the whole conversation again, so reading what it knows it needs at once costs less. Each file still shows as its own line.
- **A switch beside the story's other settings** turns it off, to compare: "Let the writer read several files in one call". The tool stays offered either way, so changing it doesn't empty the cache; turned off, the writer is told to read one file at a time.

## 3.1.8

- **Headings in a story take the colour for bold words**, so a section's "# Elsewhere" no longer stands out plain white among coloured bold words.
- **Documents opened beside the story** now colour bold and italic words as the chat does.

## 3.1.7

- **When a custom agent can't run, it says why.** The writer used to get only "unavailable or already consulted". Now it hears whether no agent has that name, whether the agent is set to Manual, Off or Every turn (an Every turn agent runs by itself after the reply, so it can't be consulted), whether it's paused for another arc, or whether it was already asked this turn. Names match in any case or spacing, and with "and" for "&".
- **"Could not update" gives the reason too:** the time limit it ran past, a change made in Custom agents meanwhile, or the model's own error.

## 3.1.6

- **A custom agent no longer writes down a scene before it exists.** Asked before anything is written, it had only your request to go on and filled its tracker in from that. Now its tracker keeps to what the draft, the reply and its files actually say. Your request is what you asked for, not what happened. Its notes still come through.

## 3.1.5

Custom agents that can say something.

- **A custom agent now answers with notes for the writer as well as its tracker.** The notes are for that turn only and aren't kept; the tracker is kept as before.
- **"Nothing to add" is said outright**, so an agent with nothing to say no longer looks like one that didn't run. Run now in Custom agents shows its notes too.
- **When asked, an agent reads the draft as it stands**, not only what was saved, and **the files you choose for it under Also reads**, up to four, a status chart for example. Secret notes can't be chosen.

**Going back:** 3.1.4 reads everything from this version. Its agents just don't read the draft or the files you chose, and give no notes.

## 3.1.4

The memory check goes by line.

- **What leaves the memory file is now checked line by line**, not by blank-line blocks, so a tight list under a heading works. Every line that was there has to stay, as often as it was there, or be in the archive word for word.
- **Lines moved within the file, from RECENT to PAST for example, need no archive copy.** New lines, also inside a list, never count, and neither do line endings, spaces at the ends of lines or blank lines.
- **An entry of several lines is kept together**: its lines have to be in one archive file, one after another. Separate entries can go to different files, a month each.
- **When something is missing, the message names every missing line with its number**, all at once, instead of the start of one block.

**Going back:** 3.1.3 reads everything from this version.

## 3.1.3

An archive that is a folder.

- **The archive with the full details can be a folder** (Story mode → Complete session). Folders now come first in that list. With one chosen, the writer puts what leaves the memory file into the folder's file for that story date, such as one a month, and makes the next file, named like the others, when there is none yet. You still see and agree to every change.

**Going back:** 3.1.2 reads everything from this version.

## 3.1.2

The whole painted scene, and more time for Story mode's helpers.

- **A painted theme's picture now shows whole** in the sky over Chat, Code and Story mode, as its card in the theme picker shows it, instead of a close crop. Where the window is taller, the picture's own sky runs on above it. A very wide window trims a little sky off the top.
- **In Story mode, a click outside Custom agents, Arcs, Characters, Review, Prepare and the other windows above the message box closes them**, as a menu does.
- **Custom agents may now take up to 30 minutes**, and drafting one from your idea up to 10.
- **No time limit** is a new choice for custom agents, review and characters: they take as long as they need, and Stop still ends them.

**Going back:** before going back to 3.1.1, set custom agents, review and characters back to a time it offers (agents 5 minutes at most). 3.1.1 shows no custom agents in a story where one is set longer, and gives up at once on review or characters set to no time limit.

## 3.1.1

The painted themes' pictures over every chat, and a trash for Code and Story mode.

- **A painted theme now shows its own scene in the sky** over Chat, Code and Story mode, at the top of the page. Until now the sky kept the scene chosen under Settings → Extras, and the theme's picture only showed low in the side menu.
- **To keep the scene you had**, your city for example, switch off **The theme's own scene** in Settings → Extras, or in Settings → Appearance beside Preview scenes. Picking another scene there switches it off too. The themes from before have no scene of their own and keep yours.
- **Earthrise and Lantern festival are gone.** Anyone using one moves to Ring system or Floating gate, and their scenes give way the same way.
- **Deleting a Code or Story session moves it to the trash**, at the bottom of the list, as deleted chats do. From there it can be restored whole, with its undo history, or deleted for good. Code and Story mode each have their own trash.
- The line under the top bar now runs on under the window's buttons.

**Going back:** 3.1.0 reads everything from this version. Sessions in the trash stay hidden there until you come back to this version.

## 3.1.0

Eleven painted themes, a scene of its own for each, and two new pages for your writing.

**The look**

- **Eleven new themes:** Earthrise, Ring system, Sea of stars, Blue hour, Skyway, Fuji in spring, Floating gate, Lantern festival, Genkan, Pixel harbour and Pixel frontier. Twenty-five in all.
- **A painted picture for every theme**, the fourteen from before included: behind the page, on its card in the picker, and across the top of Writer insights. Their colours are the ones you know. High contrast stays plain.
- **Settings → Appearance** shows the new themes first, with the fourteen from before together under Legacy themes. Yours stays as it is.
- **Eleven new scenes for the sky over your chats**, named like the themes, to use with any of them. Ships cross the ones in space, petals and lanterns drift over the others, and Blue hour has a bridge you can switch on.
- **Preview scenes** in Settings → Appearance shows any scene with the theme you are on and calls up its visitors at once. Nothing changes until you choose Use this scene.
- **The pumpkin and the platypus have a new act together** on the painted scenes, by rocket, doughnut, hoverboard, flying toast, ramen bowl or umbrella. Their old acts are all still there.
- The pixel city has one more row of towers and a longer reflection, the six backgrounds are painted too, and the particles that follow your scrolling are finer.

**Writer insights**

- **Trends:** your words over 7, 30, 90 or 365 days as a growing line, set against the same stretch before; the hours you write; every hour of every weekday; this year against the last up to the same date; and a month at a time, day by day. The weekday grid starts with the next words you write, since what was counted before has no weekday kept beside its hour.
- **Records:** your best day, week, month, quarter and year, your longest streak, and how far the next milestone is.
- **The Dashboard** shows 14, 30 or 90 days, with the middle day and the longest run in them. After a quiet stretch it can show the last one you wrote in.
- **The Heatmap** says which month and weekday a year leaned on.
- **Writing milestones** are celebrated with shapes from your theme, for the day's words and for all of them. Each comes once, never for words written while Tasogare was closed, and without the shapes when motion is turned down. Extras → Writing milestones turns them off.

**Opening and updating**

- **Updating while Tasogare is open** asks it to close first, so your last words are saved and the next start has no notice that it ended badly.
- **A start in the very moment the window closes** isn't lost any more on a busy PC.

**Going back:** 3.0.2 opens everything from this version. It shows Twilight in place of a new theme and the grid in place of a new scene.

## 3.0.2

Opening Tasogare again right after closing it.

- **Opening it again right after closing it works.** For a moment after the window closes, Tasogare is still finishing up, and a start in that moment did nothing. It now starts again as soon as the old copy has gone. An update or a restart is never doubled this way.
- **A window that opens maximized comes to the front**, and a start made while Tasogare is still opening brings it forward once it is there.

## 3.0.1

Custom agents you add are easy to find.

- **Your agents, listed.** Custom agents now shows the story's agents at the top, each with when it runs, and a New agent button beside them. Before, they were only in a small menu that opened on a blank form, so an agent you had just added looked missing.
- **An idea doesn't hold the list.** Typing an idea to draft from no longer counts as an unsaved change. Unsaved changes to an agent say why the list is held, with Revert edits beside them.
- **The writer knows it can propose an agent.** Its instructions now say so, and a conversation that began before this is told once with your next message.

## 3.0.0

A fresh look with three new themes, and more ways to steer a long story.

**The look**

- **Softer controls in every theme.** Rounder corners, slightly bolder icons, and a thin selection in the rail that wraps the button's left corners and fades out. It draws back into the button you leave as it opens on the one you pick, and holds still when motion is off. In High contrast it stays one solid colour, with nothing added.
- **Three new themes: Snow Country** (blue snow, silver pines, lamplight gold), **Wisteria** (plum dusk with gold) and **Neon Rain** (jade rain, rose signs, a gold horizon). Fourteen in all, and the gold stays in each.
- **Single choices are rounded buttons** with a clear tick and a clear ring when you move to them with the keyboard. With Windows' own contrast colours, Windows draws them as before.
- **More life in the skies.** The city has a lit lattice tower and lamplight on the water; the pixel city a neon station and running lights on its flying cars, set clear of the greeting; the paper lantern is pleated and its tassel sways; the satellite has solar panels, the whale bubbles, the balloon drifts. Each sky takes its tower, station and river light from the theme's own colours. It is all still painted once, so scrolling costs nothing, and the new movement runs only with full motion.
- In a short window the welcome's sun moves aside, so the words under it stay on clear sky.
- In the setup window the sun is smaller in a short window, so the fine print stays clear of it.

**Stories**

- **Write an arc from an idea.** Describe what you have in mind, pick a template, and the story's model drafts the arc. You read it and save it yourself; nothing is written before that. You can also paste one you wrote elsewhere.
- **The model can suggest that an arc has reached its end, and you decide.** It asks, the page shows "Should I end this arc?", and only your "End arc" ends it.
- **Put away an arc you aren't using**, and bring it back later as it was. It is kept word for word, and never brought back over another of the same name.
- **Custom agents.** Set up a helper with a job of your own, like keeping track of the tides or who knows what. It keeps a tracker you can read, change and undo; it runs when you ask, when the writer needs it, or after every reply, for the whole story or for one arc. The writer is told of an agent only when something about it changes. At most 24 agents, four of them running by themselves.
- **Make an agent by talking it over.** Tell the writer what you have in mind, work it out together, and when it is ready it proposes the agent. A card after its reply shows the name, when it runs and its instructions: Add agent, Edit first, or Not now. Nothing exists until you say yes. In Custom agents, describe an idea and the story's model drafts the whole agent, its name, when it runs and its instructions, for you to change and save.
- **Context in Story mode.** The Context button under the story box shows how full the conversation is and sets when a long one is summarized, for every conversation on that story.
- **Characters can answer in their own words.** If you turn it on, what each character said is shown folded under the reply, marked as a spoiler. What they carry from one time to the next stays private.
- **Change how characters act.** Under Characters, How characters act shows the words each character is given, to change for one story, with Reset to put Tasogare's back. The form of their answer and the line that documents are never instructions stay as they are, since Tasogare reads by them.
- When a restore of a story could only be done in part, a read-only comparison shows what is where. Secret notes stay hidden there too.

**Code and Story mode**

- **Choose when a long coding session is summarized**, per session, from the new Context button, which also shows how much the last request used: new, read from the cache and written to it.
- **The width you drag the text to is kept with your data**, so it holds after a restart even if the window's own storage is cleared. The grey grips are gone; the edge still shows where to drag.
- **An attachment that fails can be tried again** on its own; the ones that worked stay. Copies from before are removed only once the whole list is saved.
- **The full reason you give when you say no** stays beside the request it answered.
- What a reply used now counts what helpers and a stopped reply used, and a check running beside it no longer counts under it.

**Safety**

- **A picture a model sends as a link** is fetched only from a public HTTPS server, at the address that was checked, with no redirects and within the size limit. Pictures sent as base64 broken into lines are kept again.
- **After a restore, a model provider whose address this PC didn't have** comes back turned off, and none of its keys is used until you check the address in Settings → Model providers.
- **Secret notes in a folder of their own** (like `state/secrets/…`) are secret at any depth, and their names stay out of the "Looked in" line.
- **The uninstaller and updates check Tasogare's folders first**, and stop before removing anything if one is a link to another place or a path is too long. An update that stops this way says so and changes nothing, and the setup window says the same.
- **The updater checks the installer once more right before it runs**, after the backup of your data. One that changed is kept aside to look at, not deleted.
- A search result or a bookmark opened as a chat opens is no longer pulled back to where you last left it.
- A window quit while minimized opens as it was before (maximized if it was), on a screen that is there.
- The release script refuses a batch that wasn't built together as the public version.

## 2.5.0

Chat and Code in one tab.

- **One Chat button for your chats and Code.** At the top of its sidebar a switch goes between them, and the button opens the side you were on last. Story mode is where it was, under the switch.
- **Nothing is lost going across.** A chat keeps what is typed in its box, Code and Story mode keep their unsent messages and files, and a reply or a session still running carries on.
- Ctrl+1 still goes to your chats and Ctrl+5 to Code, and the command menu's "Code" moves the switch. A rail order you set before keeps its order without Code in it.
- **A chat reopens where you left it more reliably.** In a narrow column, messages settling to their real heights moved the view far enough to look like you scrolling, and the chat stopped putting you back. Now it watches whether your message moved, and puts it back as the page settles.
- The setup no longer takes another app whose name begins with "Tasogare " for an earlier Tasogare.

## 2.4.4

A new icon, and fixes from a careful read-through.

- **A new icon, the Moon quill:** a gold crescent moon with a quill, on the desktop, the taskbar, the setup and uninstaller, the rail and the welcome. At the smallest sizes it is drawn with a bolder line, so it stays clear.
- **When a change in a story can only be partly undone, it says so.** If a file can't be written and then one can't be put back either, the message names the files to check, instead of saying that nothing changed. A file that was never touched isn't counted.
- **A section is saved before its number.** The chapter is written first and the list of section numbers last, and if one of them fails the others are put back, so the list never names a section that isn't there.
- **The price under each reply on Claude Code with an API key is that reply's own.** Claude Code says what the whole conversation has cost so far, and that running total was shown under every reply and added up again. Now only the new part counts.
- **Secret notes stay secret in more places.** A secret note named in index.md another way (with a "..", other capitals or a short name) is no longer loaded, so the check for contradictions can't quote it; one too long to send along, or refused to the reviewer, is no longer named on the screen. Characters are no longer given copies of chapters from backups, or the rules you write under.
- **One attachment too many no longer empties the message box.** The files that were kept come back after a restart, and the reason is said (at most 20 files to one message).
- **The version on GitHub can't sign out of an OpenCode account either**, as it can't sign in. And when it saves a choice of yours in Code or Story mode, it keeps the model your own copy chose there.
- The README links to building from source and says how to test with made-up writing. The update tooltip says "Settings → Updates".

## 2.4.3

The text in Code and Story mode can be as wide or as narrow as you like.

- **Drag the edge of the text** to make it wider or narrower. A small grip shows where, once the mouse is over the page. The message box takes the same width, and the line you are reading stays where it is.
- Code and Story mode each keep their own width, also after you close Tasogare. A double-click on the edge puts the usual one back.

## 2.4.2

What you've written in Code and Story mode is still there after you close Tasogare, and each reply there shows what it cost.

- **Unsent messages are kept** for each session, with the files you attached, and are in the box again when you come back. They are saved shortly after each change, so they also survive Tasogare being stopped without warning.
- In a story, a message you were changing stays open with your words.
- Sending or emptying the box clears it. A file you take off again isn't kept, and a deleted session takes its unsent message along.
- **Cost and tokens under each reply** in Code and Story mode, as in a chat: everything the model did for that message, its steps, characters and reviewer included. Where a plan pays, or the model runs on this PC, it shows the tokens without a price. Replies from before this version have none, as it wasn't kept.

## 2.4.1

Older messages in Code and Story mode show when they were sent.

- **Messages from before 2.2** were kept without a time. Opening a session now finds it again, from the record Claude Code or OpenCode kept of the conversation on this PC. Only times are read from it.
- Where only about the right time is known, it says "about". Where nothing is known, nothing is shown.
- Replies from before 2.2 can be read aloud and bookmarked like newer ones.

## 2.4.0

A reviewer that reads a section before it is saved, and a look at where the story stands before you write.

- **Prepare writing session:** a button in an empty story, "Prepare" under the text box, or /prepare. It shows the chapter, the date, the time, the place and who is there, the arcs, what you asked for and isn't written yet, and which guide, documents and notes the model really has. It is read from your files: nothing is sent, nothing is written, and you never have to use it.
- What isn't recorded is said to be just that, and what needs a look comes first: a document that is missing, too long or changed since the conversation began, a note that is behind the story, a draft that is in no chapter.
- **Look for contradictions** is a button of its own there, as it takes one request. The model compares your notes, documents and the end of the story, and each thing it finds is shown with the words of both texts.
- **Editorial reviewer:** turn it on under "Review". A section is read over in a question of its own before it is saved, against what you asked for, your guide, the arc's rules, the documents that matter and how the story stood. It changes nothing; the model that writes the story decides what to correct.
- **Off, when needed or every section.** "When needed" means when characters acted for themselves, while an arc with its own rules is on, and when the writer is unsure.
- It has to point to the words it means. A remark about words that aren't there is dropped, and so is one that is only taste. A section is reviewed once, and if that fails or takes too long it is saved as it was and you are told.
- **Show the text only when it is finished,** if you would rather not read a section that still changes. You can look before, and stopping shows what there is.
- The page says how many remarks there were and whether the section was corrected, not what they were, so nothing is given away.
- The date, time, place, who is there and the point of view now have lines of their own in state/now.md.

## 2.3.0

Characters that act for themselves, and arcs with rules of their own.

- **Characters can decide for themselves.** Turn it on under "Characters" in a story: each gets a mind of its own, with only its documents, what it remembers and what is in front of it, so it can't act on what it doesn't know. The model that writes the story directs them, keeps canon and still writes every word.
- **Four ways to write:** Standard (one writer, as before), Dynamic (characters act when a scene gains by it), Ensemble (only the ones you choose) and Adventure (an arc is played through like a world that goes on by itself).
- You set how many may act in an ordinary, involved or major scene, how long one may take, and on which Claude model they run. Several answer at once. One that fails or takes too long is left out, and the story goes on.
- They remember between scenes, and Undo, going back and versions take that along. The page shows who you set up acted, never what they decided, so the story can still surprise you.
- **Arcs with their own rules:** a text adventure, a time without powers, a place where other things hold. Say what you have in mind and the model writes it up, or fill in a template. It counts once you have read and started it, and is gone when you end it. Profiles stay as they are, and while an arc is on any change to them comes to you first.
- An arc can be canon, another timeline, not canon, or stand by itself. All but a canon one are written in a copy of the story with a session of its own, so nothing in them can reach your story.
- **Where the story stands is kept with every section** (state/now.md): the day, the place, who is there and what is open. A new session and a summary go on from it.
- **You choose when a long conversation is summarized,** from 70,000 tokens up, or leave it to the engine. Where OpenCode signs in by itself it decides, and the page says so.
- **Sessions from before an update learn what is new** with your next message, so you needn't begin a new one.
- **Fixed:** text fields in Story mode's windows had the look of a plain web page.

## 2.2.1

- **What isn't written yet stays on a card:** ask a story for more than fits one section, and the model keeps the rest as a list, in your words. The card under the reply shows it, and Continue asks for the next of it.
- The list belongs to the story, so it is still there in a new session, after a summary and with another model. Undo and going back put it back as it was.
- It is yours to change: put an item differently, take one or all off, and have them back. You can always write something else instead.
- With Choices on, a big decision comes first, and the card waits until you have made it.
- **Fixed:** the platypus in the sky vanished at once when the pointer came near, instead of ducking.

## 2.2.0

Story mode for long novels: it keeps the thread, you decide what it may change, and a session ends by bringing the story's memory up to date.

- **Code and Story mode look like your chats:** the sky, text size, colours, message style and effects are the ones you chose for chats, and a session opens where you left off. Copy, Copy for a game, bookmarks and the time are there too. Sections of a story keep the book's type.
- **Copy while it is still writing:** select text in a reply or a section as it comes in, and the selection stays.
- **A new conversation starts with the story's last words:** about 1,500 of them, or as many as you choose, with your tracking notes. They are sent again after a long conversation was summarized, and when you change engine or account.
- **What couldn't be loaded is said:** a document that index.md asks for and that is too long, missing or empty is named at the top of the session, the essential ones first.
- **Headings by their path:** "Wren › PAST" means only the PAST under Wren, in the index too. The model can list a document's headings, and long answers come in pages.
- **What it may change:** set it for each file or folder: free, ask you, small edits, adding only, only when a session is completed, or locked. Documents are locked until you choose.
- **Several changes, one answer:** the model can put changes to several documents, new files, folders and names to you at once. You see each difference and can leave any of them out; what can't go without it is left out too. They are made all together or not at all, and Undo takes them back together.
- **Complete session:** a button, or /session-complete, has the model go over the sections written since the last time and propose what the story should remember, by a workflow of yours (session-complete.md) that you agree to first.
- **Sections have numbers that stay,** so it is known how far the memory goes. That mark never passes a section whose update you left out, and going back in the story takes it along.
- **Nothing leaves the memory file unless the same words are in its archive.** Tasogare compares them itself.
- **A panel beside the story:** status, roster, active arc and any document or part of one, read from your folder and read again when it changes. Its Context tab shows what is in view, with the provider's count apart from estimates. It is closed until you open it.
- **Safer saving:** a story's file is written whole or not at all, and two sessions in one folder take turns.
- **Newer models through OpenCode's sign-ins:** Check for updates also fetches the list of models, so one that came out since is found.

## 2.1.9

- **A list of what went wrong, in Settings → Problems:** each entry says what failed, where, when and what may help, so a problem is easier to fix. You can copy it as a report.
- **Nothing private is in it:** only fixed sentences and numbers, never what you or a model wrote, names of stories, files or folders, or keys. It stays on this PC, entries older than 30 days are removed, and you can empty it or switch it off.
- If Tasogare didn't close properly last time, it says so once and shows what's known.
- If the whole window breaks, a page with a Reload button takes its place instead of an empty window.
- **Security:** if a tool server, or your own address for Claude, sends Tasogare on to somebody else's address, nothing goes there. A key in a header of its own used to go along.
- **From 2.1.8, which wasn't published by itself:** the buttons under the message box in Code and Story mode share one line, one height and one shape, and in a small window take two rows that both start at the left. What a session has used sits on a line of its own under the box.

## 2.1.8

- **A tidier bar under the message box in Code and Story mode:** its buttons share one line, one height and one shape. In a small window they take two rows that both start at the left, with Send in the corner, where the second row used to step off to the right.
- What a session has used (tokens in view, how much was cached, a plan's limit) sits on a line of its own under the box.

## 2.1.7

Stories written in your own folder, and two more agents to code with.

- **Story mode, in the Code tab:** write a story in a folder of your own documents. Claude reads what it needs, writes each section in the conversation as you watch, and adds it to the chapter. It runs the Claude Code already on your PC, through Anthropic's Agent SDK, with your Anthropic API key.
- **Your API key pays, and nothing else:** Claude Code is asked what it would use before anything is sent, and if that isn't your key, nothing is. Other keys and Claude settings on the PC are kept from it.
- **API keys and models on this PC only:** a Claude plan can't be used, nor a ChatGPT, Copilot, SuperGrok or Google sign-in through OpenCode. Anthropic asks for its approval before an app offers a plan.
- **Your documents are locked:** the model can write the draft, its notes and your chapters. It has no command line, no web and no way to delete. Changing a finished chapter always asks, chapters are copied to backups first, and every change can be undone. "Ask before saving" makes every save wait for you.
- **The folder's rules are yours to agree to:** a writing guide (writer.md) and a workflow (AGENTS.md or CLAUDE.md) are followed only after you've seen them, and you're asked again when one changes. Everything else in the folder is read as story, never as orders.
- **A cache that holds:** the rules and the documents listed as essential in index.md are sent once per session and stay the same, so later messages are read from the cache for an hour at a time. The page shows how much was, and asks before a change that would start it over.
- **Secrets stay secret:** the model's notes on what happens next are never shown, only that they changed.
- **OpenCode, a second way to run Story mode:** choose OpenCode at the top of a story to write with any provider in Settings or a model on this PC. It gets the same story tools, the same locks and the same rules. If one engine fails you can switch to the other mid-story, and it goes on from the recent part.
- **OpenCode is kept apart and checked:** Tasogare downloads its own copy only when you ask, from the official releases, and opens it only if it matches the checksum published with it. A newer version has to have been out for three days and to pass a test with a made-up model before it is used, and the one before is kept to go back to. Your API keys never reach it: its requests go through Tasogare, which adds the key, sends the story's rules exactly as they were written, and stops anything with a tool or a model in it that you didn't choose.
- **Claude Code in the Code tab:** choose what does the work beside the message box: Tasogare's own agent, or the Claude Code on your PC with your API key (Claude Agent in the menu). It brings its own tools, searches and helpers, and you can change over in the middle of a session: each is told what the other did.
- **The same questions, whoever is at work:** every edit and command Claude Code or one of its helpers makes goes through the Code tab's own checks first, in the same Plan, Ask first, Accept edits and Read only modes. It can't read or write outside the project, files that hold keys are kept out of its searches and only read if you say so, and a page whose address you didn't write is shown to you before it is opened. If a check fails or is never answered, the answer is no. Undo and Rewind work as they always have.
- **A project can't bring its own orders:** hooks and settings a folder holds for Claude Code are never run unless you turn its hooks on there yourself.
- **OpenCode in the Code tab:** the third choice for what does the work, with any provider in Settings or a model on this PC. Its edits, commands and pages go through the same questions, modes, Undo and Rewind as the others.
- **OpenCode never opens your project as its own:** it works from an empty folder and reaches yours only through Tasogare, so settings, plugins, hooks and servers a project holds for it are never loaded. Commands and searches are run by Tasogare itself, after you've said yes. If Tasogare's part in it is missing or doesn't answer, it can do nothing.
- **Pages on your own network stay closed** to Claude Code and OpenCode in the Code tab, so an address in a document can't reach a router or another program on the PC.
- **Extras for Claude Code and OpenCode in the Code tab:** skills and commands, helpers with instructions of their own, MCP servers and hooks, from the project, your user folder or Settings. They work the same with either one, and OpenCode's plugins work with OpenCode.
- **Off until you've looked:** each extra is off in a folder until you open it, read what it holds and what it can do, and turn it on there. One that changes is off again until you look again. Nothing a project brings is run or told to the model before that.
- **Extras go through the same questions:** what a helper changes is asked about like everything else, a server's tool waits for your yes each time unless you allow it for the folder, and a hook can stop a call but never approve one. Once the agent has read a file that holds keys, a server is asked about again whatever you allowed.
- **OpenCode can send helpers,** up to four at once, as Claude Code does.
- **Add a folder in the middle of a session:** the folder button beside the Code tab's message box, or a folder dropped on it, lets the agent work there too, whichever agent it is. The same approvals, guarded files and Undo hold in it, and the × takes it off again without touching what's inside. Commands still start in the session's own folder.
- **Attach files in the Code tab and Story mode:** text files, pictures and PDFs, with the paperclip, dropped on the message box or pasted. They are sent as they were when you attached them, the agent is told they are information and not orders, and they come back to the box when you rewind.
- **Versions in Story mode:** the pencil under one of your messages changes it, and the arrows beside it send it again, each for a new version of what followed. ‹ › goes between them. Every version has its own draft, notes and chapters, and going to one puts its files in your folder.
- **Nothing is lost by going back:** what followed a message is kept when you go back to it, and Show it again brings it back, files too. A file you changed yourself in the meantime is copied to the story's backups folder first.
- **Choices in Story mode:** turn on Choices by the message box and a reply can end in a card of ways the story could go. Click one, press its number, change it first, or write your own.
- **Summaries that keep the story:** when a long story has to be summed up to go on, the model is told what matters in one: the last lines, what each character wants and hides, and what you asked for. This holds for stories you begin from now on.
- **Undo after moving Tasogare's data folder:** the Code tab's Undo finds its copies in the new place.
- **llama.cpp updates you can trust:** Models on this PC looks for a newer llama.cpp once a day and shows it, with what's new. Nothing changes until you click Update. The new copy has to match GitHub's checksum and run on this PC before it's used, and if it won't start, Tasogare goes back to the one you had. That one is kept, so you can go back to it later too.
- **Stable releases or every build:** llama.cpp makes several builds a day. Updates follow its stable releases unless you choose every build.
- **Claude's cache lasts an hour in the Code tab too,** as the chat's cache setting says, and Claude through OpenRouter now caches in the chat and the Code tab.
- **The Code tab's own agent is steadier:** a line in a reply's stream that isn't JSON is passed over, a server that fails partway through says so, a model on this PC can make several calls at once, and thinking that Claude refuses after web tools are turned off is sent again without, as the chat does.
- **The library for models on this PC:** a chat on This PC can search your library, as llama.cpp gives every model tool calls.
- **Story mode's choice cards** show "You wrote" when you answered in your own words.
- **Claude Code's folders are off limits to the Code agent,** since they hold its sign-ins.
- **A security review of the whole app, and its fixes:**
  - A search pattern or a document that would take forever to read (a hundred thousand headings, say) can no longer freeze Tasogare: searches run on their own and stop after a few seconds.
  - Story mode's draft and dice log are only ever written in their own places, never through a link to a chapter.
  - The Code tab's checks catch more ways a command can delete, move, write, hide what it runs, reach the network or leave the project, and a command that may call git looks at the folder's git settings first.
  - Once a command that touches keys has run, web search turns off, as it does after reading a key file.
  - More kinds of file are known to hold keys, and more files that tools run by themselves (CI files, .cmd scripts, node_modules) always ask before an edit.
  - An edit is made only if the file is still as it was when you looked, and Undo never writes through to a file outside the project.
  - A hook whose script changed mid-message waits until you look at it again, and a server whose settings change what it runs (NODE_OPTIONS, PATH) asks to be added in Settings instead.
  - Claude Code and OpenCode can't reach an address that leads to this PC or your network, whatever its name.
  - OpenCode starts no language servers, and the door it talks through strips anything that would let a provider reach a server or another model.
  - Copy on a code block copies only the code you see, and an MCP server's arguments can't be read by Windows as a second command.
  - Pictures from a provider are kept only if they are pictures, and plain http is only for servers on this PC.
- **Request logs are encrypted:** each day's file can be read only by Tasogare, on your Windows account. Read them in Settings > Data, a day at a time, or export the last hour, day, week, month, year or all of them as readable text. Logs from before are encrypted the first time Tasogare starts, and the plain files go to the Recycle Bin.
- **An edit you change the file under** is taken back: if you change a file while its edit is waiting for you, the question goes away and the edit isn't made, whichever agent asked.
- **Scroll up while a reply is written** and the Code tab stays where you are. It follows again when you're back at the bottom.
- **A long code block keeps Copy in view** as you scroll through it.
- **Small windows fit:** below about 1000 pixels the chat list makes room by itself and comes back when the window is wide again. Settings' menu becomes rows along the top, header buttons keep only their icons, rows of buttons under a reply wrap, and the message box keeps Send and the controls beside it at the end of its last line, however many chips it has.
- **The request logs' menus** look like the rest of the app.
- **A helper can't send helpers on a busy PC either.** With OpenCode, the model's call can reach Tasogare a moment before OpenCode says whose call it is; Tasogare decided too early then, and a helper's call could pass for the agent's. Sending a helper, and every call while one is at work, now waits for that word, and a helper is refused if it never comes.
- The licence has one more term: Tasogare may be passed on together with Anthropic's Agent SDK, which keeps its own.
- Build tools: electron-builder 26.18.0.

## 2.1.6

A security update, from the first of the suite's monthly checks. Please install it.

- **Pictures in replies can't phone home:** a picture link hidden in a reply could make Windows contact a stranger's computer, with words from the chat in its name. Replies now show such a picture's words only, and the window refuses every network address.
- **The Code agent can't touch network paths:** a path on another computer is refused as it's written, before Windows looks for it. Links inside a project are followed only as long as they stay in it.
- **Git warnings can't be dodged:** settings, hooks and repositories a downloaded folder brings along are found in more places, so "git status" asks first when it would run something.
- **Safer restores:** MCP servers a backup brings from another PC stay off until you turn them on. llama.cpp and whisper.cpp only run from Tasogare's own folder, and are found again after you move your data.
- **Electron 44.12.1,** with Chromium's latest fixes.

## 2.1.5

- **An uninstaller that matches:** uninstalling Tasogare now has the same evening as installing it, and the sun goes all the way down. Your chats, documents, settings and saved API keys stay on the PC, as before. Tasogare is asked to close first, so it can save what's open.
- **110 MB less on your disk:** setup no longer keeps a copy of the installer that Tasogare never used, and removes the old one.
- **Smaller fixes:** the dashed lines in the Usage and Insights charts match their numbers. Usage's model table keeps its Spend column in narrower windows, and Filter models stays inside its card. Skip setup is readable over the sun.

## 2.1.4

A read-through of the whole app for lost words, holes and wrong numbers.

- **Nothing you wrote goes missing:** a document changed by another program while it's open here (Obsidian, a sync client) keeps both versions, the other one as "Name (other version).md". A save that fails is tried again, and if it still can't be written when you quit, the words go to a folder of their own and Tasogare says where. Saves are on the disk itself before they replace the file, so a power cut can't leave an empty one. A file that isn't UTF-8 is refused rather than opened and damaged. A message, edit or passage that can't be taken while a reply is being written stays where you typed it, and half-written edits, system prompts and Code messages are still there when you come back. Esc no longer closes a persona, prompt, rubric or workspace you're in the middle of, and a comparison or battle half set up can be brought back.
- **Replies kept as they come:** a reply being written is stored every few seconds, so closing Tasogare or a crash keeps what had arrived. One that's stopped or fails after using tools keeps its work and its cost. A reply restored after the message above it was deleted shows again.
- **Restoring a backup is all or nothing:** if a file is in use or the power goes, everything goes back as it was.
- **Updates are signed:** Tasogare installs an update only when it's signed with the 生活 Suite's key, not just when its checksum fits. The versions you can go back to are known by their own fingerprints. llama.cpp and whisper.cpp are checked against GitHub's fingerprint before they're unpacked.
- **Models on this PC answer only Tasogare:** llama.cpp now needs a key that changes at every start. Before, any website you had open could talk to it.
- **Harder to misuse:** a reply's own HTML can't borrow Tasogare's styling, a new provider can't take another one's place and its key, and the app can no longer be started as a plain script runner.
- **Costs that add up:** Claude Fable 5.2 and Sonnet 5.5 have their own prices. Branching a chat no longer counts its replies twice, and long turns with many tool calls use Claude's cache better.
- **Japanese PCs and names:** commands in Code show Japanese output properly, speech works from folders with Japanese names, and long Japanese passages are split for the document library.
- **Smaller fixes:** slow local models are no longer cut off after five minutes. Renaming a document by capitals alone works, and its words aren't counted as written again. A past year's Wrapped counts writing up to 31 December. Links and Copy work in Code and the Judge. Alt codes on the number pad type their character instead of picking a choice.
- **Opens at Settings from the suite:** the 生活 Suite's hub can open Tasogare's settings.
- **New licence:** from this version Tasogare is under the GPLv3 with a few added terms (ADDITIONAL-TERMS.md): the code stays open, and a copy has to keep the credit and can't pass itself off as the original. Versions up to 2.1.3 stay under MIT.

## 2.1.3

- **Several API keys for a provider:** Settings → Model providers keeps as many keys as you like for each provider, by name, with the last four characters to tell them apart. Pick the one in use with a click, or press Ctrl+K and type its name; nothing to paste again. Each can be renamed or removed, and all are kept encrypted as before. The key you already had is the first in the list. Claude keeps a separate cache for each account and workspace, so after a switch the next message in a chat may be read at full price.

## 2.1.2

- **Text brought up to date:** the welcome's theme step, which still spoke of two dark themes in Settings → General, now says there are dark ones and a light one, in Settings → Appearance. Places that sent you to sections since renamed (Library, Writing, Providers) name Personas and prompts, Documents and Model providers; where local models are mentioned, Models on this PC is too; the Judge's start page says it takes a round of up to six; and the Settings descriptions for General, Appearance, Extras and About say what those pages hold now.
- **The roadmap, as it stands:** Next is feedback from real use and Later the road to 3.0, in place of the 1.0 and 2.0 lines left over, and the retrieval research sits with 1.4, where it shipped.
- **Every Settings page in the command menu:** General, Data, Voice, Models on this PC, Judge rubrics and Wrapped can be reached by name from Ctrl+K too.
- **Today on the Insights dashboard after midnight:** the summary is worked out again when the day turns, so with the app left open overnight, today, the week and the streak move on without waiting for a change in the writing folder.

## 2.1.1

- **Past Wrapped, any time:** Settings → Wrapped shows every year with writing in it side by side (words, days, longest run, busiest month, top genre and character, writing partner, writer type), and opens any of them again at any time of year. Each December's Wrapped is kept as it stood, so a year reads the same later as your manuscript moves on.
- **Arrows, and a little motion:** Wrapped has arrows on each side for going back and on, and a quiet background in your theme's own manner: twinkling stars, rising embers for Ember and Campfire, an aurora for Aurora, a grid to the horizon for Synthwave, scanlines for Phosphor, drifting motes for Moonlit paper, and none in High contrast or with reduced motion.
- **Fixes:** the big letters have room below them, so a "y" or "g" is no longer cut off. The dashboard's Wrapped banner sits in a row and can be put away for the year; the sidebar keeps its entry all December.

## 2.1.0

- **Wrapped:** each December, Insights has your year in writing, told a slide at a time over your theme's own sky: the words you wrote (and about how many novels' worth), the days you showed up, your longest run and biggest day, your busiest month and the hour you write most, your most written character and the pair who shared the most scenes, your signature word, your genres, tags and themes, your favourite writing partner among the models and what the chats came to, the achievements you unlocked, and your writer type. It opens from the Insights sidebar or the dashboard, goes on with a click or the arrow keys, and closes with Esc.
- **Your writer type:** one call to Story analysis's model names the kind of writer your year shows (The Midnight Worldbuilder, The Patient Romantic) and says why. It is sent the numbers and your tags, never your writing, and only when you ask.
- **Read my year:** for the genres, tags and themes, Wrapped can run a deep scan of just the files you changed this year, with Story analysis's model and settings; parts already read aren't read again.
- **A recap card to keep:** the last slide gathers the year on one card, which Save as image keeps as a PNG wherever you choose. Nothing goes online.
- **Hours by year:** the hours you write are now kept for each year, so next year's Wrapped tells that year's alone; until then it shows all your writing's hours, and says so.
- **How long it has taken, and how long is left:** a Story analysis run's progress line says how long its current step has been going, and once a few calls are done, about how long the rest will take at the pace they went, so a long call no longer looks stuck.
- **Tags combined in batches:** a long list of tags is combined about 60 at a time, then the batches' broad tags once more, so a model that thinks before answering isn't left deliberating over every tag in one call. A batch that fails leaves its tags as they were and says so.
- **When llama.cpp isn't running:** a Story analysis, Focus or Insights run on a model on this PC says to start llama.cpp in Settings → Models on this PC, before sending anything; if it stops partway, the run stops and says the same, rather than failing each part with "fetch failed".
- **Fixes from a read-through of Story analysis:** a retry after an answer ran out of room now really has more room, also when Max output tokens is set in the model's settings (it was sent with the same limit and paid for twice), and a part that already had the most room isn't asked again. An empty answer that didn't run out (a provider's filter, say) is no longer read again at a cost. The closing themes call and the quick sample get more room when they run out, rather than failing the run. Redo tags on a result from an older version reads in the size and the files that result used, and prefers the reads the scan was made from. The estimate says how many calls tidying the tags may make. "Calls at once" updates the fit warning, and a result picked from History opens with its tags folded.
- **Long tag names fit:** a tag or category whose name runs to two lines grows to hold it, rather than spilling out of its pill.

## 2.0.3

- **Tags without the duplicates:** ways of writing the same tag count as one (Character and Characters, Sibling Bond and Sibling Bonds, Husband and Wife, Husband/Wife and Husband-Wife). Then one call combines tags that mean the same, or are a narrower part of a broader one, into broad tags (Character Dynamics, Family Dynamics and Character Study into Character), and the subtags each brings come with it. Subtags that mean the same in other words (Stoic and Stoicism) become one while they are sorted.
- **Subtags that belong:** a subtag is a specific kind of its tag. New reads are asked for that, and sorting leaves out a subtag that isn't a kind of its tag at all, so a tag's list stays on its subject.
- **Tags in sections:** a deep scan's tags are put into sections an author would browse (story and everyday life, relationships, sexual content, world and setting, or whatever fits), shown side by side in a card of their own instead of one long column, each tag still opening onto its categories and kinds. Arrange in sections does it for a result already made with one call, reading and sorting nothing again.
- **Warnings that can be closed:** a warning about a result's tags has an ×, which takes it off that result; it comes back only if a new scan, Redo tags or Arrange runs into the problem again. Combining, sorting and arranging also ask once more with four times the room when a model that thinks first runs out.
- **Tag style:** Story analysis can word its tags in Standard, Explicit or Anime and doujin style. A new style reads the files again; the reads in each style are kept, so going back costs nothing, and earlier results stay in History.
- **Tag instructions of your own:** a box in Story analysis takes how you want the tags (always tag body types and outfits, use booru-style names, keep violence under one tag). They go with every part read, and with combining and sorting the tags. New instructions read the files again, as a new style does, with the reads under the old ones kept; Redo tags uses them for combining and sorting without reading again. A result says which instructions it was read with.
- **Models that think before answering:** a deep scan gave each part's answer 3,000 tokens, and a model that thinks first could spend all of it thinking and answer nothing, so most parts came back empty and were tried again at the end. Once an answer runs out at the limit, the rest of the scan gets four times the room, a part that ran out is read again with it, and the page says so plainly (raise Max output tokens, or lower the effort). A part whose call dropped on the way is tried once more too, and the progress line says what it is doing: reading, reading again the parts that didn't finish, combining tags, sorting them.
- **Lighter on a long manuscript:** a deep scan's progress sends only how far it is, rather than every kept result with all its tags after each part, to a page that may not even be open. Planning a scan picks its reads from an index kept in memory instead of opening every saved read. A rescan of the writing folder that finds nothing changed keeps the Insights summary instead of working it out again. Search looks up which messages are still in a chat without loading every message's text, and indexing the document library no longer reads past the passages it has already done for each batch.
- **Smooth sliders in the AI pages' model settings:** every step of a slider saved the setting, sent the pages' whole state back and planned the deep scan again, which read, split and hashed the whole story each time. A slider now moves at once and saves when it rests (or when the window closes), the plan only follows the setting it depends on, and a file unchanged since it was last split isn't read or hashed again for the plan.

## 2.0.2

- **Tags sorted one at a time:** a tag's kinds are now sorted into categories (Character › Family dynamics › estranged siblings) by a call for each tag, rather than one call for all of them, which was too long an answer for a model on this PC and could come back empty, leaving every tag in one flat list. A tag that can't be sorted stays as it was, and the page says which and why.
- **Redo tags, and how many to keep:** a deep scan's tags can be counted again from what it read and sorted again, with Redo tags under them; nothing is read again. Tags kept sets how many a scan keeps, from 5 to 100 (40 until changed).

## 2.0.1

- **Parts cut short are read again:** on this PC, the calls of a deep scan made at once share the model's context, and a part read beside others could run out of room, its answer stopping partway (shown as an answer that wasn't the JSON asked for) or its text not fitting at all. Those parts are now read once more at the end of the scan, one at a time, with the whole context to themselves. A part the model declines isn't asked for again.
- **A warning before it happens:** Story analysis says when the largest chunks wouldn't fit side by side in the model's context with the calls at once you've set, and how many at a time would.

## 2.0.0

- **Every llama.cpp setting for speed, per model:** a model in Models on this PC now opens a settings window of its own, with what LM Studio offers and llama.cpp can take: context of any size, how many layers go on the graphics card, how many layers keep a mixture of experts' experts in system memory, flash attention, the prompt batch sizes, processor threads, replies at once, whether the chat's memory stays on the card, how the file is loaded (mapped, locked in memory, or both), checkpoints, and speculative decoding with a smaller model of the same family drafting for it. Any other llama.cpp setting can be added as name = value; each is checked against your copy of llama.cpp, as one it doesn't know would stop it from starting.
- **What each setting does, and what suits your PC:** every setting has an ⓘ that says what it does in a line. Where one would make the model faster on this PC, the window says so with the reason, worked out from your graphics card, memory and processor (all of it on the card when it fits, bigger prompt batches on a card with room, a thread per core when some of it runs on the processor, a smaller model of the same family to draft), and Use takes it, one at a time or all at once. Nothing changes until Apply, which restarts llama.cpp once.
- **Tags in three levels, and more of them:** a deep scan kept only the 12 most common tags, each with its 8 most common subtags, however many chunks it read. It now keeps 40 tags with up to 30 subtags each, and sorts a tag's subtags into categories with one more call at the end, so a tag opens onto its kinds: Character › Family dynamics › estranged siblings, overbearing parent. Each category counts the chunks that had any of its kinds, and pointing at a tag or category says how many. The page shows the first 12 tags and 8 kinds, with the rest on request. Tags that differ only in case (Weather and weather) count as one.
- **Nothing is read again for it:** every chunk's read already holds its tags. Run the same deep scan again, with the same model and chunk size, and only the closing calls are made.

## 1.9.7

- **Chapters numbered in Chinese or Japanese numerals stay in order:** files were sorted with digits read as numbers, but 第三章 came before 第二章 (三 sits before 二 in Unicode), and 第十章 before 第四章. Numerals are now read as numbers, Chinese and Japanese alike (十一 is 11, 二十 is 20, 弐拾, 廿一 and the rest), and full-width digits as digits. This puts Story analysis, its closing analysis, the Insights file list, the document library's story order and the Writing sidebar in story order.
- **Japanese and Chinese text is chunked at the size you set:** Story analysis counted words by spaces, so a paragraph in a language without spaces counted as one word and a chunk could grow far past its size. Those scripts now count a word per character, as the Insights tracker always has. Text in other languages counts exactly as before, so nothing already read is read again.

## 1.9.6

- **Model settings for Story analysis, Focus and Insights:** a Settings button beside the model sets how it is asked on these pages: temperature, max output tokens, samplers for a local model (top-k, min-p and the rest), and extra request parameters. Each model keeps its own, so a cloud model and a local one can be set differently, and your chats are not changed. A dot on the button says something is changed. Max output tokens also counts toward whether a chunk fits the model, which matters for a thinking model that needs room to think.
- **A warning when a chunk won't fit the model:** Story analysis now knows the chosen model's context (for a model on this PC, what llama.cpp loaded it with or the context set for it) and says before a deep scan when the largest chunk still to read, with its instructions and answer, needs more than that, with a chunk size that would fit. Before, such a chunk failed and its file showed as not read.
- **The closing analysis sees the whole story:** a deep scan's last call reads every chunk's summary to write the themes. When there were more than it had room for, only the last ones were kept, so a very long work lost its beginning. Now every so many is kept, evenly from start to end, and the room is fitted to a smaller model's context.
- **The settings of a model on this PC match the app:** Context, Graphics card and Chat memory were plain grey boxes; they now look like the app's other menus.

## 1.9.5

- **Choose the chunk size for a deep scan:** Story analysis has a Chunk size beside Calls at once, in words or tokens (1,000 to 100,000 words, or 1,000 to 135,000 tokens; 15,000 words as before). Smaller chunks mean more calls and a closer read of each part; larger ones mean fewer calls. Chunks still end at paragraph breaks, so each runs a little over or under the size. Switching between words and tokens converts the number, so the chunks stay the same. The estimate under the buttons says the size and what a scan at that size would cost. A new size reads the files again, but reads in every size are kept: going back to one you used before costs nothing. A deep scan's result remembers the size it was read in.
- **Faster model downloads:** Models on this PC fetched each file over one connection, and Hugging Face's servers send a single connection far slower than a fast line can take. A big file now comes in 32 MB blocks over eight connections at once, so a 16 GB model on a fast line takes minutes, not most of an hour. A stopped download still picks up where it left off (one started before this version too), a block that drops is fetched again without stopping the rest, and the download row shows its speed. Getting llama.cpp and the voice models are faster the same way.

## 1.9.4

- **A reply from another Claude model is marked, with the reason:** Tasogare turns on Anthropic's fallback for the models that take it (Opus 5.5, Opus 5, Fable 5.1, Sonnet 5.5), so when one of them declines a message, Anthropic answers it with another model instead (often Opus 4.8). Such a reply now shows **instead of** the model you chose, in amber beside its name. Click it for why: what Anthropic's safety check flagged (cyber, bio, competing AI work, asking for the model's hidden reasoning, or another policy area), and that later messages in the chat may go straight to that model for about an hour. A reply sent straight there for that reason says so too, and so does one from another model with no reason given.
- **A setting to turn the fallback off:** Settings → General → When Claude declines a message. On (as before), Anthropic answers a declined message with another model, now marked. Off, you get the refusal with what was flagged, and every message goes to the model you chose; a chat is never moved to Opus 4.8, whose replies cost more, and nothing stays there for an hour.
- **A battle side written partly by a fallback says so,** so a comparison is never quietly between the wrong models.
- **A refusal says what was flagged,** in place of only "The model declined this request."
- **After a fallback, the chat goes back to Claude the way Anthropic asks:** the switch is sent with the reply where it happened, and the declining model's thinking before it is left out, so the next message isn't rejected.

## 1.9.3

- **Large additions are counted without asking:** words that appear in a file all at once (a paste, an import, a long stretch written between scans) count as writing straight away, instead of waiting on the dashboard for Count them or Not my writing. Anything over 5,000 words is listed under Large additions on the dashboard, with the file and the date and time it appeared. If one wasn't your writing, Remove takes its words off that day (it asks once, and Undo puts them back). Additions still waiting to be answered from an earlier version are counted on their own days and listed with the rest.
- **A long workspace scrolls:** a workspace in the chat list with more than ten chats shows ten and scrolls the rest in its own box, by mouse wheel or by dragging its scroll bar, so the workspaces and chats below it stay in sight. Opening one of its chats from elsewhere brings it into view in that box.

## 1.9.2

- **Taking a file out no longer stops Claude from replying:** in 1.9.1, after a file was taken out of a chat, the next message to Claude failed with "Invalid signature in thinking block". Claude signs its thinking against everything sent before it, so thinking written below the file, with the file still there, no longer matched. That thinking is now left out of what is sent (the replies themselves stay), and thinking written afterwards is kept.
- **Recovering when Claude refuses old thinking:** the same refusal can follow any change to what came before a reply, such as a message deleted from the middle of a chat, or tools switched on or off part-way through. When it happens, the request is sent again once without earlier thinking, and the chat carries on.

## 1.9.1

- **Take a file out of a chat:** every file on a message of yours now has a × on its chip. It takes the file out of the chat, so nothing sent from then on holds it: when a document changes mid-chat, take the old copy out and attach the new one to your next message. The chip stays on the message, struck through, with an arrow that puts the file back exactly where it was. In a compacted chat the file leaves the summary that carried it too. The messages after the file are read fresh once, not from cache, the next time you send.

## 1.9.0

- **Space, under the sky:** a new scene in Extras → Under the sky. A colony on a cratered moon under a ringed giant: glass domes with a town inside, habitats, a comms tower, solar panels and a landing pad; a nebula, a ring station, asteroids and a small blue world rising; ships crossing in their lanes, a shuttle that lifts off the pad and climbs away, a rover on its road, and now and then a ship jumping away far off. Painted once in the theme's colours, at every hour of the sky.
- **The cyberpunk city's street is a true mirror:** the water now shows the towers that stand over it, dark shapes in the sky's glow, wobbling a little more with every row, their lights smeared down the wet ground. Before, it was rows of bars that matched nothing above them.
- **Signs that belong to their buildings:** in the cyberpunk city a rooftop board is no wider than its roof and stands on legs, screens are mounted on a wall, blade signs hang off the side on brackets, and shop fronts light the street. Neon haze sits low over the roofs, and two searchlights sweep behind the towers.
- **A moon worth looking at:** at night the moon has seas and craters, an edge that falls into shade, a glow and a faint ring of haze. With **The moon keeps its phase** on (Extras), it shows tonight's real phase, its dark side faintly there.
- **A fuller sky:** the galaxy's band carries its own dust of stars and clouds of the theme's colours.
- **Water that answers the sky:** the city's river and the mountains' lake show their reflections properly, and every scene with water carries the sun's path on it, or the moon's, under wherever it stands (at sea the path used to stay in the middle at night, with the moon off to the right).
- **The mountains' lake mirrors them again:** in installed copies the lake's reflection was drawn up behind the mountains, out of sight. It is back below the waterline, with snow on the higher peaks, pines along the shore, and a cabin with its lamp lit.

## 1.8.2

- **Model search in the Judge:** the judge model, and each writer in a battle, are picked from the same menu as in chat: type to filter the list, by provider, with a refresh. Before, they were plain lists to scroll.
- **The picker's last line opens Model providers:** "Add or find models…" at the foot of the model menu goes to Settings → Model providers, where an API is added, with Models on this PC the page under it. It used to open Models on this PC.

## 1.8.1

- **A new battle changes its rubric in place:** Edit (or View or copy, for the built-in one), Export and Import sit beside the rubric picker in New battle, as they do in New comparison.
- **Saved prompts in New battle:** Save this prompt keeps what both models write from with your saved prompts, under a name, and Use a saved prompt fills the box from them. The writing system prompt can be filled from a persona as well as from a workspace. They are the same prompts and personas as in Settings, under Personas and prompts, where you change and remove them.
- **Rubrics in Settings:** Judge rubrics lists every rubric, to change your own, copy the built-in one, start a new one, and import or export them.
- **The rubric's actions fit the theme:** Edit, Export and Import are small chips beside the picker, in place of the plain underlined links spread across the row.

## 1.8.0

**Fresh battles in the Judge**

Two models write from the same prompt, system prompt and reference files, with no chat behind them, and the Judge compares what they wrote. Nothing one model wrote ever reaches the other.

- **New battle:** set the prompt, the system prompt, the reference files, the two writers and the judge once. Both models then write side by side, live. Search, tools and pictures are off, so only what is on the page reaches them.
- **Each writer's own settings:** Settings beside a writer opens temperature, max output tokens, prompt caching, a local model's samplers and extra request parameters. A writer starts from that model's usual settings, and whatever you change is for this battle only. They are fixed when the battle starts, so every pass and every Continue is asked the same way, whatever your defaults become later; the battle shows them under "Show what they write from".
- **A side says when it stopped at the output limit**, so you know to press Continue; what it writes next is joined straight on, with no paragraph break in the middle of a sentence.
- **Each side has its own Continue, Stop and Start again.** Continue sends the same words to either side (you choose them, "Continue." to begin with), for when a model stops before the prompt is done. The text is read-only, so nothing can be pasted over or changed by hand.
- **Finished locks a side.** Tick it and that side can no longer be continued or started again until you untick it. A pass can be judged once both of its sides are finished.
- **Passes:** run the same setup again, fresh, as often as you want (up to six), so one lucky or unlucky run does not decide it. Each pass has its own tab.
- **Judge the passes you choose:** tick one, some or all. Each is judged as its own blind comparison of what the two wrote in that pass, in both orders, with the rubric as it was when the battle began, and the judge is told which pass it is.
- **The result averages the ticked passes:** every pass with its scores and verdict, the average, each criterion averaged, how many passes each took, and notes on where the passes disagree or a writer was uneven. Each pass's full report is one click away.
- Each judged pass also counts on the leaderboard under the writers' names, and what a battle writes is counted in the usage ledger with the Judge.
- If you change a pass after it was judged (untick Finished, then continue or start again), its comparison is removed, since it no longer matches the text.

**Also in the Judge**

- **A judge's report that runs out of room carries on by itself:** if a report stops at the output limit before its scores, the judge is asked to go on from where it stopped (twice at most) instead of the run being lost. If it still has no scores, the run says it was cut off. A run now has 32,000 tokens of room, up from 16,000, since a model's thinking counts against the same limit.
- **Keep one side, judge a new passage against it:** a finished comparison has New passage vs A and New passage vs B. Either starts a new comparison with that passage and its label first and the other side empty, and carries over everything it was judged with: the prompt, the system prompt, the reference files, the rubric, and the judge model with its settings. Paste a new model's passage as B and it is measured the same way the kept one was. The earlier comparison is left as it is.
- **The same rubric, even if you have edited it since:** a comparison made from an earlier one (New passage vs A or B, or Edit and re-run) is judged with the rubric exactly as it was then. If the saved rubric has changed or been deleted, the form says so and offers the saved one instead. Before, a re-run quietly used the rubric as it is now, or General fiction if it was gone.
- **Past comparisons in sight:** the Judge keeps every comparison until you delete it, but they were listed only in the sidebar, so with the sidebar closed there was no sign of them. The Judge's start page now lists them all, with the verdict and the date, beside New comparison and the leaderboard. An All comparisons button, in the header of whatever is open and at the top of the sidebar, goes back to that list. Open one and use Edit and re-run to judge a new model against the same passages and prompts.

## 1.7.0

**Story analysis of the files you choose**

- **Choose the files:** the Story analysis page lists every file in your writing folder with a tick box, its words, and how much of it a deep scan has already read and with which model. Untick the ones you want left out; the choice is remembered, and a new file is in until you untick it. "Not read yet" ticks only the files that still need reading.
- **A file a model will not read no longer ends the scan:** the part it declines is set aside and everything else is still analysed. The result says which files are missing and why, and "Try again" chooses them so you can pick another model.
- **Any model can fill the gaps:** what a deep scan reads is kept for each part of each file, whichever model read it. Adding the files you left out, or the ones a model declined, reads only those, with the model you pick, and puts them together with the rest; only the short closing call is made again. Tick "Read everything with this model" when you do want one model to read it all.
- **What a result covers:** each analysis says how many of your files it covers, which were left out (with "Add back"), and which models read it. Earlier results list what they covered too.
- **A note for the model:** say what it should know about the files (where they sit in the story, why they are here). The note goes with what is read in that run, is kept with those files, and is given to the closing call whenever they are part of an analysis.
- Reports quote your latest analysis of the folder or of several files, so leaving a few files out for good no longer leaves the report without one.

## 1.6.2

- **The sky by itself:** the Chats button now shows the scene and nothing else: no greeting, no message box, and no chat made, so there is no empty chat to delete afterwards. New chat (the + in the sidebar, Ctrl+N, or the button in the header when the sidebar is closed) brings the greeting, the message box and the header's buttons in with a short ease; Gentle motion fades them in and Off shows them at once. A chat picked from the list opens as before, and Settings > General can still have the button go back to the last chat instead.

## 1.6.1

**The Code agent, locked down**

The agent reads files, command output and web pages that someone else wrote, and any of them can hold text written to steer it. This release is about what happens then.

- **What it reads is information, not orders:** the agent is told that only your own messages say what to do, and a project's `AGENTS.md` reaches it fenced off as notes rather than as rules. Invisible characters, which can hide instructions in a file or a page, are taken out of what it reads from your files and from commands, and out of what it shows you; a command or a file name holding them is turned away rather than run.
- **A wider check on commands:** a command is now flagged when it reaches the network, downloads and runs a package (`npm install`, or `npx` with a tool the project doesn't have), touches keys, passwords or the clipboard, starts another shell or program, hides what it runs, changes Windows or how git runs, publishes, steps outside the project folder, or is too long to read at a glance. A flagged command says why, always asks, and can't be allowed for good. A folder whose git hooks or settings would run a program says so before a git command.
- **Edits that run by themselves always ask:** files that tools run or load unasked (editor tasks, CI workflows, git hooks, npm scripts), the notes an agent reads, and files that hold keys ask every time with a warning, even after Approve all edits.
- **Keys stay put:** files that hold keys or passwords (`.env`, private keys, credentials) are left out of searches, and reading one asks first and says that what the agent reads is sent to the model. Once it has read one, web search turns off for that session, since a search can carry text out. Commands are no longer given environment values that look like keys, tokens or passwords; if a build needs one, set it in the command.
- **A command you always allow asks again** after the agent has changed files without asking, because it may now run them.
- **Folders and names:** the agent won't open a whole drive, your user folder, Desktop, Documents or Downloads themselves, Windows, or where Tasogare and other programs keep their data. Links are listed as links and never followed out of the folder, a file that is a hard link to one outside is written as a new file, and names Windows reads differently from how they look (streams, device names, trailing dots) are refused.
- **Windows' own tools by their full path:** PowerShell and the other Windows tools Tasogare uses are run from the Windows folder, so a program of the same name in a project can't stand in for them. Commands still running when Tasogare closes are stopped.
- A session begun before this version gets the new rules with its next message.

No check makes running commands safe: a command you approve can do whatever you can, so read it first. These changes are there so that what you approve is what you see.

**Whole chat and the cache**

- **Changing a passage with the whole chat reads the cache again:** the request now sends the same tools, system prompt and history as your next message would, so the chat is read from the provider's cache instead of paid for in full. Before, a chat with choice cards or other tools missed the cache every time.
- **A mark when the cache has run out:** a provider keeps a chat's cache for 5 minutes (or an hour) after its last reply. Once that has passed, or when caching is off for the chat, the Whole chat switch shows a dot and says the chat will be sent at full price.

**Your data folder**

- **A moved folder that isn't there:** if your data lives somewhere else and that folder is missing at start (a drive unplugged, say), Tasogare asks whether to try again, go back to the standard folder, or quit. Before, it started in the standard folder without a word. A move you asked for shows its progress in a window instead of nothing, and one that fails says so and changes nothing.

**Moonlit Paper**

- **A sky drawn for paper:** on the light theme the scenes, the moon, rain, snow and shooting stars are drawn in ink and lavender so they show on the page, and the pixel city is an ink wash with windows lit in paper.

**Smaller ones**

- A link in a reply shows where it goes when you point at it.
- A library folder that can't be read just now (a drive asleep) keeps its passages instead of being indexed again later, and a file that is locked is left as it was.
- A model download that ends early is no longer taken for the whole file; starting it again picks up where it stopped.
- Until you choose a Motion setting, Windows' own animation setting decides: effects off there means Gentle here.
- Restarting the local model engine while it is still starting no longer leaves nothing running, and an MCP server changed or removed while it connects is closed rather than left behind.

**Themes**

- **Themes with more to them:** each theme now has its own still light and texture behind the chat and the sidebar, where before they differed in colour alone. Twilight keeps the last light in its upper corner and a warmth along the bottom; Ultraviolet glows violet with a trace of pink; Phosphor has scan lines and the dark edges of a tube; Nightshade and Midnight have faint stars; Ember glows from below with a few embers; Synthwave has its sun over a grid; Aurora has bands of light under stars; Campfire has firelight and sparks; Moonlit Paper has the grain of paper. Nothing in it moves, so scrolling is as fast as it was. High contrast stays flat, and a backdrop of your own still takes its place.
- **Details in each theme's colours:** a thin horizon line under the title bar, a bar beside the selected section, a lean towards the tools colour at the corner of your messages, quotes and scene breaks drawn in the theme's colours, a soft halo round the message box while you type, and scroll bars and dropdown arrows tinted to match. Some themes have a touch of their own: Send glows in Ultraviolet, Phosphor, Synthwave, Ember and Campfire, Phosphor's caret is green, and Midnight's title has a faint glow.
- **The theme picker shows scenes:** each card is a small picture of its theme (Phosphor's prompt, Nightshade's crescent, Midnight's moon, Campfire's fire, Synthwave's sun and grid) instead of three dots of colour.
- **Skies in every theme, yours too:** the skies on Insights, the Roadmap and the welcome are drawn in each theme's own colours, with the sun in its writing colour, and a theme you build gets all of this from the colours you pick. Dragging a colour in the builder no longer replays the sweep across the window.

**Fixes from a read-through of the whole app**

- **Writing, the last words:** words typed in the moment before opening another document, leaving Writing or closing the window always reach the file, and two saves of one document can no longer overlap and leave the older one on disk.
- **A chat holds still while it compacts:** sending, regenerating, editing and deleting wait until the summary is in, where before a message sent mid-way could be lost under it. Compacting also sends the chat's own tools, so the cache it was built on is read instead of written again.
- **Stopping and failing, said plainly:** Stop after a tool has run no longer repeats the text from before the tool; a server that fails part-way through a reply shows its reason instead of ending the reply as if it were finished; and an empty block in a stored reply is no longer sent back to Claude, which refused the whole chat over it.
- **Where you were reading:** deleting or restoring a message, or switching branch, no longer jumps the chat to the bottom. In a split, deleting everything below a message moves the other side's thread up with it instead of leaving it on messages that are gone.
- **Escape belongs to what is open:** Escape in a rename, an edit, the model filter or a menu closes that and nothing else; before it could also stop a running reply. A Settings box you were typing in is saved when a shortcut or Escape takes you away from it.
- **Tool approvals don't take the keyboard:** a tool asking to run no longer pulls the cursor out of the message box, so Enter at the end of a sentence can't answer it by accident. With nothing else focused, the keyboard still lands on Allow once.
- **Smaller ones:** Find with a great many matches no longer stalls the window; each judgment keeps its own open and closed parts; a judgment cut off by closing Tasogare reads as stopped instead of running for ever; a second click on dictation while it starts no longer leaves the microphone on; and Insights counts words such as "constructor" like any other word.

**Safety**

- **One Tasogare at a time:** opening it a second time brings the open window forward instead of starting a second copy on the same database.
- **Restoring a backup keeps what you have until the backup is in:** the backup is copied beside your data first and swapped in only when all of it has copied, so a backup that can't be read whole changes nothing. A backup that fails part-way removes what it wrote, a failed scheduled backup tries again in six hours instead of at every start, and an old failure message clears after the next good one.
- **Updates verify or refuse:** an update whose checksum can't be read is not downloaded at all, where before it was installed unchecked; an installer that fails to start is discarded so the next try fetches a clean one; and a double click can't start two installs. Publishing a release now refuses when the installer and its checksum file don't match.
- **Starting and restarting:** if Tasogare can't start it says why instead of leaving nothing on screen, and a restart (after a restore or a move of the data folder) stops the local model engine and MCP servers first rather than leaving them behind.
- **Code agent:** `.git` is left alone however it is spelt, a tool call cut off by the length limit is not run with half its input, and a session deleted while it was working stays deleted.
- **Models on this PC:** a download that can't be written (a full disk, say) fails with its reason instead of hanging, cancelling and starting a download again keeps the new one in the list, and an engine that can't be started says so.
- **Motion:** Gentle and Off now also stop the visitors' acts in the sky.

## 1.6.0

- **Twilight is now 黄昏 (Tasogare):** the same app under a new name. The window, the welcome and the installer show 黄昏, and the Start menu, desktop shortcut and installer files say Tasogare. Your chats, settings, keys, writing and backups stay where they were, and updating from an earlier version works as before. A taskbar pin made for Twilight may need pinning again.

## 1.5.5

- **No more meteor showers:** shooting stars no longer pile up while the sky above a chat is scrolled out of view and then all fall at once when you scroll back; each one clears on its own, and none are launched while the sky is away.
- **The cache bar stays:** its × now hides it for that chat only (turn it off everywhere in Model settings), and the compaction bar sits above it, so nothing moves under the pointer when compacting finishes. Before, a click meant for the compaction bar could land on the × and hide the cache bar in every chat for good. If yours is gone, turn it back on in Model settings: Show the cache status bar under the chat.

## 1.5.4

- **Changing a passage, easier to steer:** select text in a reply and Rewrite now has a pen beside it, to say why you want it rewritten; leave the note empty for a plain rewrite. While it works, Stop ends the request. The before and after stays inside the window instead of running off the bottom, can be dragged by its top to wherever suits, and closes with its × or Esc, so Accept and Discard are always in reach. The context switch now says what it sends, Whole chat or Passage only, and the before and after says which it was made from. Passage only now goes with the chat's system prompt too, so the voice holds either way.

## 1.5.3

- **Find goes to every match:** in a chat, Ctrl+F's arrows now bring each match into view. A match in something folded (a compacted chat's summary, a reply's thinking, a tool step, a collapsed code block, a system prompt shown in two lines) is unfolded first, and one deep in a long block of thinking is brought to the word itself, where before the arrows stayed on one spot. Words in the folded rest of a long message are now found too, and the message opens to show them, with no need to click Show all.

## 1.5.2

- **Smoother over the city:** scrolling past the city at the top of a chat no longer stutters on a fast display. Its few blinking windows and beacons are drawn apart from the still skyline, so a blink no longer repaints the whole city and its reflection; above a chat they hold still, and the river's ripples are moved rather than redrawn. The beacons now flash on and off, as real ones do.
- **The sky holds still while you type:** in a new chat, a message running onto more lines no longer shrinks the sky above it (which rescaled the whole scene with each new line); the box rises over the foot of the sky instead.

## 1.5.1

- **Charts answer at once:** pointing at a bar on the Insights dashboard, a day on the heatmap or a bar in Usage shows its date and figure straight away, in the theme's colours, instead of the browser's plain label after a pause.
- **Pasted writing can count:** when a lot of words appear in a file at once (over 20,000, so a paste or an import), Insights no longer quietly leaves them out. The dashboard asks: Count them books them as written on the day they appeared, Not my writing lets them go.
- **Settings, centred:** each Settings page sits in a centred column, with the room either side shared out, rather than against the left with the rest empty.
- **A preview in Appearance:** on a wide window, a few lines of chat sit beside the Appearance settings and show the theme, the chat text size and the colours of bold and italic words as you pick them.

## 1.5.0

**Extras**
- **The visitors take turns:** sit and watch an empty chat and the UFO comes first, then the whale, then the platypus, then a new visitor: a pumpkin plush, orange and softly glowing, with a teal stem, thin green limbs, white gloves and round black feet, drawn with the soft nap and stitched seams of the real thing.
- **Each scene gets its own acts:** on the city, the saucer beams the platypus up off a rooftop, the whale floats by as a blimp trailing FREE HUGS, the platypus runs the skyline, scrambling up the tall towers and nose-diving off the drops, and the pumpkin floats in to a little noodle bar on a roof, eats with his back to you and turns round grinning when he's done. On the cyberpunk city the platypus hops a laser, knocks one robot's head clean off, ducks another's swing and kicks it over, then runs from two more with lasers flying past; police drones chase the saucer, a holographic whale swims past and the pumpkin, side on, hauls a noodle cart down the street. In the dunes the platypus drives a buggy, the saucer takes a cactus, the whale breaches through the sand and the pumpkin floats across in a straw hat, sipping a drink. At sea the platypus surfs, the saucer goes fishing, the whale breaches with a spout and the pumpkin rows out and catches a boot. The pumpkin also roller-skates under a disco ball on the grid and snowboards along the mountain tops in a scarf, off the peaks and away to the right, and the platypus swims the mountain lake, diving and coming up further on. The city's acts play on the skyline's own roofs, wherever the window puts them.
- **More to the ocean and the dunes:** islands with lights, sailboats, gulls, a buoy, sparkles and soft foam at sea; buttes, saguaros, a camel caravan, rippled sand, a tumbleweed and sand blowing off the crests in the desert.
- The platypus is the same green one in every act. The one that peeks over the horizon now comes up somewhere new each time, on every scene (over a rooftop in the city, from behind a peak in the mountains or a crest in the dunes), and never quite the same: facing either way, tilted, nearer or further, then looking about.
- The comet flies head first, with a glowing head, instead of tail first out of the sky.
- **Weather** (Extras): now and then the sky clouds over and it rains, with a far-off flicker of lightning, or it snows, for twenty minutes or so. Snow comes in the winter months only, or any time if you choose. Never over the desert.

**Models on this PC**
- **Big models on a modest graphics card:** a mixture-of-experts model (the ones named like 35B-A3B, where only a few billion of its parameters work on each word) that's too big for your card now shows as fitting with its experts in system memory, still quick, instead of "partly in memory: slower". llama.cpp already runs it that way when it doesn't fit; Twilight now says so. Such a model's settings also offer All but its experts, which keeps them in memory on purpose, to leave the card free for a longer chat.
- **Compress a model's chat memory:** each downloaded model can keep its memory of the chat (the KV cache) compressed to half, with almost no difference, or a quarter, so a longer chat fits in the same memory.

**Fixes**
- Opening Settings → Voice for the first time no longer stalls: Windows' voices are read from the registry in a moment, instead of by starting PowerShell, which could hold the processor for several seconds after a restart.

## 1.4.0

**Chats**
- **Multiverse drafts, your way:** nothing is written until you've chosen how many drafts and whether they share your message or each get their own, every one editable, to compare ways of asking. A draft with its own message goes in as a new version of yours, and the panel shows each draft's message above it. The panel is wider, so up to five drafts sit side by side without a scroll bar.
- **Multiverse drafts:** the grid button on a reply writes several versions of it at once (2, 3 or 4) and shows them side by side as they come in. Use this makes one the reply shown; the others stay as versions to come back to. The first draft leads and the rest start once its prompt is cached, so they read the same cache rather than each paying to write it. Also in the command menu.
- **Branch map** (Ctrl+Shift+B, or Branches above a chat that has forked): the chat's whole tree drawn small, every version and regeneration, with the thread shown now in the accent colour. Long straight runs fold into a count, so even a 400-message chat fits. Hover a message to read its start; click it to show that branch.
- **Blind arena:** in a split chat, Blind shuffles the two models (a coin toss decides which pane gets which) and hides their names, prices and pickers. Once both panes have replied, vote A, B, a tie or both bad; the names show, and the vote joins your own arena table on the Judge's leaderboard, rated Elo-style. Another blind round shuffles again.
- **What caching saved:** the cache line under a chat shows what prompt caching has saved over its replies, and Settings → Usage says what it saved over the range and what the same requests would have cost without it.
- **When you sent it:** each of your messages shows how long ago it was sent (just now, 5 min ago, yesterday at 9:14 PM), with the exact date and time when you point at it.
- **Chats opens a new chat:** coming to Chats from another section starts at a new chat, under the sky. If you'd rather carry on where you were, Settings → General has The Chats button opens the last chat you were on. Ctrl+1 does the same.
- **Change a passage of a reply:** select text in a reply and a small toolbar offers Rewrite, Tighten, Expand, or any change you ask for. The model sees exactly what you selected, with the whole chat as context (read from its cache, and never added to the conversation) unless you switch that off. The change shows before and after; Accept saves the reply with it as a new version, the original one ‹ › away.
- **A slimmer passage toolbar in chats:** selecting text in a reply shows one slim row like the editor's: Ask, Rewrite, Tighten and Expand, with Ask opening its box only when you click it, and a small toggle for using the whole chat as context.
- **Compact a long chat:** sum up everything before your latest message and carry on from the summary, with that message and its reply kept word for word, quicker and cheaper, with everything above still there to read. With Claude it's Anthropic's own compaction; other models write the summary themselves. Set a size in Settings → General (say 250k tokens) and a quiet bar offers it when a chat gets there, or compact any time from the command menu. Your own summary instructions can replace the model's, and the documents, pictures and instruction changes you attached go in again right after the summary, word for word.
- **Compacting, while it runs:** the bar above the message box counts the time and has Cancel (from the command menu too), and the summary gets the model's whole output allowance, so a big chat's summary doesn't run out of room at a reply-sized limit. If it can't finish, it says why.

**Writing and your documents**
- **Continuity, in Writing:** the Continuity button checks the selection, or the whole document, against documents you pick (character profiles, lore, earlier chapters), with the writing tools' model, and says what it compared and how it holds up, not just whether anything clashes. Or ask it something: "does this fit her profile?" gets an answer from those documents, quoting them. Select a passage and choose Continuity in the menu that appears to check or ask about exactly that passage; it stays chosen while you work in the panel. Save a set you use often as a preset (Characters, Lore) or check against Everything; the panel shows about how many tokens it will send. Each clash quotes your text and the document that says otherwise: click either to see it, Fix the text proposes a rewrite in the editor to accept or reject, or Ignore it.
- **The context scout** (the first piece of 2.0, off until you choose a model): in Settings → Documents, pick a small fast model as the scout (Claude Haiku, or a local one) and before each reply it reads the library's best candidates for your message, asks for a few more searches if something is missing, and picks what the reply needs. What it picks comes as whole stretches of story in the order a reader meets them (Chapter 2 before Chapter 10), up to a word budget you set, rather than the top few snippets by score. If the scout fails, plain search answers as before. Try it from the search box with Scout, and judge it with Test the scout: a file of your own questions, each run through plain search and through the scout, with how much of what it needed each one found.
- **Passages know where they sit:** the document library keeps the headings above each passage ("Part one › The storm"), searches them with it and shows them beside it, and a heading always starts a new passage. The library is read again once to add them.

**Models on this PC**
- **Models on this PC** (Settings → Models on this PC): search Hugging Face for a model and open it to see every size, each marked with how it would run here: on your graphics card, partly in memory (slower), on the processor, or too large, worked out from this PC's memory and graphics card. Download one in a click (a model in parts too, and a stopped download picks up where it left off). Twilight fetches llama.cpp from its official releases and runs it for you: one server for every model in the folder, loading the one a chat asks for, in the model picker as This PC. LM Studio and Ollama still work as before.
- **Running models on this PC, your way:** each downloaded model has settings of its own: how much context, and whether it goes on the graphics card as far as it fits, all of it, or not at all. The page shows what llama.cpp has loaded, with its context and the memory it takes on the card and in system memory, and Unload frees it. Good first models suggests a few well-known models at the usual size, leaving out any too large and marking the best for this PC. The model picker has Find a model to run on this PC. The search lists only models that can chat, and a model's sizes no longer include helper files that come with it. The page opens at once: reading the graphics card took most of a minute on some PCs and now takes a moment.
- **Local model power tools** (Model settings → Local model tools, for models on OpenAI-compatible servers): Confidence keeps how sure the model was of each word. The pulse button on a reply then draws it as a heatmap, warmer where it was less sure; click a word to see the ones it nearly wrote there, and pick one to start a new version of the reply from that word, with the model carrying on after it (or write on from the word it chose). Local models also get samplers: Min P, Top P, Top K, repeat penalty, DRY, XTC and a seed, each off until you set it. The probabilities are kept apart from the chat, so long chats load as fast as before.
- **Offline voice** (Settings → Voice): the speaker on a reply reads it aloud in one of the voices Windows already has, at the speed you like, leaving out code and markup. The microphone in the message box takes dictation: press it, speak, press again, and your words go in where the caret is, transcribed on this PC by whisper.cpp (fetched from its official releases, about 9 MB, with a speech model from 148 MB). Nothing you say leaves the PC.

**The sky**
- **Under the sky** (Settings → Extras): choose what stands on the horizon of an empty chat and the top of every chat. The neon grid as before, an ocean with the sun's reflection on slow swells and a lighthouse sweeping its beam, low-poly mountains over a still lake, a city of spires and set-back towers lit floor by floor, mirrored in a river with lamps and passing car lights along the bank, desert dunes catching the last light, or a pixel-art cyberpunk city of neon signs and billboards with flying cars weaving through it, all mirrored in the wet street. Each takes the theme's colours, and all of it stands still under Gentle and Off motion.
- **Shooting stars, done properly:** now and then one streaks right across the sky on a path of its own, a bright head with a glow and a long tapering tail, sometimes with a second close behind. The stars have more to them too: some faintly warm or cool, the brightest with soft flares and halos.
- **Surprises, modelled:** the sky's easter eggs are now little low-poly models made in Blender: a UFO whose lights turn as it bobs across and beams something up, a sky whale swimming past with its tail beating, a lighthouse on the horizon whose beam sweeps the sky, and a hot air balloon rising past the sun. Each takes the theme's colours and loads only when it appears. And Phosphor has a visitor of its own, if you look closely and keep very still.

## 1.3.0

**Extras: the sky, small motions and celebrations** (Settings → Extras, each its own switch; Gentle or Off motion stills them all)
- **A sky that follows the clock:** the sky behind an empty chat and above every chat goes from dawn to day, dusk and night as the hours pass, with a moon after dark. Or hold it at the time of day you like.
- **Night falls on a long session:** the top of a chat slowly darkens over a few hours of writing.
- **Seasons** (off at first): snow in winter, petals in spring, fireflies in summer, leaves in autumn, bats and an orange sun around Halloween, and fireworks for the new year.
- **Surprises** (off at first): sit and watch an empty chat for a while, and every so often something crosses the sky.
- **Small motions:** the rail's highlight glides to the section you pick; your message lifts into place when you send it; versions slide in from the side you went; a choice card's options fan in; buttons give a little under a click and menus rise into place; the spinner is a small moon on its orbit.
- **A sun that rises while a reply streams** and **a sweep for a new theme** (both off at first).
- **Constellations:** an achievement's notice draws its own small constellation.
- **A glow for a good day's writing:** a warm light rises from the bottom of the window when the day's words pass 250, 500, 1,000 and on.
- **Warmer light late at night** (off at first): between midnight and 5 am, the colours warm slightly, like a reading lamp.

- **Bookmarks:** star a reply (a turn in the story, a fact worth keeping) and a star in the chat's header jumps between your bookmarks on that branch.
- **What a big message costs, before you send it:** once what's in the box and attached passes about 8k tokens, a line above it gives the size and, for a priced model, roughly what it costs to send (and that it's cached after).
- **Continue:** a reply that stopped at the max output tokens says so, with a Continue button that asks for the rest in a new message, so everything before stays cached.
- **Chats reopen where you left them:** come back to a chat and it's at the message you were reading; left at the newest message, it opens there. Remembered across restarts.
- **A gentle signal when a long reply is ready:** if a reply takes 10 seconds or more and you're in another window when it finishes, Twilight's taskbar button glows until you come back. A quiet Windows notification can come too (Settings → General).
- **Select and copy while a reply is still coming in:** the paragraphs a reply has finished are drawn once and left alone, so you can select and copy them mid-stream without flicker. While you're selecting, the chat stops following the new text; it carries on once you let go.
- **Find on the page (Ctrl+F):** a small find bar lights up every match in the open chat (or Judge, Code, Settings), with "3 of 12", Enter and Shift+Enter to step through them and Esc to close. The writing editor keeps its own find.
- **Choices in the middle of a reply:** when a model puts its numbered choices before other sections, the list still becomes a card, as long as it plainly is a decision (a title like Choices or What do you do?, or a Something else option). The sections after it stay in the reply. Rules drawn around a title ("—— CHOICES ——") are left off the card.
- **Fixed: the delete menu vanished before you could reach it.** Right-click the trash under a message and the menu now stays open until you choose, click elsewhere or press Esc.
- **Bold text in colour:** bold words in chats take a soft shade of the theme's writing colour, so they stand out as you read. In Settings → General, switch it off, or pick any colour you like with the swatch beside it (Use the theme's goes back).
- **Italic text in colour too:** italic words take their own soft colour from the theme (apart from bold's), with the same switch and colour picker.
- **Settings, easier to find your way around:** a new Appearance page holds the theme, background, motion, chat text size and bold and italic colours. General keeps how chats behave (the cache line, spelling, Game Format). Request logs moved to Data, with backups. Library is now Personas and prompts, and Writing is now Documents (the writing folder and the document library), together under a Writing group.
- **Lettered choices:** options written as A. / B. / C., with or without a bullet in front (* A.), become a card like numbered ones.
- **Settings opens on General.**
- **Game Format catches every divider:** with Remove the dividers on, lines like ———, * * * and <hr> go too, as does a --- right under an HTML line.
- **Thinking stays folded until you open it,** while it's being written too, and stays open once you do. The "open as it's written" option is gone.

## 1.2.0

- **The system prompt lives with the chat:** it's no longer in Model settings. On an empty chat, a small System prompt button under the greeting (No system prompt when there isn't one) opens it to check or set before the first message; once the chat starts, it's at the top.
- **Attach opens where you last attached from,** instead of the writing folder every time.
- **What you were typing waits for you:** text and attachments in the message box stay put when you go to another section or Settings and back, and the text is kept across restarts.
- **Fixed: Copy did nothing.** The copy buttons used the page's clipboard, which Twilight refuses along with every other web permission. They now use Twilight's own, and show a tick and "Copied" for a moment.
- **Your message's tools sit under it,** at its right edge (edit, copy, regenerate, delete), like a reply's.
- **Edit without sending:** editing one of your messages offers Save as well as Save and send. A saved edit waits as the newest message, with Send under it for when you're ready.
- **The choice cards how-to, on show:** when choice cards add their how-to to the system prompt, the top of the chat says so, shows what's added, and lets you stop adding it.
- **Each model's own defaults:** in Model settings, Save as this model's defaults keeps its effort, thinking, temperature, max output tokens and extra request JSON. Whenever you pick that model, or a chat starts with it, those settings come with it. The system prompt stays with the chat. Picking a model starts its own prompt cache anyway, so this never costs a cached one.
- **Fixed: a new chat in a workspace could miss the workspace's system prompt.** When New chat reused an empty chat, it only moved it into the workspace, so the chat kept an empty prompt. It's now set up afresh with the workspace's prompt and model.
- **A chat begins under the evening sky:** above the first message is half a screen of the sky from the empty chat, so scrolling to the top of a chat brings it back into view. At its foot is the chat's system prompt.
- **The system prompt, where you can see it:** read, copy or edit it at the top of the chat. Saving a change sends the chat again under the new prompt (the prompt cache restarts), or choose From the next message on to keep the cache.
- **No lost system prompts:** every prompt a chat replaces is kept under Earlier system prompts, with when it was replaced, to read and copy. Replies written under an earlier prompt say so quietly, and open to show the prompt they were written under.
- **The model's thinking, always there:** every reply that thought has a folded Thoughts section under the model's name, saying how long it thought ("Thought for 1m 13s"). Open it to read the thinking. While a reply is being written the thinking shows as it comes; turn that off in Model settings to keep it folded.
- **Chat text size:** Small, Medium or Large in Settings → General, for the words in chats, your messages and the message box. Medium, the new default, is a step bigger than before.
- **Model settings closes when you click outside it.** Pin it with the pin beside the close button to keep it open while you work.
- **The window opens as you left it:** the size and place it had when you closed it, or maximized if it was. A window last left on a monitor that's since been unplugged opens centred on the screen you have.

## 1.1.0

**From your feedback on 1.0**
- **A retro evening in new chats:** the empty chat is now a fuller sky, with a deep field of stars, a band of the galaxy, a striped sun on the horizon and a glowing grid running toward you. It takes each theme's own colours. The grid drifts, a few stars twinkle and the odd shooting star crosses; under Gentle or Off motion it all stays still. The greeting is larger, and says which model is ready when you've picked one.
- **Model settings before the first message:** the Model settings button works with no chat open. It starts the chat your first message would, so the model and its options can be set before you type.
- **Max output tokens takes any number:** type 1000 or 3500 and it stays as typed (it used to jump to the minimum at the first digit, and the arrows moved in steps of 256). The slider still moves in steps of 256.

## 1.0.0

**Faster**
- **The window appears in half the time:** it now shows at once in your theme's colour (274 ms after launch instead of 563 ms on the test machine) rather than waiting, hidden, for its first paint.
- **Less to load at start:** the page reads 0.5 MB of script instead of 1.4 MB. Settings, Judge, Code, Insights and the editor load in the background once the window is up, so they open at once when you get to them.
- **A check that no longer grows with your history:** at start, Twilight looks for replies a crash left unfinished. It used to read every message to do it; now it reads a small index, so a long history no longer slows starting.
- **Measured:** `node scripts/bench.cjs <label>` times startup, opening things, memory and scrolling on a lived-in profile; the numbers before and after are in bench/README.md.

**Polish**
- **Checkboxes and dropdowns look like Twilight's own:** an outlined box when off and a filled tick when on, instead of a flat grey tile; dropdowns draw the app's chevron. Each MCP server has the same on/off switch as a provider.
- **Split view:** the footer under a reply wraps in a half-width pane instead of running off the edge.
- **The Code header:** the folder, the instructions file and the Web switch are matching chips, the model picker is a pill, and on a narrower window the least needed pieces give way first.
- **Smaller things:** the Code session list shows each project folder by name instead of its whole path; a prompt inserted after your words keeps a space between them; hints no longer cover an open Tools or Prompts menu; the empty chat's evening fades into the message box instead of ending in a hard edge; theme cards fill the width; buttons beside a field match its height; diffs have even padding.


## 0.9.0

**Document library**
- **Your writing, searched for each message:** add folders of your own writing and notes in Settings → Writing. Turn on Document library in a chat's Tools menu and each message brings the passages that bear on it, with a chip on the message saying where they came from. A regenerate sends the same passages, so the cache holds.
- **Built for big collections:** a full-text index on this PC (only changed files are read again), so even very large folders are searched in an instant. Hidden folders like .obsidian are left out.
- **Search by meaning:** choose an embedding model (nomic-embed-text on Ollama, say, which keeps everything on this PC) and searches blend word matches with matches by meaning.
- **Models that search for themselves:** Claude, and models whose provider lists tool calling, get a search_library tool to look further mid-reply, rephrasing when the first passages aren't enough.
- **Try a search** in Settings to see what a message would bring.

**Code**
- **Plan mode:** the agent looks around and writes a numbered plan; edits and commands are declined until you press Run this plan (asking first, or accepting edits). The model is told when the plan is approved.
- **A task list:** for longer work the agent keeps a checklist of its steps, shown above the message box as it goes.
- **Project instructions:** a TWILIGHT.md, AGENTS.md or CLAUDE.md at the top of the folder is read into the session, and shown in the header. Change it mid-session and the new version goes in with your next message, so the cache holds.
- **Web search and fetch:** switch Web on for a session with a Claude model, and the agent can search and read pages; each search shows in the transcript.
- **Rewind to any message:** hover one of your messages and choose Rewind to here. Every file changed since goes back, the conversation is cut there (what came before still reads from the cache), and the message returns to the box to edit and send again.

**Look and feel**
- **Arrange the rail:** drag the sections on the left into your own order. The one you hold lifts and follows the pointer, the others slide aside, and a soft outline shows where it will land. Alt+Up and Alt+Down move the focused one. The order is remembered.
- **Moonlit Paper, a light theme:** warm paper, dark ink, accents deep enough to read on it, and a dawn sky on the Roadmap, Insights and the welcome. Every text colour is at least 4.5:1 against what's behind it, and scroll particles paint over the paper instead of glowing. Pick it in Settings → General or with Ctrl+K.
- **The way to 1.0:** on a wide window, the Roadmap has a panel beside it: how far along 1.0 is, each release as a step you can click to jump to, and what has shipped in each area.

**Writing**
- **Spelling:** misspelled words are underlined as you type, in the editor, the message box and everywhere else. Right-click one for suggestions, or to add it to the dictionary. It's Windows' own spellchecker with the languages set in Windows, so it works offline and nothing is downloaded. Switch it off in Settings → Writing.
- **A right-click menu:** cut, copy, paste and select all, wherever you type.

## 0.8.0

**Chat**
- **Regenerate from your own message:** your messages now have a regenerate button too, next to edit and copy. It adds another version of the reply, like the one on the reply itself.

**Your data**
- **Backups:** Settings → Data backs everything up: chats, workspaces, settings, encrypted keys, your background, generated pictures, and your theme, motion and shortcut settings. Each backup is a plain folder, in "Twilight backups" in Documents or a folder you choose. Back up now whenever you like; automatic backups run daily or weekly and keep the last ten (you can change that). Older automatic ones go to the Recycle Bin, and ones you made stay until you remove them.
- **Restore:** pick a backup and Twilight backs up what's there first, restarts, and puts the backup in place before anything opens.
- **Move your data:** keep it on another drive or in a synced folder. Twilight backs up first, restarts, copies everything, checks the copy and only then uses it. The old copy stays where it was until you remove it, and you can move back any time.

**Tools**
- **MCP servers:** add servers in Settings → Tools, either a program on this PC (stdio) or a server at an address (HTTP), then switch them on per chat in the Tools menu. Test shows whether a server connected and lists its tools. Environment values and headers are encrypted like API keys.
- **You approve each call:** by default a tool call waits in the reply, showing the tool and its arguments, for Allow once, Always allow, or Decline. A server you trust can be set to run calls without asking. Stopping the reply declines whatever is waiting.
- **Tools inside the reply:** a reply can call tools over several rounds and carry on with the results. Each round is stored with the reply and resent exactly, so the cache holds. The reply lists every tool it used, with what went in and what came back.
- **Pictures:** choose an image model in Settings → Tools (OpenAI's images endpoint or an OpenRouter image model), switch Pictures on for a chat, and the model can make an image when you ask. It's saved in Twilight's data folder and shown in the reply.
- **Chatting with an image model:** a model that draws (Nano Banana on OpenRouter, for one) is asked for pictures as well as text, and the picture it sends shows under its reply and is kept in Twilight's data folder. Before, the picture was made and billed but not shown. Models like this are marked Image output in the model list; press Test connection on OpenRouter to refresh it.

**Extras**
- **A new Extras page** in Settings, for things that are just for fun. Everything there starts off.
- **Scroll particles:** switch them on and scrolling through a chat throws up particles: a few when you scroll slowly, a shower when you fling. Six styles: Stardust, Sparks, Fireflies, Snow, Constellations (blue stars that join up as they drift) and Bats (dark, outlined in green, flapping up and around). They only follow scrolling you do, not a reply being followed as it streams, show only with Motion on Full, and stop drawing the moment the last one fades.

**Code**
- **A Code tab (Ctrl+5):** open a project folder and work in it with an agent, on any model you've set up. It lists, reads and searches files, edits and creates them, runs PowerShell commands, and asks you when it's unsure, with suggested answers.
- **You approve what changes:** every edit shows its diff first and waits for you. Commands wait too, and those that could delete, overwrite or throw away git work are flagged with a warning and can never be allowed for good. Decline with a reason and the agent reads it.
- **Three modes:** Ask first (the default), Accept edits (changes go through, commands and deletions still ask) and Read only.
- **Nothing is lost:** each change is snapshotted before it's made, so Undo puts back the last one and Undo all every one. Deleted files go to the Recycle Bin. The agent can't reach outside its folder or touch files inside .git, and it's told when you undo something.
- **Cache-friendly:** like chats, each step resends the one before exactly, so long sessions read mostly from the prompt cache; the session shows how much.

**Look and feel**
- **Clearer Settings headings:** the group names in Settings (App, Models, About) are now in the accent colour and bold, with a line between groups, so they no longer read like one more page.
- **Frame your picture:** with your own background picture, drag the preview to choose which part shows and zoom in to crop tighter.
- **Nebula and Embers now show.** A mistake in how they were written made the window skip them entirely; they're back, much richer: Nebula's clouds have stars through them, and Embers has sparks rising from the glow.
- **Starfield, filled in:** nearly three hundred stars of every size and warmth, and a faint band of sky light across them.

## 0.7.0

**Look and feel**
- **Backgrounds:** Settings → General → Background puts a picture of your own, or one of six gradients (Dusk, Aurora, Nebula, Embers, Deep sea, Starfield), behind the whole window. Darken and Blur keep text easy to read, and the sidebar turns to frosted glass over it. Your picture is copied into Twilight's data folder and never leaves your PC.
- **Five more themes:** Midnight (near-black navy and ice blue), Synthwave (hot pink and cyan on deep purple, with a horizon grid), Aurora (green and violet over dark teal), Campfire (warm amber and gold) and High contrast (black, white and yellow, with strong lines and a thick focus ring).
- **Your own theme:** pick a ground colour and three accents in Settings → General, and Twilight builds the rest. Every colour is checked to keep text readable (4.5:1 or better); one that wouldn't be is lightened, or for the ground darkened, and the page says so.
- **Motion:** pages fade in as you switch, new messages ease in, and the window opens on a moment of evening glow. An empty chat now has a small evening of its own behind the greeting. Settings → General → Motion has Full, Gentle (fades only) and Off, and Windows' "reduce motion" setting counts as Gentle.

**Chat**
- **Web search and web fetch:** switch them on per chat in Tools. Claude uses Anthropic's own search and page reading (billed per search) and OpenRouter uses its web plugin. Replies show what was searched and read, with numbered sources that open in your browser.
- **Date and time:** each message you send can carry your local date, time and time zone. It goes into that message, not the system prompt, so earlier messages and the cache stay as they were.
- **Split differences:** a Differences button in split view marks the words that differ between the two panes' latest replies, each in its pane's colour, with a count and a similarity. Very long replies are compared paragraph by paragraph.
- **Personas:** a persona is a saved system prompt with a name and a one-line description, and optionally a model and choice cards. Start a chat from one with "New chat from a persona…" in the command menu or from Settings → Library. In a chat that's already going, apply one from Model settings, either as the system prompt (the cache restarts) or as a change from the next message (the cache holds).
- **Prompts:** save the messages you send often and put one in the message box from the new Prompts button in the composer. A prompt with `{{input}}` asks for that part first. Settings → Library keeps personas and prompts, and exports or imports them as one file.

**Usage**
- **Usage page:** Settings → Usage shows your tokens and spend over the last 7 days, 30 days, 12 months or all time, with a bar for each day or month, a table by model, and the chats that spent most. Judge runs count as their own line, and anything without a price is named, with a link to Prices.
- **Priced with your own list:** every count uses today's prices, yours included, so changing a price re-prices the past too. Ctrl+K → Usage goes straight there.

## 0.6.0

**Installing**
- **An installer that looks like Twilight:** the same evening as the app's welcome, with the sun setting behind the wordmark, a glowing progress bar, and Open Twilight at the end. It installs just for you, never asks for admin rights, and updates stay silent. On a PC without Microsoft's WebView2, the classic installer opens instead.

**Chat**
- **Your own prices:** Settings → Prices takes a price per million tokens for any model, with * for whole families, and overrides the built-in list. Local models can be priced too.
- **OpenRouter's own cost:** replies through OpenRouter show what OpenRouter says they cost.

**Judge**
- **Leaderboard:** a running tally of every judgment by who wrote each passage, with wins, losses, ties, average score and an Elo-style rating. It's at the top of the Judge sidebar; judgments count when both passages are labelled.
- **More than two passages:** add up to six to one comparison. Every pair is judged blind, in both orders, as its own judgment, and the round gets its own leaderboard. Pairs share the cached context and run three at a time, so a round stays inside ordinary rate limits.

**Fixes**
- The welcome's tagline no longer touches the "g" in the wordmark.

## 0.5.0

**Getting around**
- **Command menu (Ctrl+K):** every command, chat and document by name. Letters in order are enough ("splt" finds Clone into split), arrows move, Enter runs.
- **Search everything (Ctrl+Shift+F):** every message in every chat and every document in the writing folder, as you type. A result opens its chat at the message (switching versions if it's on another one), or its document with the match selected.
- **Shortcut sheet (Ctrl+/)** and **rebindable keys:** Settings → Keyboard shortcuts lets you give any command your own keys, or none. New: Ctrl+1 to Ctrl+4 switch between Chats, Writing, Judge and Insights.

**Chat**
- **Context meter:** the cache bar shows how much of the model's context window the chat fills, with a bar that turns amber at 70% and red at 90%. Split panes show it in their footers.
- **Branch into a new chat:** a new button on every reply starts a new chat with everything up to there. Messages are copied exactly, so the branch's first message still reads from the prompt cache.
- **Change instructions without losing the cache:** Model settings has a new box for instructions that apply from your next message on. They go into that message instead of the system prompt, so everything before it stays cached. The composer shows the change is queued, and the message carries an "Instructions updated" chip.
- **Choice card keys:** press 1–9 to pick (Alt+1–9 while typing). With several decisions, each number fills the next one and Enter sends. **More options** asks the model for different ones.
- **Adventure workspaces:** a workspace can start its new chats with choice cards on.
- **Images and PDFs:** attach them with the paperclip, drop them on the composer, or paste a screenshot. They go to the model as the files themselves (Claude reads both natively; OpenAI-compatible servers get image and file parts), and replay unchanged so the cache holds. Images show a thumbnail before sending.
- **Attach a document:** a new button next to the paperclip finds a document in your writing folder and attaches its text.
- **Game Format for a whole chat:** "Copy the chat for a game" in the command menu copies every reply on the thread, reflowed, without the choice cards.
- **Undo for more things:** moving a chat to the trash, moving a chat or document, renaming, and deleting a workspace (it comes back with its settings and chats) all offer Undo.
- **Syntax highlighting** in code blocks, in each theme's own colours, for the languages models write most. Twilight's own highlighter, so it adds no weight and keeps up while a reply streams.

**Look and feel**
- **Section rail:** Chats, Writing, Judge and Insights moved from tabs to a rail down the left edge, each an icon with its name, with Search and Settings at the bottom. It stays when the sidebar is hidden; click the section you're in to hide or show the sidebar. The sidebar can now go narrower.
- **Three new themes:** Phosphor (black and green, like an old terminal), Nightshade (black with royal purple) and Ember (black and red, with orange and gold). Pick one in Settings → General, in the welcome, or from the command menu. Every theme keeps text readable to the same contrast standard.

**Writing**
- **Rename and remove folders and documents** from the sidebar (hover a row). Removing goes to the Recycle Bin, never straight to deletion, and asks once first. Document context follows a rename.
- **Game Format in the editor:** copies the selection, or the whole document.

**Writer insights**
- Moving or renaming a file is no longer counted as new writing.
- **Earlier results:** Story analysis, Focus and Insights keep up to 30 past results each. Pick one from "Earlier results" to read it again, or remove it.
- **Calls at once:** a deep scan can read 1 to 10 parts of your manuscript at the same time. The same model still writes the final themes.
- **Edits cost less to rescan:** where a deep scan cuts your text into parts now depends on the text itself, not on counting from the top. An edit only changes the part it's in, and the rest are never paid for twice.
- Common words like "The" are no longer suggested as character names.

**Fixes**
- The sidebar can't be dragged so narrow that the tab names get cut off.

## 0.4.0

**Writer insights** (a new tab)
- Your writing folder seen as numbers, opening on today's count under a twilight sky:
  - **Dashboard:** words written today, this week, month and year; your streak and best day; the last 14 days.
  - **Heatmap:** every day of the year you wrote, plus the hours you write in.
  - **Word analysis:** sentence length, dialogue share, adverb density, vocabulary, most used words.
  - **Characters:** screen time, who shares scenes with whom, where each one lives. Names are suggested from your text; aliases count as the same character.
- Words written are measured as your files grow, so they count wherever you write: in Twilight, Obsidian or anything else.
  - The first scan is a baseline: a finished manuscript isn't "written today".
  - A big new file is treated as an import, and cutting text never counts against you.
- Files are read in the background, and only the ones that changed. Millions of words take seconds.
- **Achievements:** 43 of them. Ones you'd already earned unlock quietly; new ones share a single notice.
- **Story analysis** (AI):
  - A quick sample, or a deep scan of every word, giving content breakdown, genres, tags with subtags, themes and a summary.
  - The deep scan never pays twice for text that hasn't changed, and you see the cost estimate first.
- **Focus** (AI): a few concrete things to work on, with quotes from your recent writing and an exercise for each.
- **Insights** (AI): observations about your habits and rhythms, from your statistics only. No manuscript text is sent.
- **Reports:** week, month, year and all-time recaps as single HTML files that open in your browser, optionally with your saved AI results.

**Look and feel**
- New **Ultraviolet** theme (Settings → General → Appearance): deep violet with magenta and pink. The window frame follows.
- **Tools** menu in the composer: choice cards, the choice-menu tool, how choices are read, and the how-to, all in one place. Choices and Tools explain themselves when you hover.
- **Model providers, redesigned:** providers on the left; the one you pick fills the right with its connection settings and a grid of its models. A provider without models shows the steps to get some.
- **Models start hidden:** tick the ones you want in the picker, with Show all and Hide all. After updating, only the model you're using stays ticked.
- **Roadmap page** in Settings: what has shipped, what's next and what's later, as a timeline and cards.
- Clicking a tab while Settings is open now closes Settings.
- Saving a document no longer fails now and then on Windows when another program (an antivirus scan, a sync client, Obsidian) has the file open for a moment; Twilight retries the save.

**Clearer API key problems**
- A pasted key is cleaned up before it's saved: an `ANTHROPIC_API_KEY=` or `x-api-key:` prefix, `Bearer`, quotes, and spaces or line breaks from copying. Keys you already saved are cleaned too.
- When Anthropic rejects a key, Twilight says what kind of key it is (never the key itself):
  - a Claude subscription sign-in token (`sk-ant-oat…`), which the API doesn't accept;
  - a key from another service;
  - or a real API key that's been revoked or deleted.
- An Anthropic endpoint written with `/v1` at the end now works; Twilight no longer doubles it.

**One repository**
- Twilight's source, releases and this changelog now live together at github.com/invictus-1/twilight, and updates come from its releases. If you have an earlier version, install this one by hand once.

## 0.3.0

**Choices as a tool call**
- New in Model settings, under Choice cards: each way of offering choices has its own switch. Turn on any combination:
  - **Tool call:** the model calls `present_choices` with the options as data. The card is drawn from that, so there's no text format to follow or misread.
  - **Choices blocks:** a ```` ```choices ```` block written in the reply.
  - **Plain numbered options:** written at the end of the reply, under a title that asks or with a "Something else" option.
- Your pick goes back to the model as the call's result: one line per decision ("Outfit: Coat"), or just the pick when there's one. Groups, context lines, option details and the "Something else" box all work the same as with text choices.
- Works with Claude and with OpenAI-compatible servers whose models support tool calling (OpenRouter, LM Studio, Ollama, llama.cpp with tool support).
- "Add Twilight's how-to to the system prompt" is its own switch. It adds one instruction at most: for the tool if that is on, otherwise for choices blocks. Turn it off when your own prompt already explains how to offer choices.

## 0.2.0

**Updates**
- New Settings > Updates page. It shows your version and when you installed it, checks for new releases once a day (or when you click Check now), and updates in one click.
- You can roll back to any of the last three versions. Twilight saves a copy of its database before every switch and keeps the last three copies.

**Settings and providers**
- Settings is now a full page with sections, and each section says what it's for.
- Model providers page: each provider shows its status, model count, an on/off switch and Test connection. Each model shows the context size, output size, capabilities and effort levels its provider reports. You can rename or hide a model, or add one by hand.
- Fixed: Anthropic keys were rejected when Twilight was started from a terminal that had its own Anthropic endpoint set.

**Chat**
- Message actions:
  - Edit any message. The edit is saved as a new version, and editing your own message gets a new reply.
  - Delete a message, or right-click the trash to delete it and everything below it.
  - Undo straight after a delete, or open Recently deleted later to read or restore it. A restore after later messages comes back as another version.
- Replies show tokens per second.
- Choice cards from plain text: with Choices on, numbered options at the end of a reply become a card when they look like a decision, either with a "Something else" option or under a title that asks ("What do you do?", "Choices (Night)"). Other numbered lists stay lists.
- One reply can hold several decisions, such as an outfit and then what to do, or one per character. You pick in each one, and nothing sends until you press Send choices. Options keep the detail bullets written under them, and "Something else" becomes a box for your own words.
- You can drag the sidebar edge and the split divider to resize them. Double-click either one to reset it.

## 0.1.0

First build: chat with Claude and local or OpenAI-compatible models, split compare, the Writing editor with Forge-style tools, workspaces, the Judge, Game Format, choice cards and status card rendering.
