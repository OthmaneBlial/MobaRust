# Desktop packaging boundary

## Downloadable previews

[v0.3.1](v0.3.1.md) is the published preview: DMGs for both kinds of Mac, a Windows x64
installer and portable ZIP, and DEB, RPM, AppImage and tar.gz for Linux x64 and ARM64. The
release workflow is disabled and is enabled only for an authorized tag; checks run locally.
A release tag must match the Cargo, frontend, and Tauri
versions.

These unsigned previews are separate from the signed production distribution
gates below. They do not establish publisher authenticity, notarization, full
GUI clean-install behavior, or real-server interoperability.

MobaRust packages the RDP and VNC helpers as isolated resources. The desktop
process resolves them from its Tauri resource directory and never launches a
helper from an arbitrary user-provided path.

## Local staging

From `apps/desktop`, the Tauri build hook runs:

```text
node ../../tools/prepare-desktop.mjs
```

That command builds both helper workspaces in release mode and copies only
their current-platform executables into the ignored
`apps/desktop/src-tauri/helpers/` directory. Staging is repository-scoped and
does not start an application protocol session, read credentials, or inspect
personal configuration. Cargo may use its configured package registry when a
dependency is not cached. The generated files must never be committed.

`cargo xtask stage-helpers` can be run directly when inspecting the staging
step. `cargo xtask check` remains the normal validation command and does not
turn the application into portable mode.

On an Apple Silicon Mac, release DMGs can be built for both Mac architectures
without starting the GUI. The target variable makes the build hook stage an
Intel VNC helper for the Intel package; use it with the matching Tauri target:

```bash
cd apps/desktop
CI=true TAURI_BUNDLER_DMG_IGNORE_CI=false pnpm tauri build --bundles app,dmg --config src-tauri/tauri.release.conf.json -- --locked
CI=true TAURI_BUNDLER_DMG_IGNORE_CI=false MOBARUST_PACKAGE_TARGET=x86_64-apple-darwin pnpm tauri build --target x86_64-apple-darwin --bundles app,dmg --config src-tauri/tauri.release.conf.json -- --locked
```

These process-local variables select headless DMG assembly and skip
[Tauri's Finder styling script](https://github.com/tauri-apps/tauri/blob/dev/crates/tauri-bundler/src/bundle/macos/dmg/mod.rs).
They do not enable or run GitHub Actions.
Run the two builds sequentially because helper staging is shared.

The Intel DMG is under `target/x86_64-apple-darwin/release/bundle/dmg/`.
Verify its mounted app and helper architectures with `lipo -archs`, its package
layout with `cargo xtask verify-platform-layout`, and its signature with
`cargo xtask verify-macos-signature`. Cross-building on Apple Silicon does not
prove clean installation or GUI behavior on an Intel Mac.

`tools/release-assets.mjs collect` accepts the bundle directory as its fourth
argument and an output directory as its fifth. Use an empty, version-specific
output directory for local releases. The collector refuses an output directory
containing installers from another version, preserving those files for review
instead of mixing them into a new upload.
It requires exactly one installer of each target format before writing any
output: EXE for Windows, DMG for macOS, and DEB, RPM and AppImage for Linux.
Two DEBs or two AppImages cannot substitute for the others or overwrite
the same canonical output with duplicate checksum entries. These collection
checks do not establish the package's contents or runtime behavior.
From the same build it packs one more file without an installer:

| Target | File | Contents |
| --- | --- | --- |
| Windows | `MobaRust-<version>-windows-x64.zip` | A portable copy: the program, the helpers and an empty `portable-data` folder, so the sessions stay next to the program. It needs the WebView2 runtime, which is part of Windows 11. |
| Linux | `MobaRust-<version>-linux-{x64,arm64}.tar.gz` | `bin`, `lib` and `share`. Unpack it anywhere, or copy the three into `/usr/local`. It needs WebKitGTK 4.1 and GTK 3. |
| macOS | `MobaRust-<version>-macos-{arm64,x64}.app.tar.gz` | The app, for updates |

The source installer names must also match the configured product and version
and the requested architecture before canonical release names are assigned.
For MobaRust, the current Tauri filename patterns are:

| Target | Source installer names |
| --- | --- |
| Windows x64 | `MobaRust_<version>_x64-setup.exe` |
| Linux x64 | `MobaRust_<version>_amd64.deb`, `MobaRust_<version>_amd64.AppImage` and `MobaRust-<version>-1.x86_64.rpm` |
| Linux ARM64 | `MobaRust_<version>_arm64.deb`, `MobaRust_<version>_aarch64.AppImage` and `MobaRust-<version>-1.aarch64.rpm` |
| macOS ARM64 | `MobaRust_<version>_aarch64.dmg` |
| macOS x64 | `MobaRust_<version>_x64.dmg` |

These match Tauri 2.12.1's [NSIS](https://github.com/tauri-apps/tauri/blob/tauri-cli-v2.12.1/crates/tauri-bundler/src/bundle/windows/nsis/mod.rs),
[Debian](https://github.com/tauri-apps/tauri/blob/tauri-cli-v2.12.1/crates/tauri-bundler/src/bundle/linux/debian.rs)
and [AppImage](https://github.com/tauri-apps/tauri/blob/tauri-cli-v2.12.1/crates/tauri-bundler/src/bundle/linux/appimage/linuxdeploy.rs)
output rules. Filename checks reject accidental stale or wrong-target inputs;
mounted package metadata and executable architecture checks remain separate.

`cargo xtask package-check` builds an unsigned current-platform debug app
bundle and verifies that the Tauri resource step completes. The bundle
configuration uses the versioned MobaRust mark from
`apps/desktop/src-tauri/icons/icon.png`. On macOS the bundler uses the
checked-in `icon.icns` generated from that PNG with `pnpm tauri icon`, so
local bundles also build from a clean checkout. The macOS check verifies the
app executable and both helpers are regular files in the bundle. It writes a `MobaRust.sha256` manifest beside the generated
bundle and verifies it immediately; the manifest uses the portable two-space
SHA-256 format accepted by both `sha256sum` and macOS `shasum`, and covers every
regular file in the artifact scope. It is a packaging smoke test, not code-signing,
notarization, or interoperability evidence.

After the bundle layout is verified, `package-check` also runs the built
`mobarust --version` path five times through the repository-bounded startup
probe. This confirms that the packaged executable can take its minimal CLI
path without opening a window, contacting a network, or initializing the
application data stores. It reports process-launch timing and binary size; it
does not replace full GUI startup, clean-install, or cross-platform evidence.

An already assembled artifact can be checked without rebuilding it:

```text
cargo xtask verify-checksum <artifact-dir> <manifest>
```

Both paths are explicit. The verifier requires a regular manifest file, rejects
symlinks and unsupported file types anywhere in the artifact, and recomputes
the complete deterministic manifest before reporting success. It proves local
artifact integrity only; it is not a signature verifier and does not establish
publisher authenticity.

On macOS, an already signed `.app` can be checked explicitly:

```text
cargo xtask verify-macos-signature <signed-app-bundle>
```

This invokes the fixed system path `/usr/bin/codesign` with deep, strict
verification for the selected regular `.app` directory. It does not sign,
search for a signing identity, access Keychain credentials, or contact a
remote service. The command verifies the embedded code signature only; it does
not prove notarization, Gatekeeper acceptance, or clean-install behavior.
Unsigned local smoke artifacts are expected to fail this release-gate check.
Signing and notarization therefore remain external release evidence, and no
certificate or private signing key belongs in this repository.

## Linux packages in a container

```bash
tools/linux-packages.sh
```

This builds the DEB, RPM, AppImage and tar.gz of the current commit in an Ubuntu 22.04 container
with Podman or Docker, and puts them with their checksums into `target/release-assets`. It works on
a Mac too. Without an argument it builds for the processor of the computer. `arm64` or `amd64`
chooses one, but the other kind runs in emulation and takes hours. Set `CONTAINER_ENGINE` to use
another engine or connection.

## Recipes for package managers

`packaging/` holds recipes for Homebrew, Scoop, WinGet, Chocolatey and the Arch User Repository.
With all packages of a release in one folder, fill in the version and the checksums:

```bash
node tools/package-recipes.mjs release-assets
```

The result is in `target/package-recipes`. The command says which files are missing for a recipe
and submits nothing. No recipe has been submitted to a store. Before the first submission, check
each one with the tool of its store:

| Store | Check | Notes |
| --- | --- | --- |
| Homebrew | `brew audit --cask --new`, `brew install --cask ./mobarust.rb` | The app is not notarized, so it fits an own tap and not the main one. |
| Scoop | `scoop install .\mobarust.json` | Uses the portable ZIP without its `portable-data` folder, so an update keeps the sessions. |
| WinGet | `winget validate`, `winget install --manifest` | Installs for one user, with the Windows setup. |
| Chocolatey | `choco pack`, `choco install mobarust -s .` | Downloads the Windows setup and checks it. |
| AUR | `namcap PKGBUILD`, `makepkg --printsrcinfo > .SRCINFO` | `mobarust-bin`, from the tar.gz. |

## Update information

MobaRust looks for `update.json` in the latest release
([ADR 0063](../adr/0063-update-check.md)). Make it last, when all packages are in one folder
under the names of `tools/release-assets.mjs`:

```bash
node tools/update-info.mjs release-assets docs/release/vX.Y.Z.md
```

The command signs each package that MobaRust can replace by itself and the information as a
whole. It reads the private key from the Keychain entry `mobarust-update-key` of the person who
releases. It prints no key. On another system, set `TAURI_SIGNING_PRIVATE_KEY` for this one
command. Keep a copy of the key in a password manager: without it, installed versions accept no
further update.

The Mac update is the `.app.tar.gz` that `collect` makes.

Upload `update.json` with the packages. Until a release has it, installed versions find nothing
new and say nothing. The same is true for a release marked as pre-release: GitHub leaves it out of
`releases/latest`, where MobaRust looks. Announce a version with
`gh release edit vX.Y.Z --prerelease=false --latest`.

## A newer release of the Unix commands

MobaRust knows [BusyBox for Windows](https://frippery.org/busybox/) by the SHA-256 of each release
([ADR 0065](../adr/0065-unix-commands-on-windows.md)). Its author deletes a release after about three
years, so move on before that:

1. Read the release notes. Decide for each new command whether cmd and PowerShell may find it. A name
   that build tools or editors look for stays out.
2. Download `SHA256SUM` and its signature from <https://frippery.org/files/busybox/>, and check them
   with the key in the [audit record](../security/dependency-audit.md).
3. Put the version, size and SHA-256 of `busybox-w64u-<version>.exe` first in `RELEASES` in
   `unix_commands.rs`. Keep the older entries, so that those programs run until the user updates.
4. Change the version and the source in [NOTICE](../../NOTICE).
5. On Windows, update an older set, run `ls -la | grep log | sort`, and remove it again.

## Cross-platform package layout contract

`cargo xtask package-layout-check` validates the runtime shape expected by the
three desktop targets using repository-local fixtures. It checks that each
package has its native executable, both helpers of the current platform, and
executable permissions on Unix:

| Target | App root | Runtime | Helpers |
| --- | --- | --- | --- |
| macOS | `MobaRust.app/` | `Contents/MacOS/mobarust` | `Contents/Resources/helpers/mobarust-{rdp,vnc}-helper` |
| Windows | unpacked app directory | `mobarust.exe` | `helpers/mobarust-{rdp,vnc}-helper.exe` |
| Linux | unpacked app directory | `mobarust` | `helpers/mobarust-{rdp,vnc}-helper` |

This is an implementation contract and a safe local test of path policy. It
does not build Windows/Linux artifacts, validate their runtime behavior, sign
them, or replace the required cross-platform release matrix. The existing
`package-check` and `portable-check` commands remain the macOS artifact smoke
checks until dedicated target environments are available.

After a target-specific build exists, the same verifier can inspect one
explicit unpacked app root without scanning elsewhere:

```text
cargo xtask verify-platform-layout macos target/debug/bundle/macos/MobaRust.app
cargo xtask verify-platform-layout windows <unpacked-windows-app>
cargo xtask verify-platform-layout linux <unpacked-linux-app>
```

The command is intentionally explicit about both the target and the artifact
root. It never discovers packages or follows a user-selected directory tree
automatically.

## Portable local smoke package

cargo xtask portable-check first runs the bundle smoke check, then copies the
verified macOS .app into an explicit generated package directory and creates
an unsigned .tar.gz archive. The copy routine refuses symlinks and
non-regular files, so a bundle entry cannot redirect packaging outside the
repository-owned artifact tree. The package contains:

* MobaRust.app
* LICENSE, containing the complete Apache License 2.0 terms for redistribution
* NOTICE, containing the project attribution
* MobaRust.app/Contents/MacOS/portable.flag, beside the macOS executable
* PORTABLE-UNSIGNED.txt
* MobaRust.sha256, covering the extracted package contents

The archive is inspected with tar for required entries and path traversal,
extracted into a temporary generated directory, and checked again with the
package manifest before that directory is removed. It then receives a
separate archive SHA-256 manifest. All generated output stays under ignored
target/debug/portable/; no package is committed or uploaded.
This proves a local macOS packaging path only. It does not prove signing,
notarization, clean installation, Windows/Linux support, or protocol
interoperability.

On 2026-08-31 this smoke test passed on the local macOS ARM64 host. The bundle
was created at `target/debug/bundle/macos/MobaRust.app`; its main executable
and the staged VNC helper resource (`mobarust-vnc-helper`) were verified as
executable Mach-O arm64 files. The RDP helper was not packaged at that time.
This is repository-local assembly evidence only; it does not prove a clean
install, notarization, or remote-desktop interoperability.

The same run assembled and re-verified the unsigned portable archive
`MobaRust-macos-arm64.tar.gz`, including its extracted package manifest and
separate archive SHA-256 manifest. The measured `mobarust --version` probe
reported `MobaRust 0.1.0` and completed without opening a window, network
connection, application store, vault, or clipboard. These are local artifact
receipts, not publisher authenticity or cross-platform release evidence.

A second local recheck on 2026-08-31 produced the following process-launch
receipts while rebuilding the same unsigned bundle and portable archive:

```text
package-check: app_startup version=MobaRust 0.1.0 bytes=58757624 first_run_ms=1647.752 repeated_mean_ms=16.796 samples=5
portable-check: app_startup version=MobaRust 0.1.0 bytes=58757624 first_run_ms=1354.983 repeated_mean_ms=18.839 samples=5
```

The differing first-run values reinforce that these measurements cover only
the bounded `--version` process path; they are not GUI cold-start, memory,
idle-CPU, or cross-platform performance results.

At runtime, the desktop parent also opens helper resources with
`symlink_metadata` and rejects symlinks, directories, and other non-regular
files before spawning a protocol process. This complements the bundle smoke
test; it is an integrity boundary against local resource substitution, not a
replacement for signed distribution or operating-system protection.

## Distribution matrix

| Target | Helper build | Package evidence | Signing evidence |
| --- | --- | --- | --- |
| Windows x64 | v0.1.12 native-runner build exists; current native build pending | v0.1.12 preview installer available; clean install pending | Owner certificate pending |
| Linux x64 | v0.1.12 native-runner build exists; current native build pending | v0.1.12 DEB/AppImage available; distro checks pending | Signing policy pending |
| macOS ARM64 | Local ARM helper passed; clean install pending | v0.1.29 DMG passed layout, integrity, CLI and public-download checks; native approved startup/reconnect-timeout retry-stop/normal local-PTY Quit passed in an isolated v0.1.29 release copy; earlier encoding receipts retain their artifact scope; broader GUI and clean install pending | Developer ID/notarization pending |
| Windows ARM64 | Cross-build/toolchain required | Pending | Pending |
| Linux ARM64 | Cross-build/toolchain required | Pending | Pending |
| macOS x64 | Local cross-built Intel VNC helper passed | v0.1.29 DMG passed layout, integrity, Rosetta CLI and public-download checks; Intel GUI pending | Developer ID/notarization pending |

Packaging is not a claim that RDP/VNC interoperability is complete. Real
server tests, platform-specific input/clipboard/display behavior, dependency
licenses, signed artifacts, checksums, and clean-install verification remain
release gates. No signing keys or certificates belong in this repository.

Portable vault writes also refuse a symlink or directory at the vault path
before reading or replacing it. This protects the marker-gated portable data
directory from redirecting credential storage to an unintended local target;
it does not protect against a fully compromised operating system.

The checksum manifest is integrity evidence for an assembled artifact, not an
authenticity guarantee. Release automation must sign the manifest (or an
equivalent release metadata file) with the project-approved signing system,
publish it next to the exact package, and verify it from a clean install
environment. No generated manifest or signature is committed by the local
`package-check` command.
