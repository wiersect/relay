<h1 align="center">
  <img src="web/public/relay.svg" width="34" height="34" alt=""> Relay
</h1>

<p align="center"><strong>A local workspace for building software with a team of AI agents.</strong><br>
Give the team a brief, follow the work live, and try the app before you download it.</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@wiersect/relay">npm</a> ·
  <a href="https://github.com/wiersect/relay/releases/latest">Latest release</a> ·
  <a href="https://github.com/wiersect/relay/actions">GitHub Actions</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#example-build">Example build</a> ·
  <a href="#models-and-roles">Models</a> ·
  <a href="docs/guide.md">User guide</a> ·
  <a href="UPGRADING.md">Updates</a> ·
  <a href="LICENSE">MIT license</a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/chat-dark.png">
  <img src="docs/chat.png" width="100%" alt="Relay chat with a habit tracker brief ready to send to Atlas, Nova and Finn">
</picture>

## Quick start

Use **Node.js 24** (minimum **22.18**). Start in a trusted, private workspace directory. Relay saves your data in `.relay/` and reads an optional `relay.config.json` from that directory. Keep both out of version control.

### Install globally with npm

Install [@wiersect/relay](https://www.npmjs.com/package/@wiersect/relay) and start the web interface.

```sh
npm install -g @wiersect/relay
relay
```

Run `relay` again in the same directory to reopen the workspace. Use `relay --help` to choose a port or a different data directory.

For a one-time launch use `npx @wiersect/relay`. For a local install run `npm install @wiersect/relay` and then `npx relay`.

### Run from source

[Download relay.zip](https://github.com/wiersect/relay/releases/latest/download/relay.zip) and open the extracted `relay` directory, or clone this repository. Include development dependencies when installing.

```sh
npm install
npm start
```

Open [127.0.0.1:4317](http://127.0.0.1:4317). One process serves the web app and API. Press `Ctrl+C` to stop it.

> [!IMPORTANT]
> On first launch, sign in with **`123456`** and immediately set a new password of **8–128 characters**. Anyone with access to an unclaimed workspace can complete this step. You can then enable [two-factor authentication](docs/guide.md#two-factor-authentication) in **Settings → Security**.

The built-in **Mock** provider works offline without API keys. It uses templates for habit trackers, notes, expenses and task lists. [Connect a model](#models-and-roles) for your own projects.

## Work on multiple projects

Choose **New chat** to give a project its own conversation, task board, files, and preview. Use the pencil beside a chat to rename it. You can switch chats while agents keep working, or open different chats in separate tabs.

Use **New task** in the sidebar or task board to assign work directly. Choose a worker and enter a title. Add details, an API contract, or prerequisites when needed. For example, assign the layout to Nova and the API to Finn, then make an integration task depend on both. [See how chats and direct assignments work](docs/guide.md#chats-and-direct-assignments).

![Notes app task board with a separate Habit tracker conversation in the sidebar](docs/multiple-chats.png)

## Example build

Send this in **Chat** to reproduce the screenshots.

> Build a habit tracker with blue accents.

**Atlas**, the Coordinator, splits the brief into three tasks. Once the team agrees on the API, **Nova** builds the interface while **Finn** implements the service. Nova then checks the integration and writes a run guide. Ask Atlas *“How is progress?”* at any point.

| 1 · Task board | 2 · Exploration graph |
| :--- | :--- |
| [![Two tasks running in parallel while the integration task waits](docs/board.png)](docs/board.png) | [![The request branches into frontend and backend work, then converges on integration](docs/graph.png)](docs/graph.png) |
| See who owns each task and why the final check is blocked. | Follow the contract, files and checks behind each task. |
| **3 · Project files** | **4 · Working preview** |
| [![Relay showing index.html alongside app.mjs and README.md](docs/files.png)](docs/files.png) | [![The generated Daily habits app with two of three habits checked](docs/project.png)](docs/project.png) |
| Inspect the generated code or open **Diff** to review changes. | Open **Preview**, add three habits and check off two. |

The sandboxed preview runs the interface in your browser. It resets on reload. To try the backend too, select **Download ZIP**, extract and review the project, then run `node app.mjs` in the extracted folder. Open [127.0.0.1:4040](http://127.0.0.1:4040). The demo server keeps items in memory.

<details>
<summary><strong>See the same build on a phone</strong></summary>
<p align="center">
  <img src="docs/mobile-start.png" width="35%" alt="Mobile chat with the initial habit tracker request">
  &nbsp;&nbsp;
  <img src="docs/mobile-build.png" width="35%" alt="Mobile chat showing all three tasks verified and the View project link">
</p>
</details>

## Models and roles

Open **Settings**, edit an agent, choose a provider and model, then select **Test connection**. Each agent can use a different model, endpoint and [reasoning setting](docs/guide.md#reasoning-per-agent). Add other roles, such as a reviewer or tester, with **Add agent**.

| Connection | Choices |
| --- | --- |
| Offline demo | Mock |
| Hosted APIs | OpenAI Responses, OpenAI-compatible Chat Completions, Anthropic, DeepSeek, Gemini and OpenRouter |
| Shared gateway | [9Router](docs/guide.md#9router) with a searchable catalog of models and combos |
| Local servers | Ollama or a custom OpenAI-compatible endpoint |
| Installed tools | Codex CLI, Claude Code, ACP agents and custom non-interactive commands |

Use your own API keys or sign in through the official CLI. See [provider setup](docs/guide.md#models-and-roles) and the [CLI and ACP guide](CLI.md) for configuration and limitations.

### Optional 9Router connection

When Relay detects [9Router](https://github.com/decolua/9router) on the server, choose **Set up 9Router** or **No thanks**. You can change your mind under **Settings → 9Router**. Connect once, then choose a model or combo for each agent you want to route through it. Other agents keep their current settings.

[View setup and troubleshooting](docs/guide.md#9router)

## Working with the team

- **Give context.** [Attach files, photos or voice notes](docs/guide.md#files-photos-and-voice-notes). Choose English, Indonesian, Thai, Simplified Chinese, French or Malay from the globe menu.
- **Follow a build.** Open **Agents** for live activity and logs. [Usage & Analytics](docs/guide.md#usage-and-analytics) tracks requests, tokens and estimated costs by agent, model and provider.
- **Review the work.** Agents work in separate folders. Relay checks changed files before marking a task done. Review each shell command before approving it. [Shell execution requires a Linux sandbox](docs/guide.md#isolation-and-limitations).
- **Stay in control.** Set step and cost limits, pause dispatch, stop a run or retry a failed task. [How builds run](docs/guide.md#how-builds-run) explains dependencies, verification and retries.

### See the agents work together

In **Team messages**, follow questions, replies and file handoffs without relaying messages yourself. Try asking Atlas *“What are the agents discussing?”* Filter by build or agent, then open a task directly from the conversation.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/team-dark.png">
  <img src="docs/team.png" width="100%" alt="The frontend and backend agents agree on how to save the habit list. Relay passes the verified API file to the integration task.">
</picture>

Enable [Automatic repair](docs/guide.md#automatic-repair) to let a worker make one more submission after an eligible failed check, with advice from a teammate when available. It uses the remaining task budget. The switch is off by default because extra calls may cost money. Regular team messages and verified handoffs work with the switch off.

### If a worker stops

If a worker hits its step limit, you can raise **Max steps** under **Settings → Task limits** and choose **Continue draft** on eligible tasks. This keeps the files, steps and cost from that attempt.

Open the task to **Retry**, **Withdraw** or **Reassign** it. For example, send `/task reassign T1 C` in mock chat to ask Atlas to hand T1 to Finn. Review the request and approve it to start a fresh attempt from verified files. **Agents** also lets you disable, enable or restart a worker. [See recovery steps, automatic retry limits and examples](docs/guide.md#recover-a-stalled-build).

## Skills and external MCP tools

Type `/` in chat to open the command menu. Imported skills and connected servers start disabled. Review them and choose which agents get access.

| Command | Try it |
| --- | --- |
| `/skill` | [Import the review skill](docs/guide.md#import-a-skill) from [SKILL.md](examples/review/SKILL.md), enable it and send `/skill review Build a notes app`. |
| `/mcp` | [Connect the word counter](docs/guide.md#try-a-local-mcp-tool-without-a-model-account) and approve a tool call without a model account. |

Relay also exposes the shared task board to [CLI agents over MCP](CLI.md).

## Development

Relay uses TypeScript, Node.js, SQLite, React, Vite and Tailwind CSS. The [engine](engine/) implements the agent loop, scheduler, tool calls and messaging. The [web client](web/) receives live updates from the [server](server/) through server-sent events.

```sh
npm test
npm run build
```

The tests use local fixtures. To add a provider, implement [`Adapter.run(turn)`](engine/types.ts) and register it in [the provider registry](providers/registry.ts).

| Reference | What it covers |
| --- | --- |
| [User guide](docs/guide.md) | Accounts, media, tools, analytics and workspace settings |
| [Example configuration](relay.config.example.json) | Initial team, task limits and custom commands |
| [Updates and recovery](UPGRADING.md) | GitHub releases, migrations, snapshots and encrypted database transfers |
| [Repository guide](docs/guide.md#repository-guide) | Where each part of Relay lives |

Relay stores workspace data under `.relay/` by default. Keep this folder and your private `relay.config.json` out of source control. [Back up the workspace](UPGRADING.md) before moving an installation.

[MIT license](LICENSE) · Dependencies retain their respective licenses.
