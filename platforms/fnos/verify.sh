#!/usr/bin/env bash
# Check the deployed build without registering players or changing game data.
set -euo pipefail
root=$(cd "$(dirname "$0")" && pwd)
host=${1:?用法：platforms/fnos/verify.sh NAS地址 [签名包路径]}
[[ "$host" =~ ^[a-zA-Z0-9][a-zA-Z0-9.-]*$ ]] || { echo '只填写 IPv4 或主机名' >&2; exit 2; }
name=$(sed -n 's/^appname=//p' "$root/package/manifest")
version=$(sed -n 's/^version=//p' "$root/package/manifest")
pkg=${2:-$root/out/$name-$version-x86-signed.fpk}
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
tar -xOf "$pkg" manifest > "$tmp/manifest"
port=$(awk -F= '/^service_port[[:space:]]*=/ {gsub(/[[:space:]]/, "", $2); print $2}' "$tmp/manifest")
[[ "$port" =~ ^[0-9]+$ ]]
base="http://$host:$port"
tar -xOf "$pkg" app.tgz | tar -xzOf - runtime/apps/web/dist/play/index.html > "$tmp/index.html"
test -s "$tmp/index.html"
curl --noproxy '*' -fsS --max-time 20 "$base/play/" > "$tmp/live.html"
cmp "$tmp/index.html" "$tmp/live.html" || { echo '此端口的首页与指定 FPK 不一致' >&2; exit 1; }
curl --noproxy '*' -fsS --max-time 15 "$base/api/health" > "$tmp/health.json"
node -e '
  const h = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"));
  console.log(h);
  if (![h.ok, h.postgres, h.redis].every(v => v === true)) process.exit(1);
' "$tmp/health.json"
echo "$base/play/ 首页与安装包一致，服务正常"
