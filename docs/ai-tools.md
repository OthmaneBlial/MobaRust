# AI tools

Claude Code, OpenCode and other tools that speak the Model Context Protocol (MCP) can ask
MobaRust to run a command on a server. You choose the servers, and you see and approve
each command. This is on `main` and not in v0.3.0.

## Set it up

1. In MobaRust, open **Tools → AI tools** and turn on **Let AI tools on this computer ask**.
2. Type a name such as `Claude Code` and press **Add**. MobaRust shows one line for each
   known tool.
3. Copy the line and run it once in a terminal:

   ```sh
   claude mcp add --scope user mobarust -- /path/to/mobarust mcp --client <id>
   ```

   For OpenCode:

   ```sh
   opencode mcp add mobarust -- /path/to/mobarust mcp --client <id>
   ```

   Another tool needs a local MCP server with the part after the two dashes as its command.
4. Start the tool again and ask it to list the servers in MobaRust. MobaRust asks whether to
   accept the tool.
5. In **Tools → AI tools**, choose a server and a time, then press **Allow**.

## Which servers can be allowed

Only SSH sessions with an environment, such as Staging or Lab. Set it in the session or in
its folder. Servers marked Production, guarded servers and servers without an environment
can never be allowed.

The host key must be known, and the sign-in must work without a question: a key, the SSH
agent or a saved password. One-time codes do not work here.

## What a tool can do

| Tool of the server | What it does |
| --- | --- |
| `list_servers` | The servers allowed now and the time left |
| `run_command` | Asks you to run one command, then gives the exit code and output |
| `command_status` | Waits for a command that takes longer |
| `cancel_command` | Withdraws a question or stops a command |

A question shows in the corner of the window. It never takes the keyboard. Click **Run on …**
or **Refuse**. After five minutes without an answer it goes away.

## What stays in MobaRust

Passwords and keys never leave it. The password of the server and private keys are replaced
in the output. Other secrets that a command prints are **not** recognized, so do not approve
a command that shows one.

**Tools → AI tools → History** lists each question, your answer and the exit code, not the
output. MobaRust says when lines of this file were changed outside it.

## If it does not work

| The tool says | What to do |
| --- | --- |
| MobaRust does not answer | Start MobaRust and turn on AI tools |
| MobaRust does not know this tool | Add it again and run the new line |
| … is not allowed now | Allow the server. A permission ends after its time, when MobaRust closes, and when the session changes |

See [ADR 0059](adr/0059-ai-tools-through-a-local-mcp-server.md) and the
[threat model](security/threat-model.md#ai-tools).
