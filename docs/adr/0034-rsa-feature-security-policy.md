# ADR 0034: RSA keys without the vulnerable `rsa` crate

## Status

Implemented. Revised on 2026-12-08: RSA user keys now work.

## Context

The local dependency audit on 2026-08-30 reported `RUSTSEC-2023-0071`
(Marvin timing attack) for `rsa 0.10.0-rc.18`. The crate was pulled into the
main application only by `russh`'s default RSA feature. The
[RustSec advisory](https://rustsec.org/advisories/RUSTSEC-2023-0071.html)
still has no patched release.

MobaRust's saved-session contract requires a private-key reference, but does
not require the legacy RSA algorithm specifically. Keeping the vulnerable
implementation enabled would make the security boundary weaker for every SSH
user, including users who only use passwords, agents, Ed25519, or ECDSA.

## Decision

The main workspace uses `russh` with default features disabled and enables only
`aws-lc-rs` and `flate2`, so the `rsa` crate is not in the dependency tree.

Dropping RSA entirely turned out to be too much: cloud providers still hand out
RSA `.pem` files and many PuTTY users have RSA keys. `mobarust-ssh` therefore
signs with RSA user keys through AWS-LC (already linked for SSH), whose private
key operations are constant time. Only `rsa-sha2-256` and `rsa-sha2-512` are
used, never SHA-1. Agent RSA keys request the same hashes.

OpenSSH, PuTTY, PKCS#1 and unencrypted PKCS#8 files are read. Passphrase-protected
legacy PEM files need a conversion with `ssh-keygen -p`.

The isolated RDP helper has its own dependency lockfile and is not changed by
this decision. Its dependency audit remains a separate release check. That
audit currently reports the same Marvin advisory through
`picky -> ironrdp-connector -> ironrdp-client`, so the RDP candidate is not
staged into normal application bundles. Upstream's [CredSSP dependency cleanup
issue](https://github.com/Devolutions/IronRDP/issues/1433) remains open, so
there is no safe feature toggle in the selected connector that removes the
chain today. It remains available for isolated, repository-local development
checks only.

## Trade-off

RSA server host keys are still unsupported. Servers normally also offer an
Ed25519 or ECDSA host key, which is what MobaRust verifies.

## Verification

`rsa_keys_authenticate_in_openssh_and_pem_files` and the dedicated-agent test
authenticate generated keys against a real local sshd.

```text
cargo check --workspace
cargo audit --no-fetch
```

The audit may still report transitive unmaintained GTK warnings from the
desktop stack; those are warnings, not the removed RSA vulnerability, and
remain a separate platform dependency review item.

The RDP helper must pass its own audit before it can be packaged or called a
production protocol implementation. The packaging task removes any stale,
repository-generated RDP helper from the staging directory before assembling a
bundle.
