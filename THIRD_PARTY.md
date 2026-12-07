# Third-party components

Tasogare's own code is under the GPLv3 with additional terms (see `LICENSE` and `ADDITIONAL-TERMS.md`). It also ships:

| Component | Where | License |
| --- | --- | --- |
| Electron, Chromium and FFmpeg | the app's runtime | MIT, BSD, LGPL and others, in `LICENSE.electron.txt` and `LICENSES.chromium.html` where Tasogare is installed |
| JavaScript libraries, SQLite | built into the app | Each one's own, all in `licenses/libraries.txt` (`Licences.txt` where Tasogare is installed) |
| Geist, Geist Mono and Literata | built into the app and the setup | SIL OFL 1.1 |
| WebView2 loader | built into the setup | BSD 3-Clause, in `licenses/libraries.txt` |

llama.cpp and whisper.cpp (both MIT) aren't included. Tasogare fetches them from their own GitHub releases when you ask.
