# Noodle

- `npm run verify`: lint, types and tests, in parallel. `npm run verify:fast` leaves out the types.
- The rules of the project are tests: `test/invariants.test.ts`. A mistake made twice becomes one more test there, not a sentence here.
- Node runs the TypeScript directly: no build step, no framework in the browser.
- The site is in French, the code in English.
- `sh deploy.sh` puts the site online. Only when asked.
