#!/usr/bin/env bash
# tools/linux-packages.sh [arm64|amd64] [output folder]
# Builds DEB, RPM, AppImage and tar.gz of the current commit in a container. Publishes nothing.
# A build for the other kind of processor runs in emulation and takes hours.
set -euo pipefail
cd "$(dirname "$0")/.."
arch="${1:-$(uname -m | sed 's/aarch64/arm64/; s/x86_64/amd64/')}"
out="${2:-target/release-assets}"
case "$arch" in arm64 | amd64) ;; *) echo "Use arm64 or amd64" >&2; exit 2 ;; esac
engine="${CONTAINER_ENGINE:-$(command -v podman || command -v docker)}"
mkdir -p "$out"
scratch="$(mktemp -d)"
name="mobarust-packages-$$"
trap 'rm -r "$scratch"; $engine rm --force "$name" >/dev/null 2>&1 || true' EXIT
git archive --format=tar --output="$scratch/source.tar" HEAD
$engine build --platform "linux/$arch" --tag "mobarust-packages:$arch" packaging/linux
$engine create --name "$name" --platform "linux/$arch" "mobarust-packages:$arch" >/dev/null
$engine cp "$scratch/source.tar" "$name:/source.tar"
$engine start --attach "$name"
$engine cp "$name:/out/." "$out"
ls -l "$out"
