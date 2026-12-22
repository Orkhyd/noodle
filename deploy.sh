#!/bin/sh
# Runs the checks, then updates the site on tower. The projects and pictures there are left alone.
set -eu
cd "$(dirname "$0")"
npm run verify
tar -cz src public package.json package-lock.json Dockerfile docker-compose.yml .dockerignore .env.example README.md |
  ssh root@tower 'cd /mnt/user/appdata/bun-projects/noodle && rm -rf src public && tar -xz --no-same-owner && docker compose up -d --build --wait'
curl --fail --silent --show-error --output /dev/null https://noodle.orkhyd.com/sante
echo "En ligne : https://noodle.orkhyd.com"
