#!/usr/bin/env bash
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
cd "$here/../.."
export COPYFILE_DISABLE=1
pack=$(command -v "${FNPACK:-fnpack}") || { echo '请安装 fnpack 或设置 FNPACK 路径' >&2; exit 1; }
case "$pack" in /*) ;; *) pack="$PWD/$pack";; esac
case "${1:-debug}" in
  debug) variant=unsigned; flags=(--nosign) ;;
  release)
    variant=signed
    flags=()
    if [[ -n "${FN_KEY:-}" || -n "${FN_CERT:-}" ]]; then
      [[ "${FN_KEY:-}" = /* && "${FN_CERT:-}" = /* && -f "$FN_KEY" && -f "$FN_CERT" ]] ||
        { echo 'FN_KEY 和 FN_CERT 需为仓库外的绝对文件路径' >&2; exit 1; }
      flags=(--key "$FN_KEY" --cert "$FN_CERT")
    fi ;;
  *) echo '用法：build.sh [debug|release]' >&2; exit 2 ;;
esac

npm run build
"$here/linux-build.sh"
binary="${CARGO_TARGET_DIR:-target}/x86_64-unknown-linux-musl/release/riot-game"
file "$binary" | grep -Eq 'ELF 64-bit.*x86-64.*static' || { file "$binary"; exit 1; }

# Only include the package template and known runtime files. Never archive the workspace.
mkdir -p "$here/.work" "$here/out"
stage=$(mktemp -d "$here/.work/stage.XXXXXXXX")
trap 'rm -rf -- "$stage"' EXIT
mkdir -p "$stage"/{app/{ui/images,docker,runtime/apps/web},cmd,config}
for item in manifest ICON.PNG ICON_256.PNG config/{privilege,resource} cmd/{main,install_callback} \
            app/{ui/config,docker/docker-compose.yaml,runtime/start.sh}; do
  cp "$here/package/$item" "$stage/$item"
done
cp "$stage/cmd/install_callback" "$stage/cmd/upgrade_callback"
for hook in install_init config_init config_callback upgrade_init uninstall_init uninstall_callback; do
  printf '#!/bin/bash\nexit 0\n' > "$stage/cmd/$hook"
done
chmod 755 "$stage"/cmd/*
cp "$stage/ICON.PNG" "$stage/app/ui/images/icon_64.png"
cp "$stage/ICON_256.PNG" "$stage/app/ui/images/icon_256.png"
cp "$binary" "$stage/app/runtime/riot-game"
chmod 755 "$stage/app/runtime/riot-game"
cp -R apps/web/dist "$stage/app/runtime/apps/web/"
cp LICENSE "$stage/app/runtime/LICENSE"
cp node_modules/three/LICENSE "$stage/app/runtime/THREE-LICENSE"
test -s "$stage/app/runtime/apps/web/dist/play/index.html"
test -s "$stage/app/runtime/apps/web/dist/sw.js"
cd "$stage"
name=$(sed -n 's/^appname=//p' manifest)
version=$(sed -n 's/^version=//p' manifest)
"$pack" build ${flags[@]+"${flags[@]}"}
dest="$name-$version-x86-$variant.fpk"
mv "$name.fpk" "$here/out/$dest"
cd "$here/out"
shasum -a 256 "$dest" | tee "$dest.sha256"
