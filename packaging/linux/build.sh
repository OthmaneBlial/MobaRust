#!/bin/sh
# Runs in the container: /source.tar holds the commit, /out receives the packages.
set -eu
mkdir -p /build && cd /build && tar -xf /source.tar
(cd apps/desktop && pnpm install --frozen-lockfile \
  && CI=true pnpm tauri build --bundles deb,rpm,appimage --config src-tauri/tauri.release.conf.json -- --locked)
target/release/mobarust --version
case "$(uname -m)" in aarch64) kind=linux-arm64 ;; *) kind=linux-x64 ;; esac
node tools/release-assets.mjs collect "$kind" target/release/bundle /out
