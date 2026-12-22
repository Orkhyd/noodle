#!/bin/sh
# Runs the checks, then updates the site on tower. The projects and pictures there are left alone.
set -eu
cd "$(dirname "$0")"
npm run verify
tar -cz src public package.json package-lock.json Dockerfile docker-compose.yml .dockerignore .env.example README.md |
  ssh root@tower 'cd /mnt/user/appdata/bun-projects/noodle && rm -rf src public && tar -xz --no-same-owner && docker compose up -d --build --wait'
node scripts/smoke.ts https://noodle.orkhyd.com
logs=$(ssh root@tower 'docker logs --since 2m noodle 2>&1')
if echo "$logs" | grep -iE 'error|exception|unhandled'; then
  echo 'The site answers, but its log shows errors (above).' >&2
  exit 1
fi
echo "En ligne : https://noodle.orkhyd.com"
