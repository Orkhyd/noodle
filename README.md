# Noodle

One page where a class puts its projects: websites, Claude artifacts, code repositories. Projects stay
hosted wherever they are; Noodle keeps the link, a short description and a picture of the site.

- **Browsing is open** to anyone who has the address. The page asks search engines not to index it.
- **Adding needs the class code.** People sign in with their first name and that code. The name is what
  links them to their projects, so typing the same name on another device finds them again. It also means
  anyone with the code can act under someone else's name: it is meant for a class, not for strangers.
- **What is new** is marked for each visitor, compared with their previous visit.
- **Big versions are announced** by the author of a project. Anyone can follow a project, without signing
  in: their browser then gets a notification for each version, even when the site is closed.

## Run it

Needs Node 24 or later, and Edge (Windows) or Chrome for the previews.

```
npm install
npm run dev
```

Then open http://localhost:3000. Without a `.env` file the class code is `classe`.

`npm run verify` runs the linter, the type check and the tests. GitHub runs it too, on every push.

## Settings

Copy `.env.example` to `.env`.

| Variable | |
| --- | --- |
| `CLASS_CODE` | Code classmates type to add a project. Required in production. |
| `ADMIN_CODE` | Joining with this one instead gives the right to edit and remove every project. |
| `SITE_NAME`, `CLASS_NAME` | Shown in the header. |
| `PUBLIC_URL` | Address of the site, sent along with notifications. iPhones get none without it. |
| `TRUST_PROXY` | `1` behind a reverse proxy (already set in `docker-compose.yml`). |

Changing either code signs everybody out.

## Online

https://noodle.orkhyd.com runs on tower, in the `noodle` container, behind Pangolin (resource "Noodle", target
`localhost:4610`, without Pangolin's login so that the class can open it).

- **Update:** `sh deploy.sh` runs the checks, sends the code, rebuilds, then checks the live site. The old
  version stays if the build fails.
- **Code and settings:** `/mnt/user/appdata/bun-projects/noodle`. The codes are in its `.env`; after a change,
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
- A message that could not be delivered is tried again twice, and once more after a restart.

## How previews work

When a link is added, the server opens it in Chromium and takes a picture. That browser runs inside the
network that hosts the app and opens addresses typed by other people, so all its traffic goes through
`src/guard.ts`, which only connects to public IPv4 addresses. Keep it that way when changing `src/browser.ts`.

Some sites turn automated browsers away. claude.ai does, so artifacts show their title on a coloured
card instead of a picture.
