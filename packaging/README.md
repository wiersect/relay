# Relay

Build apps with a team of agents in a local web workspace. The Coordinator plans tasks and answers questions while workers build in parallel. Try the mock team without an API key or connect your own models.

[User guide](https://github.com/wiersect/relay/blob/main/docs/guide.md) · [CLI agents](https://github.com/wiersect/relay/blob/main/CLI.md) · [Source](https://github.com/wiersect/relay)

![Relay chat](https://raw.githubusercontent.com/wiersect/relay/main/docs/chat.png)

## Start in a trusted directory

Use Node.js 24 (recommended) or Node.js 22.18+. Create a private directory for your workspace.

```sh
mkdir relay-workspace
cd relay-workspace
npx @wiersect/relay
```

Open [http://127.0.0.1:4317](http://127.0.0.1:4317). Sign in with `123456`, then set a new password immediately. You can enable two-factor authentication under **Settings → Security**.

Try **Build a habit tracker**. Follow progress in the task board, read the team messages and open the generated app in Project. Press Ctrl+C to stop Relay.

Use **New chat** for a separate conversation, board and project. Chats can run in parallel. Choose **New task** to assign work to a worker and optionally select prerequisites. You can rename chats, switch between them and review pending approvals from the sidebar.

## Install with npm

For a local install, run these commands in the workspace directory.

```sh
npm install @wiersect/relay
npx relay
```

To make the command available globally, use the following.

```sh
npm install -g @wiersect/relay
relay
```

## Optional 9Router gateway

If Relay detects a local [9Router](https://github.com/decolua/9router) installation or running service, you can set it up or choose **No thanks** to turn off detection. Under **Settings → 9Router**, connect your gateway, browse its models and combos, and choose which agents to route through it. The default URL is `http://127.0.0.1:20128/v1`. Use a 9Router API key if required. Choose **Test connection** on an agent to verify model access before saving.

## Workspace and updates

Launch Relay from the same directory each time to reopen your workspace. It stores private data in `.relay/` and reads optional settings from `relay.config.json`. Keep both out of source control. Only start Relay in a directory you trust. Run one process per workspace.

```sh
relay --port 4318 --data ./second-workspace
relay --help
```

The server listens on localhost. Approved shell commands require Linux with Bubblewrap, user namespaces and util-linux. The mock demo works without these tools.

Before updating, stop work and save a recovery snapshot in **Settings → Database & backups**. Stop the server, then use `npm install @wiersect/relay@latest` for a local install or `npm install -g @wiersect/relay@latest` for a global install. If you use npx directly, run `npx @wiersect/relay@latest`. GitHub ZIP installation is reserved for source installations.

MIT license
