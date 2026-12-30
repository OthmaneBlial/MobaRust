# ADR 0036: Sign in with a chosen SSH agent and prove the session to it

## Status

Accepted and implemented. Unix sockets are tested against a mock agent and the
real OpenSSH `ssh-agent`. Windows named pipes are tested in the app on a Windows
runner with its OpenSSH agent service, with and without a chosen pipe. That agent
does not know session binding, so on Windows only its refusal is tested.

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
the extension need the option turned off.

## Agent forwarding

Added on 2026-12-23. A session can let its server use the agent, for a second `ssh`
or `git` there. It is off by default, set for each session, and the form says what it
means: whoever has full rights on the server can use the keys while the connection is
open. The status bar of the terminal shows it.

- The server gets the agent that the session signs in with, or the one of the system.
- Only the target of the session gets it, never a jump host.
- A server that opens an agent channel without the option is refused.
- Before a request reaches the agent, MobaRust binds that agent connection to the
  server and marks it as forwarded, as OpenSSH does. An agent can then limit a key to
  certain hosts. With **Require session binding**, an agent that refuses gets no request.
- A server uses at most 16 agent connections at the same time.
- `ForwardAgent` in an imported OpenSSH file stays off and is listed in the report.

## Default agent on Windows

Added on 2026-12-30, after pull request 13. Without a chosen agent, a session on Windows
tries these in order: the pipe in `SSH_AUTH_SOCK`, the pipe of the OpenSSH agent service,
Pageant. Before, only Pageant was used, so keys in the OpenSSH agent were never offered.

- An agent that does not answer or holds no key does not hide the next one.
- Sign-in goes on with the next agent when the server accepts no key of the first.
- The list of agent keys and agent forwarding use the first agent that holds a key.
