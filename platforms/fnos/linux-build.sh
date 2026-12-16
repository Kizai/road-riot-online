#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
# ring needs a C toolchain for the target. Rust ships MUSL and rust-lld.
if [[ -n "${ZIG:-}" ]] || command -v zig >/dev/null; then
  export CC_x86_64_unknown_linux_musl="$PWD/platforms/fnos/zig-cc"
  export AR_x86_64_unknown_linux_musl="${ZIG:-zig} ar"
fi
export CARGO_TARGET_X86_64_UNKNOWN_LINUX_MUSL_LINKER=rust-lld
cargo build --locked --release --target x86_64-unknown-linux-musl -p riot-game
