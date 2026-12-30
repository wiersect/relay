# CLI agents

An agent can run through its own signed-in CLI, including the Coordinator. Relay gives each invocation a new empty working directory. The CLI receives the prompt through standard input and uses the Relay MCP server for file and board operations. A connection test or contract review receives no board capability.

## Codex and Claude Code

1. Install the official, unmodified CLI. Sign in using its own interactive login as the account that runs Relay. Make sure the executable is on that account's PATH.
2. In **Settings**, select the agent and choose `codex` or `claude`. Leave the model blank or use `default` to let the CLI choose. Otherwise enter a model supported by your account. Set per-million token prices for cost estimates.
3. Test the connection and save. A probe makes a short model request and can incur charges. Run a small build to verify access to the Relay tools.

The [Codex CLI](https://developers.openai.com/codex/cli/reference/) runs `codex exec` with an ephemeral read-only session, ignoring user configuration and rules. Relay disables the shell tool, hooks, plugins, browser and other integrations with [Codex configuration overrides](https://developers.openai.com/codex/config-reference/). [Claude Code](https://code.claude.com/docs/en/cli-reference) runs in print mode with restricted execution, an empty built-in tool list, strict MCP configuration and no session persistence.

Codex CLI 0.180.0 and Claude Code 2.1.356 each launched with these flags, discovered the Coordinator tools, called the real Relay MCP bridge's `board` tool and returned text and usage counts. These checks used isolated local model and board fixtures. They did not use a live subscription. Older versions can reject the restrictions. Upgrade the CLI if a security flag is unavailable. An organization may enforce additional restrictions or managed integrations. Use a trusted environment and account.

Relay does not implement login, copy subscription credentials or supply API keys to CLI subprocesses. Sign in directly in the CLI. Do not put credentials in arguments, model names or command configuration.

### Reasoning

Use **Reasoning** in chat for the Coordinator or edit an agent in **Settings**. A saved effort sets `-c model_reasoning_effort=…` for Codex and `--effort` for Claude Code. The default omits the override. Choose a level supported by both your installed CLI and your model, then use **Test connection** before saving.

## Custom agents

Add trusted executables to the `commands` object in `./relay.config.json`. The Coordinator and workers can select a registered command by its name in the provider list. The executable and argument array are fixed by the administrator. Restart Relay after changing them. Use an absolute path or a program on the server's PATH. Relative paths resolve inside the disposable working directory.

```json
{
  "commands": {
    "local-assistant": {
      "command": "/opt/local-assistant/bin/assistant",
      "args": ["acp"],
      "mode": "acp"
    },
    "text-assistant": {
      "command": "/opt/text-assistant/bin/respond",
      "args": ["--print"],
      "mode": "print"
    }
  }
}
```

These names illustrate the configuration shape. Use the executable and flags from the installed agent. Give each command a unique ID outside the [built-in provider names](providers/registry.ts), including `responses`, `deepseek`, `gemini`, `openrouter` and `ollama`. Prefer ACP if available. Relay never runs configuration through a shell or appends model-generated command-line arguments to custom programs.

**Trust boundary.** A custom executable is an administrator-installed provider running as the server account. It can access that account's files, network and other resources. Use a trusted CLI configured to disable native command execution, native file access, extra plugins and hooks. Allow only the injected Relay MCP server. An ACP client can decline permission and terminal requests, but cannot prevent an arbitrary executable from acting independently. For stronger separation, run an independently sandboxed provider. Model-requested commands through Relay always go through the engine's approval and sandbox checks.

### ACP

Relay speaks [Agent Client Protocol v1](https://agentclientprotocol.com/protocol/v1/initialization) using newline-delimited JSON-RPC over stdio. It opens a [session with the MCP server](https://agentclientprotocol.com/protocol/v1/session-setup), selects the model using [session config options](https://agentclientprotocol.com/protocol/v1/session-config-options) or advertised legacy models, then sends a [prompt turn](https://agentclientprotocol.com/protocol/v1/prompt-turn). An unadvertised explicit model fails the turn. Set the model to `default` if selection is managed by the executable.

After model selection, Relay looks for the advertised `thought_level` option or an equivalent effort selector. If you chose an effort, Relay checks the current level and requests a change through `session/set_config_option` when needed. A missing option, unavailable level or unconfirmed change fails the turn before prompting. Leave reasoning at the provider default for agents without this capability.

Only assistant text and usage reports are consumed. Client-side filesystem and terminal methods are unavailable. Permission requests are cancelled. Configure the agent to permit the injected `relay` MCP server without interactive prompts.

### Print mode

The program reads UTF-8 instructions and context from stdin to EOF, then writes a reply to stdout and exits successfully. The selected model is in `RELAY_MODEL`, empty for the default. It can return plain assistant text or a JSON object containing tool calls, for example

```json
{"calls":[{"name":"message","arguments":{"to":"B","text":"The API contract is ready."}}]}
```

Relay sets `RELAY_REASONING_EFFORT` only when an effort is selected. The program must read that variable and apply the requested level. Relay cannot confirm that a print-mode program honored it.

To use MCP, start `node` with the script path in `RELAY_MCP_PATH` and inherit the supplied `RELAY_PORT`, `RELAY_COORDINATOR` and `RELAY_MCP_TOKEN` variables. These are available only during an active tool-enabled turn. Never include them in model input or output. The token expires when the turn ends. See [the tool schemas](protocols/mcp.ts) and [the process tests](tests/cli.test.ts) for a runnable example.

## Resource limits and reporting

The adapter discards stderr and rejects stdout above 4 MiB. Stop and timeout terminate the process group on POSIX and the direct child on Windows. Keep custom agents in the foreground. Successful Codex and Claude turns report token counts. Claude also receives the remaining dollar budget and can report cost. When usage data is unavailable Relay estimates from visible text and configured prices. An external CLI can make multiple internal requests in one turn. Engine step and cost checks cannot enforce a hard billing cap within that process. Use the provider's own spending controls as well.

## Team communication

The Coordinator and workers can use three tools through the same turn-scoped MCP bridge. Read [Team messages](docs/guide.md#team-messages) for an end-to-end example.

| Tool | Arguments | Behavior |
| --- | --- | --- |
| `message` | `{"to":"C","text":"I am using GET /items."}` | Store a note for the recipient’s next turn. |
| `ask_help` | `{"to":"C","text":"Which fields are required?"}` | Request one read-only answer within the requester’s budget. The consultation cannot invoke Relay tools. |
| `inbox` | `{}` | Read incoming messages, including dependency handoffs. Worker inboxes filter out messages from other builds. |

Use agent IDs from `board`. A message does not grant permission to run a command. An unavailable helper returns a status to the caller.

## Worker and task recovery

A CLI Coordinator gets the same `manage_agent`, `manage_task` and `add_task` tools as an API Coordinator. These tools submit [proposals for the owner to review](docs/guide.md#ask-the-coordinator-for-help). An “Awaiting owner approval” response only confirms that a proposal exists. Check `board` for current task ownership and availability. Worker sessions cannot use these tools. An interrupted CLI invocation cannot retain its turn token or an earlier task attempt’s approvals.

## Access to Skills and MCP tools

Configure [skills and external MCP servers](README.md#skills-and-external-mcp-tools) in Relay. Keep the CLI connected only to the injected Relay bridge. Its active turn token identifies the agent and enforces that agent's access on every request. Both Coordinator and worker sessions can use these four tools.

| Tool | Example arguments | Result |
| --- | --- | --- |
| `list_extensions` | `{}` | Enabled skills, servers and tool names visible to this agent |
| `read_skill` | `{"name":"review","path":"SKILL.md"}` | Instructions and reference paths. Pass a listed path to read its text. |
| `mcp_tools` | `{"server":"words","tool":"word_count"}` | Tool description and input schema. Use an empty tool string to list the server's tools. |
| `mcp_call` | `{"server":"words","tool":"word_count","input":"{\"text\":\"Hello Relay\"}"}` | Requests the owner's approval in Relay and waits for the result. The input is a JSON object encoded as a string. |

The bridge never passes server credentials to CLI agents. Treat returned content as untrusted data. A selected skill can provide instructions for the current task but cannot grant extra capabilities or bypass approval, verification or turn limits.
