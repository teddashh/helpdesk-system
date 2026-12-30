#!/bin/sh
# Isolated local sample. Only the demo's own Compose project is ever targeted.
set -eu
cd "$(dirname "$0")/.."
umask 077
dir=.secrets/local-demo
command -v openssl >/dev/null || { echo "OpenSSL is required." >&2; exit 1; }
action=${1:-up}
case "$action" in
  up|down|reset) ;;
  *) echo "Usage: ./scripts/demo.sh [up|down|reset]" >&2; exit 2 ;;
esac

if [ ! -f "$dir/project" ]; then
  if [ "$action" != up ]; then echo "No local demo to remove."; exit 0; fi
  mkdir -p "$dir/entra"
  suffix=$(openssl rand -hex 8)
  printf 'helpdesk-demo-%s\n' "$suffix" > "$dir/project"
fi
project=$(cat "$dir/project")
printf '%s\n' "$project" | grep -Eq '^helpdesk-demo-[a-f0-9]{16}$' || exit 1
image="$project:0.4.0"
# Make per-user CLI plugins visible without loading Docker credentials or contexts.
mkdir -p "$dir/.docker/cli-plugins"
for plugin in docker-compose docker-buildx; do
  user_plugin="$HOME/.docker/cli-plugins/$plugin"
  if [ -x "$user_plugin" ]; then
    ln -sf "$user_plugin" "$dir/.docker/cli-plugins/$plugin"
  fi
done
# No host app settings, .env discovery, Docker context, or Compose overrides.
demo_docker() {
  env -i PATH="$PATH" HOME="$PWD/$dir" docker "$@"
}
compose() {
  demo_docker compose --env-file "$dir/demo.env" -p "$project" \
    -f compose.yaml -f "$dir/override.yaml" "$@"
}
cat > "$dir/override.yaml" <<EOF
services:
  app:
    image: $image
    restart: "no"
  db:
    restart: "no"
  redis:
    restart: "no"
EOF

if [ ! -f "$dir/demo.env" ]; then
  db_password=$(openssl rand -hex 24)
  admin_password=$(openssl rand -hex 20)
  requester_password=$(openssl rand -hex 20)
  agent_password=$(openssl rand -hex 20)
  cat > "$dir/demo.env.tmp" <<EOF
APP_PORT=3411
ENTRA_CERT_DIR=./$dir/entra
POSTGRES_PASSWORD=$db_password
ADMIN_EMAIL=admin@example.test
ADMIN_PASSWORD=$admin_password
REQUESTER_EMAIL=kai@example.test
REQUESTER_PASSWORD=$requester_password
AGENT_EMAIL=jo@example.test
AGENT_PASSWORD=$agent_password
EOF
  mv "$dir/demo.env.tmp" "$dir/demo.env"
fi

case "$action" in
  down) compose down; exit 0 ;;
  reset)
    compose down --volumes
    if demo_docker image inspect "$image" >/dev/null 2>&1; then
      demo_docker image rm "$image"
    fi
    rm -f "$dir/demo.env" "$dir/seeded" "$dir/project" "$dir/override.yaml"
    rm -f "$dir/.docker/cli-plugins/docker-compose" "$dir/.docker/cli-plugins/docker-buildx"
    echo "Demo data removed. Run ./scripts/demo.sh for a fresh demo."
    exit 0 ;;
esac

if ! demo_docker image inspect "$image" >/dev/null 2>&1; then
  if demo_docker buildx version >/dev/null 2>&1; then
    compose build app
  else
    env -i PATH="$PATH" HOME="$PWD/$dir" DOCKER_BUILDKIT=0 docker build -t "$image" .
  fi
fi
compose up --no-build --wait --wait-timeout 180

# Send the generated demo credentials via stdin, never as CLI arguments.
# Use the app's own loopback so a different local listener cannot receive them.
if [ ! -f "$dir/seeded" ]; then
  seed=$(cat <<'JS'
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import assert from "node:assert/strict";
const demo = parseEnv(readFileSync(0, "utf8"));
const base = "http://127.0.0.1:3410/api/";
async function login(role) {
  const email = demo[role + "_EMAIL"];
  const password = demo[role + "_PASSWORD"];
  const res = await fetch(base + "login", {
    method: "POST",
    headers: {"content-type":"application/json"},
    body: JSON.stringify({email, password}),
  });
  if (!res.ok) throw Error("Demo login failed: " + res.status);
  const cookie = res.headers.get("set-cookie").split(";")[0];
  return async (path, body, method = body ? "POST" : "GET") => {
    const response = await fetch(base + path, {
      method,
      headers: {cookie, ...(body ? {"content-type":"application/json"} : {})},
      body: JSON.stringify(body),
    });
    if (!response.ok) throw Error(method + " " + path + " failed: " + response.status);
    return response.json();
  };
}
const admin = await login("ADMIN");
const requester = await admin("users", {
  name:"Kai Lin", role:"requester", email:demo.REQUESTER_EMAIL, password:demo.REQUESTER_PASSWORD,
});
const agent = await admin("users", {
  name:"Jo Wu", role:"agent", email:demo.AGENT_EMAIL, password:demo.AGENT_PASSWORD,
});
const guide = await admin("articles", {
  title:"VPN setup · VPN 設定",
  body:"Open the VPN client and select the Staff profile. / 開啟 VPN 用戶端並選擇 Staff 設定檔。",
  internal:false,
});
const device = await admin("assets", {tag:"IT-2406", name:"Demo laptop · 示範筆電"});
await admin("assets/" + device.id + "/checkout", {version:1, user_id:requester.id});
const ask = await login("REQUESTER");
const thread = crypto.randomUUID();
for (const question of ["VPN setup", "VPN 設定"]) {
  const answer = await ask("assistant", {thread, question});
  assert.equal(answer.sources[0]?.id, guide.id);
}
const problem = await ask("assistant", {thread, question:"VPN error E90984"});
assert.equal(problem.handoff, true);
assert.equal(problem.sources.length, 0);
const ticket = await ask("tickets", {
  subject:"VPN error E90984 · VPN 連線失敗",
  body:"I chose Staff and still see E90984. Can someone help? / 選擇 Staff 後仍出現 E90984，請協助排查。",
  asset_id:device.id,
  assistantThread:thread,
});
const staff = await login("AGENT");
const path = "tickets/" + ticket.id;
const opened = await staff(path);
assert.equal(opened.asset_tag, "IT-2406");
assert(opened.history.some(h => h.action === "Assistant handoff" && h.data.sources[0]?.id === guide.id));
await staff(path, {version:opened.version, assignee_id:agent.id}, "PATCH");
assert.equal((await ask(path)).assignee_id, agent.id);
for (const session of [admin, ask, staff]) await session("logout", {});
console.log("Verified VPN sources, unmatched question, handoff and assigned equipment on ticket #" + ticket.id);
JS
)
  if ! compose exec -T app node --input-type=module -e "$seed" < "$dir/demo.env"; then
    echo "Seeding failed. To discard only this demo and retry, run ./scripts/demo.sh reset && ./scripts/demo.sh" >&2
    exit 1
  fi
  touch "$dir/seeded"
fi

echo "Helpdesk Helper demo · http://127.0.0.1:3411"
echo "Demo logins: see $dir/demo.env (keep this file private)"
echo "Stop: ./scripts/demo.sh down    Erase demo data: ./scripts/demo.sh reset"
