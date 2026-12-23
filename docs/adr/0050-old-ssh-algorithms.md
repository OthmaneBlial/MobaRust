# ADR 0050: Old SSH algorithms and compression

Status: accepted, December 2026

## Context

Old switches, routers and storage boxes only know algorithms that MobaRust
does not offer. The connection stopped with "SSH handshake failed", and the
only way out was another program.

## Decision

Five switches on a session, all off: SHA-1 key exchange, 1024-bit key exchange
(`diffie-hellman-group1-sha1`), RSA host key with SHA-1 (`ssh-rsa`), AES-CBC
encryption and SHA-1 integrity check.

- A switch adds its algorithms after every modern one. SSH takes the first
  algorithm of the client that the server also knows, and both lists are part
  of the signed key exchange, so a server with better choices never uses them.
- Nothing turns them on automatically. When a server knows only old
  algorithms, the message names the switch. The names of unknown algorithms
  come from an unverified server: they are cleaned and shortened.
- The tab and the status bar say so while such a connection is open. They say
  what is allowed, not what was agreed on.
- The host key check does not change. A changed key stops the connection.
- 3DES, MD5, DSA and "no encryption" are not offered.
- With the SHA-1 switch, a group exchange asks for 3072 bits, at least 2048,
  instead of 8192: old devices need many seconds for the large group.

RSA host keys with SHA-2 signatures (`rsa-sha2-512`, `rsa-sha2-256`) now work
without a switch. AWS-LC checks the signature. Only public values are involved,
so the reason to avoid the `rsa` crate (ADR 0034) still holds. The signature
must use exactly the hash that was agreed on.

Compression is a sixth choice of the session, also off. It offers
`zlib@openssh.com` before "none". It starts after the sign-in, so a server
cannot send compressed data before the user is known to it, and the size of a
packet does not reveal the password. The older `zlib` is not offered first.

## Limits

- A jump host uses only modern algorithms and no compression. A session to the
  old device itself, through a modern jump host, works.
- Compression can reveal something about the content to somebody who can both
  watch the line and choose part of the text. That is why it is off.

## Verification

`old_devices_connect_only_with_their_switches_and_modern_ones_never_use_them`
starts disposable OpenSSH servers with one old algorithm each. Every one is
refused with the name of its switch and works with it. The same test counts
the bytes of a compressed connection.
