# Sheet2Quiz: rules for Claude Code

Free, private, offline quiz app built from the user's own spreadsheets. Plain JavaScript in `web/`, no build step.
Read `CONTRIBUTING.md` for the code standard. If `planning/` exists, the current work is in `planning/PLAN.md`.

## How to work
- Do ONE phase of `planning/PLAN.md` per session, and only its ticked-in (not struck out) items. Then stop.
- Before editing, read only the files that phase names. State your plan in a few lines and wait for a yes.
- For every bug: write a failing unit test first when the logic is in `engine.js` or another pure file.
- Run `npm test` before saying a phase is done. Report what you ran and what you could not run.
- Do NOT run git commit, push, reset, checkout, stash or clean. The user commits from outside the sandbox.
- This sandbox has no internet except Anthropic. Do not try npm install, downloads or browser tests here.
  Update `tests/e2e.mjs` for screen changes; GitHub runs it. Say clearly that it has not been run yet.
- If something in the plan turns out wrong, stop and say so in plain words. Do not quietly do something else.

## Rules that never change
- Spreadsheet or backup content is untrusted. Build elements with `h()`. Never use `innerHTML`.
- No network calls, trackers, web fonts, CDNs or new dependencies.
- Keep existing users' data: never rename the `flashcards` database; old sessions and backups must still load.
- Colours come from CSS variables. Right and wrong always have words or icons, not only colour.
- Touch targets 44px or more, visible focus, works at 320px wide.
- Every file has a header comment and every function a short doc comment.
- When a file in `web/` is added, renamed or changed: update `FILES` and bump `VERSION` in `web/sw.js`.

## Decisions already made by the owner. Do not reopen.
- Exit leaves a quiz at once: no question asked, nothing saved.
- Several filters mean "match all". Within one filter, any ticked value counts.
- Multiple choice only: no typed answers, no flip-and-grade.
- The user picks which columns show after an answer. Same columns after right and wrong answers.
- Four themes: Auto, Light, Dim, Dark. No accounts, no server, no sync.
- The app must cope with very varied spreadsheets. Never require special column names.
