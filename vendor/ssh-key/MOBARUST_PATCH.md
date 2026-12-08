# Repository-local ssh-key patch

This copy uses ssh-key 0.7.0-rc.11 at source commit
`7a1c757d2e2fcde32680e373d5226481de6d434e`. The crates.io archive SHA-256
is `f9a32fae177b74a22aa9c5b01bf7e68b33545be32d9e381e248058d2adc15ce3`.
The original Apache-2.0 and MIT license files are included. Examples and
fixtures containing key data are omitted. The vendored dependency builds
with the same features and versions used by MobaRust's patched russh.

PuTTYgen writes Ed25519 seeds as 32-byte strings. The older parser interpreted
the field as a canonical SSH integer and rejected a valid seed beginning
with a redundant integer sign byte. This backport reads exactly 32 bytes and
retains the existing file integrity checks. The upstream change is part of
[RustCrypto/SSH #622](https://github.com/RustCrypto/SSH/pull/622).

Encrypted PPK v3 files are checked against Argon2 resource limits before key
derivation. Memory in KiB multiplied by the number of passes is capped at
1,048,576. The parser also caps passes at 1,024 and parallelism at 64 lanes.
The application explains when PuTTYgen conversion is needed. The bound follows
the resource check in [RustCrypto/SSH #626](https://github.com/RustCrypto/SSH/pull/626).
Missing passphrases use the existing encrypted-key error.

The regression generates a fresh Ed25519 key at runtime and checks the exact
seed and public key after decoding. Remove this local copy when a compatible
upstream release accepts the generated files and retains the resource checks.

RSA PPK files decode without the `rsa` feature: the parser only builds the key
structure, and MobaRust signs with AWS-LC (ADR 0034).
