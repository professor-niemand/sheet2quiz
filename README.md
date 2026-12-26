<img src="web/icons/logo.svg" alt="" width="96" height="96">

# Sheet2Quiz

**[Try it in your browser](https://professor-niemand.github.io/sheet2quiz/)**. It works offline once opened and can be installed to your home screen.

Open-source quizzes and flashcards built from your own spreadsheets. Works offline in the browser (PWA) and as an Android app (Capacitor). No accounts, no tracking, no server: your libraries and stats stay on your device.

## Features

- Import `.csv`, `.tsv` or `.xlsx` (first row = column names, any number of columns).
- Per quiz, choose which column is the **question** and which is the **answer**.
- Optional **filters on one or several columns**: pick a column, tick the values to include, and add more filters for other columns. A card is used only if it matches every filter (for example Continent is Europe or Asia, and Language is Spanish). Blank cells can be ticked too, as "No <column>". The setup screen shows how many cards match.
- Choose how many questions you want up front.
- Multiple choice: wrong options are the card's own wrong answers if the sheet has them (see [Library format](#library-format)), otherwise other answers from the same column. An option is never one that is also right for the same question elsewhere in the sheet. Identical cards are asked once per quiz.
- After each answer you see the card with the columns you chose (all by default), after right and wrong answers alike. Empty cells are left off the card. You pick the columns on the setup screen before each quiz; the choice is remembered per library and can be changed any time before you start. The question and answer columns are always shown. Right and wrong are marked with text as well as colour.
- An **Exit** button in the top bar is always visible during a quiz. It leaves at once, with no question asked, and saves nothing. The Back button of your browser does the same; elsewhere it returns to the previous screen.
- The library list shows for each library how many cards are **Known** (right last time), **To review** (wrong last time) or **Not asked yet**. The library used last comes first, and from 6 libraries there is a search box.
- End-of-quiz score, a "Retry missed" round, and **history per library by date** with a trend line, on the Progress tab.
- **Themes:** Auto (follows your system), Light, Dim (a softer dark for reading in a dim room) and Dark. Choose one in Settings; it is remembered.
- No external fonts, scripts or network calls: the system font is used and everything is bundled.

## Finding your way

The bar at the bottom has four places. On a screen 900px or wider it is a menu at the side, libraries are shown in two columns, and a drop area under them takes the place of the Import button. The bar is hidden during a quiz, an import and on the setup screen.

| Place | What is there |
|---|---|
| **Libraries** | Your libraries, and **Import** to add one or several CSV or XLSX spreadsheets (or drop them on the screen), with a check before saving. A file with the same name can update its library and keep the history. Tap a library to set up a quiz; its menu (three dots) renames it, opens past quizzes or deletes it. Without any library, **Try a sample** adds an example. |
| **Progress** | Average, best score, trend and past quizzes of one library. |
| **Settings** | **Back up** saves all libraries **and your history** to one `.json` file. **Restore** says what is in such a file, then loads it (other libraries are kept, the same ones are replaced). Also: storage protection, theme, version. |
| **Help** | Quick start, how to install and use the app offline on a phone or computer, moving your data to another device, and how to lay out a spreadsheet. |

Cards can always be rebuilt from your original spreadsheets, but your quiz history exists only in the app, so back up now and then. Settings shows the date of the last backup, and "Due" when it is 14 days old and you have finished quizzes since. It also tells you whether your browser has promised not to clear the app's data automatically, and lets you ask it to.

## Library format

A library is just a spreadsheet. See `samples/world-capitals.csv`.

```csv
Country,Capital,Continent,Language,Fun fact
France,Paris,Europe,French,The Eiffel Tower was built for the 1889 World's Fair
```

Notes: For an XLSX file you choose the sheet; in a batch, a file that needs no check uses its first sheet. Rows missing the chosen question or answer are skipped. Legacy `.xls` is not supported (save as `.xlsx` or `.csv`). Cards without a possible wrong option, their own or another answer in the column, are skipped.

Optional: columns headed `wrong 1`, `wrong 2`, `wrong 3` give a card its own wrong answers, used instead of random ones and shown nowhere else in a quiz. They are used only with the answer column the app picks by itself, so name it `Answer`, or make the question and the answer your first two columns.

```csv
question,answer,wrong 1,wrong 2,wrong 3,explanation
Increase £80 by 15%,£92,£12,£95,£68,15% of £80 is £12. £80 + £12 = £92.
```

## Size limits

There is no hard-coded cap on rows or columns. What is known:

- The quiz engine was stress-tested on a development machine with up to 200,000 rows x 20 columns (about 70 MB of CSV) and 5,000 rows x 200 columns: importing, picking questions and building answer options each take well under a second to a few seconds.
- Not tested: how a given phone, the browser tab or the XLSX reader copes with files that large. XLSX files are unpacked in memory and are the slowest to import; for big libraries use CSV.
- A filter lists the distinct values of its column, so it only works on columns with 60 or fewer distinct values.
- Storage is the browser's IndexedDB (the Android WebView's on Android). Quotas depend on the device and free disk space.
- Practical advice: libraries of a few thousand rows are comfortable anywhere. Split very large libraries by topic.

## Sharing libraries

Share the original CSV/XLSX file, or keep a public GitHub repo of library files and link to the raw file. Recipients import it. Nothing is uploaded anywhere by the app.

## Run the web app

```bash
python3 -m http.server 8080 -d web      # no install needed; open http://localhost:8080
# or, with Node installed:
npm install && npm start
```

Any static host works (GitHub Pages, Netlify, your own server): publish the `web/` folder. Service workers need HTTPS or `localhost`.

This repository publishes the `web/` folder to GitHub Pages automatically on every push to `main` (see `.github/workflows/pages.yml`). Changing any cached file also means bumping `VERSION` in `web/sw.js`.

## Build the Android app

Requires Node 22+, and Android Studio (or the Android SDK + JDK 21).

```bash
npm install
npx cap sync android     # copies ./web and the plugins into ./android
npx cap open android     # open in Android Studio, then Run
# or from the command line:
npm run android:debug    # produces android/app/build/outputs/apk/debug/app-debug.apk
```

Back up on Android uses the share sheet (Capacitor Filesystem + Share plugins). A release build needs your own signing key; keep it out of the repo. The app id is `org.sheet2quiz.app`; change it in `capacitor.config.json` before publishing anywhere if you want your own.

## Tests

```bash
npm test            # unit tests (Node, no browser)
npm run test:e2e    # browser test: the whole journey, offline use, phone and computer widths (needs Playwright + a browser)
```

## Project layout

```
web/index.html       page shell: Exit bar, bottom bar or side menu, script loading
web/css/style.css    all styles; themes are CSS variables at the top
web/js/app.js        entry point, fills the menu and starts the first screen
web/js/engine.js     pure quiz logic: selection, answer options, scoring (unit-tested)
web/js/stats.js      averages and card states from past quizzes (unit-tested)
web/js/parse.js      CSV/XLSX import
web/js/db.js         IndexedDB storage, backup/restore, storage protection
web/js/backup.js     checks a backup file before anything is saved (unit-tested)
web/js/library.js    tiles, order, search and dates of the library list (unit-tested)
web/js/version.js    version number and address of the code
web/js/parts.js      logo, state bar and missed card, shared by screens
web/js/resume.js     keeps an unfinished quiz (unit-tested)
web/js/update.js     offline cache and "New version ready"
web/js/ui.js         DOM helpers, toast, file download
web/js/icons.js      inline SVG icons
web/js/router.js     opens screens by name, handles Back (unit-tested)
web/js/theme.js      theme choice, applied before first paint
web/js/views/        one file per screen: home, import, setup, quiz, results, progress, session, settings, help
web/icons/           the logo as SVG and PNG (app icon, maskable, Apple)
web/samples/         the sample behind "Try a sample", a copy of samples/world-capitals.csv
web/sw.js            offline cache (update FILES and VERSION when you change files)
web/vendor/          Papa Parse and read-excel-file (both MIT), committed so it works offline
android/             Capacitor Android project
tests/               unit tests and browser test
```

Contributors: please read [CONTRIBUTING.md](CONTRIBUTING.md). Every file starts with a header comment explaining its role, and the same standard is expected for new code. The IndexedDB database keeps its original internal name (`flashcards`) so libraries saved by earlier builds still load.

## Privacy

All data is stored in the browser's IndexedDB (or the Android WebView's). The only network use is loading the app itself. Imported cell contents are rendered as text, never as HTML.

## Licence

MIT. Third-party licences are in `web/vendor/`.
