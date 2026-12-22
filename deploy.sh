#!/bin/sh
# Runs the checks, then updates the site on tower. The projects and pictures there are left alone.
set -eu
cd "$(dirname "$0")"
npm run verify
ssh root@tower 'cd /mnt/user/appdata/bun-projects/noodle && for name in PUBLIC_URL GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET ADMIN_EMAIL; do
  grep -q "^$name=." .env || { echo "$name is missing from .env on tower: the site would not start. Nothing was changed." >&2; exit 1; }
done'
tar -cz src public package.json package-lock.json Dockerfile docker-compose.yml chromium-seccomp.json .dockerignore .env.example README.md |
  ssh root@tower 'cd /mnt/user/appdata/bun-projects/noodle && rm -rf src public && tar -xz --no-same-owner && docker compose build && docker compose run --rm -T noodle node src/check.ts && docker compose up -d --wait'
node scripts/smoke.ts https://noodle.orkhyd.com
logs=$(ssh root@tower 'docker logs --since 2m noodle 2>&1')
if echo "$logs" | grep -iE 'error|exception|unhandled'; then
  echo 'The site answers, but its log shows errors (above).' >&2
  exit 1
fi
echo "En ligne : https://noodle.orkhyd.com"
