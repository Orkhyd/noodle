# Noodle

One page where a class puts its projects: websites, games, Claude artifacts, code repositories. Projects stay
hosted wherever they are; Noodle keeps the link, a short description and a picture of the site.

- **Browsing is open** to anyone who has the address. The page asks search engines not to index it.
- **Adding needs an accepted account.** People sign in with Google. The first time, they wait until the admin
  accepts them on the "Personnes" page, and the admin can remove their access there at any time. Both sides can
  ask for a notification: the admin for new requests, the person waiting for the answer. The site shows first
  names only, with up to three letters of the family name when two people share one (`src/names.ts`); full names
  and addresses are for the admin.
- **A project can have several authors.** Whoever added it invites accepted people from the form. They show up on it, and
  can edit it and announce versions, once they accept. Only the first author and the admin choose the team and remove
  the project.
- **People choose the name shown**, from their name at the top of the page. The admin can also change it on "Personnes".
- **The code can come with the demo.** A project has a field for its repository, shown as "Voir le code". The
  form warns when the repository cannot be opened by everyone.
- **Tags say what a project is** (jeu, CV, appli mobile…), and filter the page. Some are suggested, others can be made
  up; "Jeux" and "jeu" are the same one (`src/tags.ts`). The address gives some by itself: itch.io is a "jeu".
- **An AI can do it.** Each person can connect their own (Claude, Claude Code, ChatGPT, Cursor…) from the "Mon IA"
  page, then ask it to add a project, update it or announce a version. See below.
- **What is new** is marked for each visitor, compared with their previous visit.
- **Big versions are announced** by the author of a project. Anyone can follow a project, without signing
  in: their browser then gets a notification for each version, even when the site is closed.

## Run it

Needs Node 24 or later, and Edge (Windows) or Chrome for the previews.

```
npm install
npm run dev
```

Then open http://localhost:3000. Without Google keys, "Continuer avec Google" signs you in as the admin at once,
and only your own computer can open the site.

`npm run verify` runs the linter, the type check and the tests. GitHub runs it too, on every push.

## Settings

Copy `.env.example` to `.env`.

| Variable | |
| --- | --- |
| `PUBLIC_URL` | Address of the site. People come back to it from Google, AIs connect to it, and it is sent along with notifications. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Keys made in the Google console, see below. |
| `ADMIN_EMAIL` | Google address of the person who accepts people, and can edit and remove every project. |
| `SITE_NAME`, `CLASS_NAME` | Shown in the header. |

The first four are required in production: the site does not start without them.

The Google keys come from https://console.cloud.google.com/auth/clients: a client of type "Web application", whose
authorized redirect address is `PUBLIC_URL` followed by `/connexion/retour`. The audience must be "External" and
the app published, or only listed testers can sign in.

## Online

https://noodle.orkhyd.com runs on tower, in the `noodle` container, behind Pangolin (resource "Noodle", target
`localhost:4610`, without Pangolin's login so that the class can open it).

- **Update:** `sh deploy.sh` runs the checks, sends the code, rebuilds, then checks the live site. The old
  version stays if the build fails.
- **Code and settings:** `/mnt/user/appdata/bun-projects/noodle`. The keys are in its `.env`; after a change,
  run `docker compose up -d` there.
- **Data:** `/mnt/user/appdata/noodle`, the database and the pictures. That is everything to back up.

## How notifications work

They are standard web push notifications: the server hands each message, encrypted, to the push service of
the follower's browser (Google, Mozilla, Microsoft or Apple), which delivers it. The server only sends to
these four (`src/push.ts`). The keys are made on the first start and kept in the database: without them,
everybody has to follow again.

- Following belongs to one browser. Follow on the phone too to be notified there.
- They need HTTPS, except on localhost.
- On iPhone and iPad, the site must first be added to the home screen and opened from there.
- A message that could not be delivered is tried again twice. If the server stops meanwhile, it is sent at the next start.

## How AIs connect

The site is also a remote MCP server, at `PUBLIC_URL` followed by `/mcp`. The "Mon IA" page explains how to add it.

- **No key to copy.** The AI registers itself, then opens the site, where the person signs in with Google as usual and
  accepts (`src/oauth.ts`). Only accepted people can, and removing their access also stops their AI at once.
- **Its own projects only.** An AI sees and changes the projects of the person who connected it, even the admin's:
  texts written by others could otherwise talk it into changing their projects. A shared project only reaches it once the
  person has accepted the invitation.
- **Tags without asking.** The tools ask the AI to tag each new project, from a fixed list. It never reads the tags of
  others, for the reason above.
- **Same rules as the forms.** Both go through `checkProject` and `checkVersion` in `src/app.ts`. The tools are in
  `src/mcp.ts`.
- Access lasts an hour and renews itself. A connection that is not used for 90 days ends.

To try it from your computer: `npm run dev`, then
`claude mcp add --transport http noodle http://localhost:3000/mcp`.

## How previews work

When a link is added, the server opens it in Chromium and takes a picture. That browser runs inside the
network that hosts the app and opens addresses typed by other people, so all its traffic goes through
`src/guard.ts`, which only connects to public IPv4 addresses, except the one of the house itself: its router would
answer from inside. While that address is unknown, or could not be asked again for half an hour, nothing is opened online. Keep it that way when changing `src/browser.ts`.

Chromium also runs in its own sandbox. In Docker, that needs `chromium-seccomp.json`: the profile of Playwright, plus `chroot`.

Two sites are opened at a time, and whoever has none open goes first (`src/queue.ts`). One person can ask for 40 visits in ten minutes, and announce 5 versions of a project a day. New browsers that follow projects are
limited to 100 an hour for each network (`src/limits.ts`). These counts start again with the server. Nobody has more than 100 projects.

For a game on itch.io (`*.itch.io`), it also copies the screenshots of the page, up to 8, animated ones included,
and the picture of the trailer. The trailer itself stays on YouTube or Vimeo, and only loads when someone plays it.
"Refaire l'aperçu" fetches them again.

Some sites turn automated browsers away. claude.ai does, so artifacts show their title on a coloured
card instead of a picture.

People can also send their own picture, for a browser extension or a mobile app for example. Chromium redraws it as a
JPEG of at most 1280 by 1600, which also drops what a photo may hide, such as where it was taken. It is shown instead of
the automatic preview, which is still taken: it comes back when the person takes their picture away.
