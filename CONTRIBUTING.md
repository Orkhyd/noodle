# Contributing to Noodle

Thank you for helping! You can write in French or in English.

- **A bug or an idea:** [open an issue](https://github.com/Orkhyd/noodle/issues/new).
- **A security problem:** [tell Orkhyd privately](https://github.com/Orkhyd/noodle/security/advisories/new), not in an issue.
- **A small fix:** send a pull request directly.
- **Something bigger:** open an issue first, so that nobody works for nothing. [PRODUCT.md](PRODUCT.md) says who Noodle is
  for and what it must keep.

## Send a change

1. Fork the repository, then create a branch from `main`.
2. Start the site as the [README](README.md#run-it-on-your-computer) explains.
3. Make your change. One pull request, one subject.
4. For a bug, add the test that fails without your fix.
5. Run `npm run verify`. It must pass.
6. Open the pull request, and say what changes for the people who use the site.

If people can see your change, look at it on a phone (320 px wide) and in both the light and dark themes. Add a screenshot
to the pull request.

## What happens next

Orkhyd reads every pull request, and nothing enters `main` without their approval. GitHub also runs `npm run verify`,
and it must pass. For your first pull request, those checks wait until Orkhyd starts them. If you push again after an
approval, the change is read again.

An accepted change is not online at once: Orkhyd updates the site. It is published under the [MIT license](LICENSE) of the
project.

## House rules

Most of them are tests, in `test/invariants.test.ts`: when one fails, its message says what to do.

- **The site speaks French**, says « tu », and uses short everyday sentences. The code is in English.
- **No comments in the code.** Clear names, and a test when a rule matters.
- **No framework and no build step.** Talk about it in an issue before adding a package.
- **Nothing inline and nothing from other sites** in the pages: styles, scripts and fonts are in `public/`.
- **Addresses typed by people are only opened through `src/guard.ts`.** It keeps the preview browser out of the network that
  hosts the site.
- **No personal data** in issues, tests or screenshots: invent names and addresses.
