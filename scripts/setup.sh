#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
umask 077
mkdir -p .secrets/entra
if [ ! -e .env ]; then
  tmp=$(mktemp .env.XXXXXX)
  trap 'rm -f "$tmp"' EXIT
  sed -e "s/^POSTGRES_PASSWORD=$/POSTGRES_PASSWORD=$(openssl rand -hex 24)/" \
      -e "s/^ADMIN_PASSWORD=$/ADMIN_PASSWORD=$(openssl rand -hex 20)/" .env.example > "$tmp"
  ln "$tmp" .env
  echo 'Generated local credentials in .env. Change the administrator password after login.'
fi
if docker buildx version >/dev/null 2>&1; then
  docker compose build
else
  DOCKER_BUILDKIT=0 docker build -t relaydesk-core:0.4.0-dev.0 .
fi
docker compose up --no-build --wait --wait-timeout 180
docker compose port app 3410
