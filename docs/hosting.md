# Hosting Noodle

Noodle runs in Docker. `docker-compose.yml` is the one of the live site: to host your own, change the port, the folder
of the data (`/mnt/user/appdata/noodle`) and the `user` who owns it. Then:

```sh
cp .env.example .env
docker compose up -d --build
```

Put it behind a proxy that provides HTTPS and sets `X-Forwarded-Proto` and `X-Forwarded-For`: notifications and sign-in need it.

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

## The live site

https://noodle.orkhyd.com runs on tower, in the `noodle` container, behind Pangolin (resource "Noodle", target
`localhost:4610`, without Pangolin's login so that the class can open it).

- **Update:** `sh deploy.sh` runs the checks, sends the code, rebuilds, then checks the live site. The old
  version stays if the build fails, or if the new one cannot open a page.
- **Code and settings:** `/mnt/user/appdata/bun-projects/noodle`. The keys are in its `.env`; after a change,
  run `docker compose up -d` there.
- **Data:** `/mnt/user/appdata/noodle`, the database and the pictures. That is everything to back up.
