# A-Worlds

- Write vanilla JavaScript only. Keep the browser libraries usable as plain scripts. No TypeScript, transpilation or required build step.
- Do not add unit tests, unit-test fixtures, mocks or unit-test frameworks. Verify user journeys in the browser or a real room. Integration checks must exercise actual components or services.
- No code comments, including commented-out code, JSDoc, inline lint directives, HTML comments or explanatory comments in configuration. Use clear names and put rationale in Markdown. Keep interpreter directives such as shebangs.
- Run `npm ci --ignore-scripts` and `npm run lint` at the repository root. Fix violations rather than disabling rules. See `docs/phase-1.md` and `docs/rooms.md` for browser checks.
- Hub and Greenhouse are independent Git submodules. Edit shared code in `libraries/` first, then sync the deployed copies. Never commit personal avatar files or secrets.
