# How Noodle works

## People and projects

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
- **Details go under the project**: its features, how it works, what comes next. Lines that start with a dash make a list.
- **Tags say what a project is** (jeu, CV, appli mobile…), and filter the page. Some are suggested, others can be made
  up; "Jeux" and "jeu" are the same one (`src/tags.ts`). The address gives some by itself: itch.io is a "jeu".
- **An AI can do it.** Each person can connect their own (Claude, Claude Code, ChatGPT, Cursor…) from the "Mon IA"
  page, then ask it to add a project, update it or announce a version. See [below](#how-ais-connect).
- **What is new** is marked for each visitor, compared with their previous visit.
- **Big versions are announced** by the author of a project. Anyone can follow a project, without signing
  in: their browser then gets a notification for each version, even when the site is closed.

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
- **It makes the pictures too.** The instructions in `src/mcp.ts` tell the AI which screens to choose, and to look at each
  picture. One that can run commands takes them itself, then sends them to an address that works for 30 minutes and for one
  project (`get_upload_address`). The others name a page, and Noodle photographs it and shows them the result
  (`photograph_page`). `arrange_pictures` sorts them and takes some away.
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

People can also send up to 6 pictures of their own, to show several screens, a browser extension or a mobile app. Chromium
redraws each one as a JPEG of at most 1280 by 1600, which also drops what a photo may hide, such as where it was taken. The
first one is the cover, and several make a carousel. They are shown instead of the automatic preview, which is still taken:
it comes back when the person takes their pictures away.
