import { LOCAL } from './edition'
import { key } from '@shared/words'

// What can go wrong in Tasogare: a number that never changes, where it was, what happened, what to
// try. These words are all the problem log ever says (see problems.ts). A number is never given to
// something else, also when its problem is gone. Only text written right here belongs in this list.

export const APP: string = LOCAL ? key('Tasogare Local') : 'Tasogare'

const HELP = key('If it keeps happening, copy the report below and send it to whoever helps you with Tasogare.')
const INTERNET = key('Check the internet connection, or try again later.')
const DISK = key("Check that the disk isn't full.")

export const PROBLEMS = {
  Crash: [1, key('Inside Tasogare'), key("Something failed that shouldn't have."), HELP],
  ClosedUnexpectedly: [2, key('The last time Tasogare was open'), key('It ended without closing. It crashed, or it was ended from outside, in Task Manager for example.'), key('If it keeps happening, look for other entries around the same time.')],
  Page: [3, key("Tasogare's window"), key('Part of the window stopped working.'), key('Close Tasogare and open it again.')],
  Screen: [4, key("Tasogare's window"), key('The whole window stopped working.'), key('Press Reload on the page that appears. If it keeps happening, close Tasogare and open it again.')],
  WindowEnded: [5, key("Tasogare's window"), key('The part of Tasogare that draws the window ended.'), key('Close Tasogare and open it again.')],
  HelperEnded: [6, key('Inside Tasogare'), key('A part that draws or plays things for Tasogare ended. It starts again by itself.'), key("If the window looks wrong, close Tasogare and open it again. Updating the graphics card's driver can help.")],

  StartFailed: [10, key('Starting Tasogare'), key("It couldn't start."), key('Restart the PC. If it happens again, put back a backup from Settings, Data once it starts.')],
  DataSave: [11, key("Tasogare's own data"), key("Something couldn't be saved or read."), DISK],
  KeyRead: [12, key('Saved keys'), key("Windows couldn't unlock a saved key."), key('Enter the key again in Settings. Keys only work on the PC and the Windows account they were saved on.')],
  LogWrite: [13, key('Request logs'), key("An entry couldn't be added."), DISK],
  DataDamaged: [14, key("Tasogare's own data"), key("The file with your chats and settings is damaged and can't be read."), key('Choose a backup when Tasogare asks. The damaged file is kept beside it. If it happens again, check the disk.')],
  PlaceDamaged: [15, key('Where your data is'), key("The note that says where your data was moved to can't be read."), key('Choose the folder when Tasogare asks. Nothing in it was changed.')],

  BackupMake: [20, key('Making a backup'), key("The backup couldn't be made."), key("Check that the backups folder is there and its disk isn't full.")],
  BackupRestore: [21, key('Putting back a backup'), key("The backup couldn't be put back, so your data stayed as it was."), key("Check that the backup's drive is connected, or choose another backup.")],
  DataMove: [22, key('Moving your data'), key("Your data couldn't be moved, so it stayed where it was."), key('Check that the new folder is there and has room.')],

  DocumentSave: [30, key('Saving a document'), key("A document couldn't be written to its file."), key("Check that its folder is there and the disk isn't full. Until then Tasogare keeps the words, and closing puts a copy in its own folder.")],
  DocumentLibrary: [31, key('The document library'), key("It couldn't be brought up to date."), key('Check in Settings, Documents that the model it uses can be reached.')],
  Insights: [32, key('Writer insights'), key("The writing folder couldn't be read."), key('Check in Settings, Documents that the folder is there.')],

  ModelAnswer: [40, key('Asking a model'), key('The service answered with an error.'), key('401 or 403: check the key in Settings. 429: wait a little. 500 and higher: the service has trouble, so try again later.')],
  ModelReach: [41, key('Asking a model'), key("The service couldn't be reached, or the connection was lost."), key('Check the internet connection. For a model on this PC, check that its program is running.')],
  ModelOther: [42, key('Asking a model'), key('It stopped before it was done.'), key('Send it again. If it keeps happening, check the key in Settings, or try another model.')],
  Picture: [43, key('Making a picture'), key("The service didn't give a picture."), key('Check the picture model in Settings, Tools.')],

  UpdateCheck: [60, key('Looking for updates'), "GitHub couldn't be reached, or didn't answer properly.", INTERNET],
  UpdateDownload: [61, key('Updating Tasogare'), key('The download stopped before it was complete.'), key('Check the internet connection and try again.')],
  UpdateDamaged: [62, key('Updating Tasogare'), key("The download arrived damaged, so it wasn't used."), key('Try again.')],
  UpdateSave: [63, key('Updating Tasogare'), key("The update, or the copy of your data made before it, couldn't be saved."), DISK],
  UpdateUnsafe: [64, key('Updating Tasogare'), key("The update couldn't be proven to be ours, so it wasn't used."), key('Try again later. If it stays, download Tasogare from its GitHub page.')],
  UpdateStart: [65, key('Updating Tasogare'), key("The update's setup couldn't be started."), key('An antivirus may have stopped it. Download Tasogare from its GitHub page.')],

  LlamaRun: [70, key('Models on this PC'), key("llama.cpp couldn't start, or stopped by itself."), key('Start it again in Settings, Models on this PC. With a big model, the PC may be out of memory.')],
  LlamaGet: [71, key('Models on this PC'), key("llama.cpp couldn't be fetched, or didn't run once it was here."), key('Try again. An antivirus may have stopped it.')],
  LlamaCheck: [72, key('Models on this PC'), key("GitHub couldn't be asked for a newer llama.cpp."), INTERNET],
  ModelDownload: [73, key('Models on this PC'), key('A model stopped downloading before it was complete.'), key('Start it again: it goes on where it stopped.')],

  ReadAloud: [80, key('Reading aloud'), key("Windows' voice couldn't read the text."), key('Choose another voice in Settings, Voice.')],
  Dictation: [81, key('Dictation'), key("whisper.cpp couldn't turn the recording into text."), key('Try again, or choose a smaller model in Settings, Voice.')],
  DictationGet: [82, key('Dictation'), key("A part it needs couldn't be fetched."), INTERNET],

  ClaudeCode: [90, key('The Code tab'), key("Claude Code couldn't start, or stopped before it was done."), key('Send the message again. If it keeps happening, update Claude Code.')],
  OpenCode: [91, key('The Code tab'), key("OpenCode couldn't start, or stopped before it was done."), key('Send the message again. If it keeps happening, get OpenCode again in Settings.')],
  OpenCodeGet: [92, key('The Code tab'), key("OpenCode couldn't be fetched, or didn't work once it was here."), key('Try again. An antivirus may have stopped it.')],
  ToolServer: [93, key('Tools'), key("A tool server couldn't be connected."), key('Check it in Settings, Tools.')]
} as const satisfies Record<string, readonly [code: number, place: string, what: string, fix: string]>

/** Each problem's number, by its name: `Problem.Crash`. */
export const Problem = Object.freeze(Object.fromEntries(Object.entries(PROBLEMS).map(([name, [code]]) => [name, code]))) as { readonly [K in keyof typeof PROBLEMS]: number }
