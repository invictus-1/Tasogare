import { LOCAL } from './edition'

// What can go wrong in Tasogare: a number that never changes, where it was, what happened, what to
// try. These words are all the problem log ever says (see problems.ts). A number is never given to
// something else, also when its problem is gone. Only text written right here belongs in this list.

export const APP: string = LOCAL ? 'Tasogare Local' : 'Tasogare'

const HELP = 'If it keeps happening, copy the report below and send it to whoever helps you with Tasogare.'
const INTERNET = 'Check the internet connection, or try again later.'
const DISK = "Check that the disk isn't full."

export const PROBLEMS = {
  Crash: [1, 'Inside Tasogare', "Something failed that shouldn't have.", HELP],
  ClosedUnexpectedly: [2, 'The last time Tasogare was open', 'It ended without closing. It crashed, or it was ended from outside, in Task Manager for example.', 'If it keeps happening, look for other entries around the same time.'],
  Page: [3, "Tasogare's window", 'Part of the window stopped working.', 'Close Tasogare and open it again.'],
  Screen: [4, "Tasogare's window", 'The whole window stopped working.', 'Press Reload on the page that appears. If it keeps happening, close Tasogare and open it again.'],
  WindowEnded: [5, "Tasogare's window", 'The part of Tasogare that draws the window ended.', 'Close Tasogare and open it again.'],
  HelperEnded: [6, 'Inside Tasogare', 'A part that draws or plays things for Tasogare ended. It starts again by itself.', "If the window looks wrong, close Tasogare and open it again. Updating the graphics card's driver can help."],

  StartFailed: [10, 'Starting Tasogare', "It couldn't start.", "Restart the PC. If it happens again, put back a backup from Settings, Data once it starts."],
  DataSave: [11, "Tasogare's own data", "Something couldn't be saved or read.", DISK],
  KeyRead: [12, 'Saved keys', "Windows couldn't unlock a saved key.", 'Enter the key again in Settings. Keys only work on the PC and the Windows account they were saved on.'],
  LogWrite: [13, 'Request logs', "An entry couldn't be added.", DISK],
  DataDamaged: [14, "Tasogare's own data", "The file with your chats and settings is damaged and can't be read.", 'Choose a backup when Tasogare asks. The damaged file is kept beside it. If it happens again, check the disk.'],
  PlaceDamaged: [15, 'Where your data is', "The note that says where your data was moved to can't be read.", 'Choose the folder when Tasogare asks. Nothing in it was changed.'],

  BackupMake: [20, 'Making a backup', "The backup couldn't be made.", "Check that the backups folder is there and its disk isn't full."],
  BackupRestore: [21, 'Putting back a backup', "The backup couldn't be put back, so your data stayed as it was.", "Check that the backup's drive is connected, or choose another backup."],
  DataMove: [22, 'Moving your data', "Your data couldn't be moved, so it stayed where it was.", 'Check that the new folder is there and has room.'],

  DocumentSave: [30, 'Saving a document', "A document couldn't be written to its file.", "Check that its folder is there and the disk isn't full. Until then Tasogare keeps the words, and closing puts a copy in its own folder."],
  DocumentLibrary: [31, 'The document library', "It couldn't be brought up to date.", 'Check in Settings, Documents that the model it uses can be reached.'],
  Insights: [32, 'Writer insights', "The writing folder couldn't be read.", 'Check in Settings, Documents that the folder is there.'],

  ModelAnswer: [40, 'Asking a model', 'The service answered with an error.', '401 or 403: check the key in Settings. 429: wait a little. 500 and higher: the service has trouble, so try again later.'],
  ModelReach: [41, 'Asking a model', "The service couldn't be reached, or the connection was lost.", 'Check the internet connection. For a model on this PC, check that its program is running.'],
  ModelOther: [42, 'Asking a model', 'It stopped before it was done.', 'Send it again. If it keeps happening, check the key in Settings, or try another model.'],
  Picture: [43, 'Making a picture', "The service didn't give a picture.", 'Check the picture model in Settings, Tools.'],

  UpdateCheck: [60, 'Looking for updates', "GitHub couldn't be reached, or didn't answer properly.", INTERNET],
  UpdateDownload: [61, 'Updating Tasogare', 'The download stopped before it was complete.', 'Check the internet connection and try again.'],
  UpdateDamaged: [62, 'Updating Tasogare', "The download arrived damaged, so it wasn't used.", 'Try again.'],
  UpdateSave: [63, 'Updating Tasogare', "The update, or the copy of your data made before it, couldn't be saved.", DISK],
  UpdateUnsafe: [64, 'Updating Tasogare', "The update couldn't be proven to be ours, so it wasn't used.", 'Try again later. If it stays, download Tasogare from its GitHub page.'],
  UpdateStart: [65, 'Updating Tasogare', "The update's setup couldn't be started.", 'An antivirus may have stopped it. Download Tasogare from its GitHub page.'],

  LlamaRun: [70, 'Models on this PC', "llama.cpp couldn't start, or stopped by itself.", 'Start it again in Settings, Models on this PC. With a big model, the PC may be out of memory.'],
  LlamaGet: [71, 'Models on this PC', "llama.cpp couldn't be fetched, or didn't run once it was here.", 'Try again. An antivirus may have stopped it.'],
  LlamaCheck: [72, 'Models on this PC', "GitHub couldn't be asked for a newer llama.cpp.", INTERNET],
  ModelDownload: [73, 'Models on this PC', 'A model stopped downloading before it was complete.', 'Start it again: it goes on where it stopped.'],

  ReadAloud: [80, 'Reading aloud', "Windows' voice couldn't read the text.", 'Choose another voice in Settings, Voice.'],
  Dictation: [81, 'Dictation', "whisper.cpp couldn't turn the recording into text.", 'Try again, or choose a smaller model in Settings, Voice.'],
  DictationGet: [82, 'Dictation', "A part it needs couldn't be fetched.", INTERNET],

  ClaudeCode: [90, 'The Code tab', "Claude Code couldn't start, or stopped before it was done.", 'Send the message again. If it keeps happening, update Claude Code.'],
  OpenCode: [91, 'The Code tab', "OpenCode couldn't start, or stopped before it was done.", 'Send the message again. If it keeps happening, get OpenCode again in Settings.'],
  OpenCodeGet: [92, 'The Code tab', "OpenCode couldn't be fetched, or didn't work once it was here.", 'Try again. An antivirus may have stopped it.'],
  ToolServer: [93, 'Tools', "A tool server couldn't be connected.", 'Check it in Settings, Tools.']
} as const satisfies Record<string, readonly [code: number, place: string, what: string, fix: string]>

/** Each problem's number, by its name: `Problem.Crash`. */
export const Problem = Object.freeze(Object.fromEntries(Object.entries(PROBLEMS).map(([name, [code]]) => [name, code]))) as { readonly [K in keyof typeof PROBLEMS]: number }
