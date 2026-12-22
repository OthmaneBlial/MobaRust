# ADR 0036: Sign in with a chosen SSH agent and prove the session to it

## Status

Accepted and implemented. Unix sockets are tested against a mock agent and the
real OpenSSH `ssh-agent`. The Windows named-pipe path is compiled for Windows
but has not been run there yet.

## Decision

An SSH session can name its own agent instead of using the one from the
environment: a Windows pipe such as `\\.\pipe\my-agent`, an absolute Unix
socket path, or a path starting with `~/`. Any other value is refused, so a
network share or a relative path cannot become an agent.

With **Require session binding** on (the default for a chosen agent), MobaRust
sends the OpenSSH `session-bind@openssh.com` extension on the same agent
connection it then uses for signing, before asking for any signature. The
message carries the server host key, the session identifier and the server's
signature over it, so the agent can check which server the signature is for. An
agent that refuses or does not know the extension stops the sign-in. Nothing is
signed.

The binding is only available after MobaRust has accepted the server host key.
Each reconnect makes a new session identifier and therefore a new binding.

## Consequences

Connecting to the agent times out after 5 seconds. An approval may take up to
120 seconds, which leaves time to confirm on a phone. Agents without support for
the extension need the option turned off. Agent forwarding is not offered.
