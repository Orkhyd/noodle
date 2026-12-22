<div align="center">

<img src="public/favicon.svg" alt="" width="72">

# Noodle

**One page where a class puts its projects.**

[See it live](https://noodle.orkhyd.com) · [Contribute](CONTRIBUTING.md) · [How it works](docs/how-it-works.md) · [Host it](docs/hosting.md)

[![verify](https://github.com/Orkhyd/noodle/actions/workflows/verify.yml/badge.svg)](https://github.com/Orkhyd/noodle/actions/workflows/verify.yml)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/noodle-dark.jpg">
  <img src="docs/noodle-light.jpg" alt="The page: the list of projects on the left, the preview of the selected one on the right" width="860">
</picture>

</div>

Websites, games, Claude artifacts, code repositories: projects stay hosted wherever they are. Noodle keeps the link,
a short description, and takes a picture of the site by itself. The site is in French.

## What it does

- **Adding a project takes an address and a title.** Noodle opens the site, takes its picture and suggests the rest.
- **Looking is open to everyone.** Only adding needs a Google sign-in, accepted once by the admin.
- **Anyone can follow a project**, without an account, and gets a notification for each new version.
- **Projects can be shared** between several authors.
- **Your AI can do it for you.** Claude, ChatGPT, Cursor and others can connect, then add a project, update it or
  announce a version. It also makes the pictures that show the project.
- **Classmates see first names only.** Full names and e-mail addresses are for the admin.

## Run it on your computer

You need [Node](https://nodejs.org) 24 or later, and Chrome (or Edge on Windows) for the pictures.

```sh
git clone https://github.com/Orkhyd/noodle.git
cd noodle
npm install
npm run dev
```

Open http://localhost:3000. No Google key is needed: "Continuer avec Google" signs you in as the admin at once, and
only your own computer can open the site.

`npm run verify` runs the linter, the type check and the tests.

## How it is made

Node runs the TypeScript directly: no build step, and no framework in the browser. The server uses
[Hono](https://hono.dev), the data is in SQLite, and [Playwright](https://playwright.dev) takes the pictures.

| | |
| --- | --- |
| `src/app.ts` | The pages, the forms and their rules |
| `src/views.ts` | The HTML |
| `src/db.ts` | The database |
| `src/browser.ts`, `src/guard.ts` | The pictures of the sites, and what that browser may open |
| `src/mcp.ts`, `src/oauth.ts` | The connection of AIs |
| `public/` | Styles and scripts, sent as they are |
| `test/` | The tests, and the rules of the project in `invariants.test.ts` |

## Contribute

Ideas, bug reports and pull requests are welcome, in French or in English. [CONTRIBUTING.md](CONTRIBUTING.md) says how to
start, and what is checked before a change is accepted.

## License

[MIT](LICENSE). `chromium-seccomp.json` is adapted from [Playwright](https://github.com/microsoft/playwright), under the
Apache 2.0 license.
