# MobaRust patch of ironrdp-pdu 0.12.0

This folder is the published `ironrdp-pdu` 0.12.0 crate (MIT OR Apache-2.0),
used by the RDP helper alone. One constant differs:

- `src/crypto/rsa.rs`: the smallest accepted modulus of a server license key is
  505 bits instead of 512.

xrdp sends the same fixed license certificate to every client. Its key takes 64
bytes, but the highest bits are zero, so the check for 512 bits refuses every
xrdp server before the desktop appears. 505 bits is the smallest modulus that
fills 64 bytes. It still holds the 48 bytes that it encrypts.

The license exchange protects neither the session nor the password. TLS does
both, and its certificate check is not changed.

Remove this copy when a published version accepts such a key.
