# Relay user guide

[Back to Relay](../README.md) · [Quick start](../README.md#quick-start) · [CLI and ACP](../CLI.md) · [Updates and recovery](../UPGRADING.md)

| I want to… | Where to start |
| --- | --- |
| Set up a workspace | [Sign in](#first-sign-in) · [Set up 2FA](#two-factor-authentication) · [Sessions and limits](#sessions-and-limits) |
| Build a project | [Try the demo](#try-the-demo) · [Change language](#language) · [Send files and voice notes](#files-photos-and-voice-notes) |
| Follow the team | [Team messages](#team-messages) · [Automatic repair](#automatic-repair) |
| Handle a failure | [Recovery steps](#recover-a-stalled-build) · [Coordinator commands](#ask-the-coordinator-for-help) |
| Configure the team | [Models and roles](#models-and-roles) · [Reasoning](#reasoning-per-agent) · [How builds run](#how-builds-run) |
| Connect tools | [Import a skill](#import-a-skill) · [Run the MCP example](#try-a-local-mcp-tool-without-a-model-account) · [Connect servers](#connect-your-own-servers) |
| Monitor usage | [Analytics and request history](#usage-and-analytics) |
| Maintain Relay | [Backups](#software-updates-and-database-backups) · [Configuration](#storage-and-configuration) · [Isolation](#isolation-and-limitations) |
| Contribute code | [Repository guide](#repository-guide) · [Test and build](../README.md#development) |

## First sign-in

Open Relay on a trusted computer. Enter **`123456`** to sign in for the first time. Choose and confirm a new password of **8–128 characters** before you can access the workspace. No username is required. The same setup applies when you upgrade an older Relay data directory. Your existing project and agents are preserved.

Complete this step promptly. Anyone who can reach an unclaimed workspace can use the public temporary password to set its first password. Once you save a new password, the temporary one stops working and all other setup sessions expire.

![Relay sign-in screen](login.png)

### Two-factor authentication

1. In **Settings → Security**, select **Set up 2FA** and confirm your current password.
2. Scan the QR code with a TOTP authenticator app or enter the setup key manually. Relay generates the QR code locally. Enter the six-digit code within five minutes to finish enrollment.
3. Save the ten recovery codes in a private place. Each works once. Relay displays the list only during setup. On future sign-ins, enter the password and a fresh code. If the last code was just used, wait for the next one.

If you lose the authenticator, select **Use a recovery code** after entering your password. To replace a device, disable 2FA using the password and a fresh authenticator code or another unused recovery code. Set it up again to generate a new key and codes. Keep spare codes for this step. There is no email reset or permanent fallback password.

### Sessions and limits

Use the sign-out icon beside **Settings** or select **Settings → Security → Sign out**. Signing out revokes that browser session and closes its live feeds. Other browser sessions stay signed in. Changing the password or enabling or disabling 2FA revokes all other sessions. Signing out leaves agent jobs running. Use **Pause** or **Stop** when you want to control a build.

| Limit | Behavior |
| --- | --- |
| Failed credentials | Five failed attempts across password and second-factor checks in a rolling five-minute window trigger a cooldown. Restarting the server does not clear the failures. Full successful authentication resets the count. |
| Request volume | The local workspace shares a rolling limit of 300 API and preview requests per minute. Authentication changes have an additional 30-per-minute limit. Sign-out has its own 30-per-minute allowance. Throttled requests receive HTTP 429 and `Retry-After`. |
| Session duration | First password setup and sign-in challenges last five minutes. Full sessions expire after 12 hours. An unexpired session can survive a restart at the same address. |

## Try the demo

A fresh workspace uses three offline agents by default. You can try them without a provider API key, CLI, container runtime or shell approval.

1. Choose **Habit tracker**, **Notes app**, or **Expense tracker** and send the suggested brief. The mock provider also has a task-list template. It produces working example files using the same tools as real providers. The demo uses scripted replies and templates. Configure a real Coordinator and workers for arbitrary requests.
2. Ask **How is progress?** during the build. Open **Task board** to see the status, owner, dependencies, contract, progress, checks, and retry controls. Select any teammate under **Your team** for live logs and usage.
3. Open **Exploration graph**. Drag to pan, scroll or pinch to zoom, click the minimap to move, and use the fit button to see the full run. Select a build or inspect an agent, file, task, or check by clicking its node. The graph shows the team before the first request.
4. In **Project**, inspect source and diffs, try **Preview**, or download a ZIP. To try the exported mock app with its API, extract the archive and run `node app.mjs` inside it. Visit [http://127.0.0.1:4040](http://127.0.0.1:4040). The demo API keeps data in memory.
5. To exercise approval, try **Build a habit tracker and run tests**. The mock requests `node --check app.mjs`. Reject it to see the failure, open the task, and retry. Read the [Linux sandbox requirements](#isolation-and-limitations) before approving a command.

![The exploration graph connects the habit tracker request to its API contract, workers, files and checks.](graph.png)

Click or tap the robot on the welcome screen to pause or resume its animation. Relay remembers the choice in your browser and respects your device’s reduced-motion preference.

## Chats and direct assignments

Your existing conversation and files open in the first chat. **New chat** starts a separate project using the same team. Use the pencil to rename any chat. After four chats, use **Show all chats** or **Search chats**. Each chat has its own URL. You can bookmark one, open it in a second tab, or navigate with Back and Forward.

- Work continues when you switch chats. The sidebar flags running agents, pending decisions, pauses, and failures. Open the matching chat to review a command. Each chat has its own task numbers, project files, attachments, graph, messages, logs, approvals, worker availability, and pause and stop controls.
- A chat keeps its unsent text and staged attachments in the signed-in tab while switching. Reloading or signing out clears unsent drafts. Submitted messages and task checkpoints persist on disk.
- Provider settings, agents, limits, automatic repair, skills, MCP connections, sign-in, and request analytics are shared. The sidebar token and cost figures reflect the selected chat. The same worker can make concurrent provider calls across chats. Each assignment uses its own budget.
- Choose **New task** to assign work to a worker directly. Set a title and owner. Optionally add a brief, an API contract and any earlier tasks in that chat as prerequisites. The task waits for all prerequisites to pass verification before implementation. Relay records the assignment in chat without asking the Coordinator to plan it. A mock worker creates a separate report file for a direct assignment.
- **Project → Download** exports the selected project's verified files. Database backups cover every chat. Finish or stop active work in all chats before a database transfer. A portable import replaces the full workspace.

## Language

Use the globe in the top bar or the selector in **Settings** to choose English, Bahasa Indonesia, ไทย (Thai), 简体中文 (Simplified Chinese), Français (French), or Bahasa Melayu (Malay). On first use Relay follows the first supported browser language and falls back to English. Your selection is saved in this browser. Times and numbers follow the selected locale. Costs stay in USD.

Switching languages preserves the current view, draft, history, custom roles, and project files. New chat messages carry their locale through the Coordinator, worker tasks and retries. Connected models are instructed to answer in the language of your message and use the selected locale when the language is unclear. Actual language support depends on the model.

The mock team supports all six interface languages, including the sample briefs and generated apps. Try asking about progress while a build is running. The existing build keeps the language of the original request. English mode also recognizes common non-English requests, including basic Spanish greetings and build requests. Original model output, user text, shell commands and external diagnostics are preserved.

## Files, photos and voice notes

Use the paperclip for files or the photo button for pictures. You can also drop files on the composer or paste a screenshot. Select a thumbnail to enlarge it, or use the remove button before sending. A caption is optional. Each message accepts up to six files, 8 MiB per file and 12 MiB total.

Select the microphone and grant browser access to record up to 90 seconds. Stop to review, play, remove or send your voice note. The trash button cancels the recording. You can also attach a short audio file that your browser can decode. Relay converts voice notes to 16 kHz mono WAV for playback and model input. Recording requires microphone access on localhost in a browser with MediaRecorder and Web Audio support.

**Transcribe** opens a separate confirmation dialog. Choose an existing OpenAI-compatible or local agent and a transcription model available at its endpoint. Relay sends only the audio and model name to the selected provider’s `/v1/audio/transcriptions` endpoint using that agent’s saved connection. The editable transcript goes into the draft. The original audio stays in local chat when sent and is excluded from the Coordinator request. Remove the recording before sending to keep just the text. This optional provider call can incur charges outside task budgets and token usage.

| Attachment | What the Coordinator can receive |
| --- | --- |
| Text, code, Markdown, CSV, JSON | UTF-8 excerpts, with a total allowance of 48,000 characters split among the attachments |
| ZIP and DOCX | Bounded in-memory previews of readable source files or main document text. Hidden files, likely credential filenames and nested archives are skipped. |
| JPEG, PNG, WebP, GIF | Image content on compatible OpenAI, Anthropic, Gemini, OpenRouter, Ollama and local models |
| PDF | Document content on compatible OpenAI and Anthropic models |
| Voice note | WAV input on compatible Chat Completions and local models, or editable text via **Transcribe** |
| Other binary files | File details only |

The mock provider lets you try uploads, previews, playback and downloads offline. It cannot interpret images, audio or documents. CLI agents can use text excerpts. Model capabilities and provider file limits vary. If a provider rejects an attachment, send a transcript or description instead.

**Sharing and storage.** Review attachments for secrets before sending. Clear **Share contents with the Coordinator** to keep contents local and pass file details only. This setting does not remove text already in your draft. Attachment contents are supplied only to the Coordinator for that message. It can include relevant details in task descriptions and replies. Attachment bytes are stored in the local SQLite database, separate from the key vault. The chat can download them again after restart. They are excluded from worker folders, board event payloads and project ZIP exports. Keep your data directory private.

## Models and roles

Under **Settings**, edit an agent, select its provider, and enter a model identifier. **Test connection** calls the chosen model with a short prompt and no tools. A paid endpoint may charge for it. Save to use the connection. Changing the provider or base URL clears the old key. Keep secrets in the key field only. Endpoints receive prompts and may receive project content.

| Provider | Connection |
| --- | --- |
| Mock | Local template generator with zero billable usage |
| OpenAI compatible | Chat Completions with function tools. Default base URL is `https://api.openai.com/v1`. Select a model that supports this endpoint and tools. |
| OpenAI Responses | Uses `https://api.openai.com/v1/responses` with function tools and `store: false`. Each turn includes its own context. |
| Anthropic | Messages with tool schemas. Default base URL is `https://api.anthropic.com/v1`. |
| DeepSeek, Gemini, OpenRouter | Chat Completions presets for `https://api.deepseek.com/v1`, `https://generativelanguage.googleapis.com/v1beta/openai` and `https://openrouter.ai/api/v1`. |
| [9Router](#9router) | Share one gateway connection across selected agents. Pick a different model or combo for each. |
| Ollama | Local Chat Completions preset for `http://127.0.0.1:11434/v1`. Start Ollama and install the model first. |
| Local model | OpenAI-compatible server, default `http://127.0.0.1:11434/v1`. Install and serve your model separately. If native tools are rejected with 400, 422, or 501, Relay retries with JSON tool instructions. |
| Codex CLI and Claude Code | Restricted non-interactive sessions using the official CLI’s own sign-in and Relay MCP tools. |
| Custom command | Register a trusted ACP stdio agent or a non-interactive program in the local configuration. |

For API providers a custom base can end at the origin, at `/v1` or `/v1beta/openai`, or at the full endpoint matching the selected provider (`/chat/completions`, `/responses` or `/messages`). Authenticated remote URLs require HTTPS. Redirects are rejected. Relay implements [OpenAI function calling](https://developers.openai.com/api/docs/guides/function-calling) and [Anthropic tool use](https://platform.claude.com/docs/en/agents-and-tools/tool-use/define-tools) directly.

Read [CLI.md](../CLI.md) for ACP configuration, CLI versions, limitations, and the trust boundary. Prefer an ACP entry for an installed agent that exposes ACP. The built-in Codex and Claude adapters use their native non-interactive interfaces. The server has no subscription login flow. Never put an account token in Relay.

**Agent A** always coordinates. Its model receives the conversation, task summary, messages, and an instruction to respond in the user’s language. **B** and **C** start as frontend and backend developers. Add worker roles in Settings with any names and descriptions. IDs continue with D through Z, AA, AB, and so on. There is no configured agent-count cap. Available memory, model capacity, and provider quotas still apply. Finish an agent’s outstanding tasks before removing it. A project uses one shared board and one conversation.

### 9Router

Relay checks the machine running the Relay server. **Local CLI** looks for the 9Router npm package in the working directory and on the server’s executable search path. **Local service** checks the health response and web manifest at `127.0.0.1:20128`. Relay never executes the detected CLI, reads its account files or sends a model prompt during detection. These checks identify likely installations. They cannot establish software authenticity or account health.

If either check finds 9Router, a prompt appears in Chat. Choose **No thanks** to remember your choice and stop automatic checks. In **Settings → 9Router**, use **Turn off detection** to opt out without waiting for a prompt, or **Check again** for a one-time check. You can always open setup manually.

![Example of the 9Router setup panel with a local CLI and a running service](9router-setup.png)

1. Start [9Router](https://github.com/decolua/9router#readme) separately. Configure providers and any combos in its dashboard. A Docker deployment may have a running service with no visible local CLI. When the Relay server runs in a container, loopback refers to that container.
2. Choose **Set up 9Router**. Use `http://127.0.0.1:20128/v1` or enter your own trusted gateway URL. Remote URLs require HTTPS. Enter a **9Router API key** if your gateway requires one. Keep provider secrets, dashboard passwords and subscription credentials in their original tools.
3. Select **Connect 9Router** to load `GET /v1/models`. Relay stores a local copy of the chat catalog and encrypts the shared key in the workspace vault. This step leaves your team unchanged. If there are no chat models, enable a provider and try again.
4. Open **Search models and combos**. Filter by provider or search by ID. The catalog shows tool and vision support, reasoning levels and token limits when a route reports them. Choose a route with tool support for agent work. For combos, check that the members can handle the same tools and attachments.
5. Choose an agent, select its route or enter the exact model ID manually, then use **Test connection** and **Save changes**. The test sends a short prompt and may incur a charge. A successful catalog load alone cannot confirm inference access. Saving a change away from a previous API provider removes that agent’s old key. Repeat only for the agents you want to use 9Router.

For example, assign Atlas to a combo named `relay-team`, use `lab/dev` for Nova, and leave Finn on a direct provider. Those IDs are examples. Use the names in your own catalog.

![Example catalog with a direct model and a combo from a local test gateway](9router-catalog.png)

**Model and route limits.** If a route differs from a known model, Relay shows both rows. The model row uses a bundled [models.dev](https://models.dev/) reference. The route row shows the values reported for that particular 9Router ID. For example, a model may support over a million tokens while one gateway route reports 272,000. A warning identifies possible generic gateway defaults. A missing value is unknown. Combos keep their own limits. Relay never expands an output budget based on a reference value. Maintainers can regenerate the local table using the command in [refresh-model-limits.mjs](../providers/refresh-model-limits.mjs).

**NVIDIA NIM.** Choose the catalog ID in Settings. For native NVIDIA models, 9Router 0.6.x can shorten the vendor path in its model list. Relay restores that path in the outgoing payload and retains the catalog ID in settings and analytics. Nested IDs such as `nvidia/qwen/qwen4-35b-a3b` already include a vendor.

**Routing and usage.** Relay sends [OpenAI-compatible requests](https://github.com/decolua/9router/blob/master/gitbook/content/en/integration/other-tools.md) to `/v1/chat/completions` and requests a single JSON response. The engine applies the catalog’s reported output cap alongside each task’s budget. Leave reasoning at the provider default if the route’s accepted options are unclear. 9Router handles upstream account selection, fallback rules and routing. **Usage & Analytics** shows Relay’s requests by configured model or combo. Use the 9Router dashboard for individual upstream accounts, quotas and routing history. Enter per-agent prices in Relay if you want cost estimates.

**Changes and recovery.** Use **Refresh models** after changing the gateway catalog. An unsuccessful refresh keeps the previous catalog. Editing the shared connection affects every linked agent. Wait for running work to finish and enter a new key when switching endpoints. **Disconnect** forgets the key and catalog, stops automatic detection and retains linked agents’ model choices. Reconnect or choose another provider for those agents before continuing work. Portable database transfers also require reconnection. Local recovery snapshots retain the encrypted connection.

## Reasoning per agent

For the Coordinator, select **Reasoning** beside the chat model. Look for the brain icon on a narrow screen. For any teammate, edit the agent in **Settings**. The mock provider has no thinking controls. Use **Configure provider** to switch to a model first.

Choose a method and level, then save while the agent is idle. Each agent keeps its own setting across restarts. **Reset to default** removes the override and lets the provider decide. Changing providers clears the previous reasoning selection. Existing agents start with their provider defaults.

| Connection | What you can choose |
| --- | --- |
| [OpenAI](https://developers.openai.com/api/docs/guides/reasoning) | Off, Minimal, Low, Medium, High, Extra high or Max. Responses sends `reasoning.effort`. Chat Completions sends `reasoning_effort`. Try Responses if a model rejects Max on Chat Completions. |
| [Anthropic](https://platform.claude.com/docs/en/build-with-claude/effort) | **Adaptive** lets Claude decide when to think, with optional effort. **Effort only** changes the effort while leaving the thinking mode alone. **Off** requests disabled thinking. For models that accept [manual thinking](https://platform.claude.com/docs/en/build-with-claude/extended-thinking), Relay allows a budget of 1,024–32,000 tokens. |
| [DeepSeek](https://api-docs.deepseek.com/guides/thinking_mode/) | Switch thinking on or off, or enable it with Low, High or Max effort. |
| [Gemini](https://ai.google.dev/gemini-api/docs/openai) and [Ollama](https://docs.ollama.com/api/openai-compatibility) | Choose the effort for the OpenAI-compatible endpoint. |
| [OpenRouter](https://openrouter.ai/docs/guides/best-practices/reasoning-tokens) | Choose an effort for the routed model through `reasoning.effort`. |
| OpenAI compatible and Local model | The **Reasoning method** menu also supports the formats above for Chat Completions and the [Qwen](https://huggingface.co/Qwen/Qwen3-8B) / vLLM `enable_thinking` switch. The format controls the request fields. Your connection stays the same. |
| CLI agents | Effort passes through the installed CLI, ACP session settings or a custom program’s environment. See [CLI.md](../CLI.md). |

The menus list choices for the provider. Individual models and CLI versions can support a smaller set. Use **Test connection** in Settings to try the selected options before saving. Some compatible servers ignore unknown fields even when a request succeeds. Higher effort can increase latency and cost. Relay reserves output space for thinking and rejects a manual budget that exceeds the remaining task allowance at the configured rates.

## How builds run

- Normal messages queue for the Coordinator in the selected chat. Independent chats can receive replies at the same time. Worker approvals, blocked tasks, and paused dispatch do not hold up that queue. A plan is checked for valid owners, dependency references, and cycles before insertion.
- Each assignment reviews the same API contract in a tool-free turn. All assignments must agree before implementation. A disagreement fails that assignment and holds its peers. Inspect the reason and retry, or ask the Coordinator for a new plan with a revised contract. A retry uses the original contract.
- Ready tasks with different owners run concurrently. Each owner runs one implementation at a time per chat. The first chat uses `.relay/workspaces/<agent>/<task>`. Additional chats use `.relay/workspaces/chats/<chat>/<agent>/<task>`. A task cannot publish over another worker’s concurrent edits to the same path. Retry a conflict to rebuild from the newest project.
- Agents send messages, read inboxes, post notes and ask for a direct reply with `ask_help`. Advice runs as one tool-free consultation. The helper records its usage and the requester pays from its task budget.
- `finish` triggers independent checks. Acorn parses JavaScript and the output of in-memory TypeScript and JSX transpilation. This checks syntax without executing project code. It does not perform a full type check. JSON is parsed. HTML includes inline script and style checks. CSS, SVG, Markdown and text have structural tests. Every changed file without a built-in check requires an approved build or test on the submitted snapshot, even when other files pass. Empty submissions and failed checks cannot publish. Verification does not guarantee runtime correctness. Ask for behavioral tests when needed.
- For additional checks, a worker can request `run_tests`. Only approve a command that actually builds or tests the submitted code. A successful exit applies to that snapshot. Later edits invalidate it. A routine `shell` command never supplies test evidence. Unsupported source languages such as Python require an approved build or test. Even reviewer tasks need a verifiable change, such as a report.
- **Pause** stops new worker steps at the next boundary. A running request or approved command may finish. **Stop** cancels unfinished tasks. **Retry** starts a failed task again with fresh attempt limits and the last error in context. Previously merged results stay available.
- Settings default to 30 steps and USD 2 per task attempt or Coordinator request. A model turn and each tool call count separately. Enter input and output prices **per million tokens** to track cost. Missing prices default to zero. Reported usage is preferred and missing token counts are estimated. API adapters reserve input and cap output against configured rates. Checks occur between steps. Provider-internal work, failed calls, retries after interruption, and delayed usage reports can incur charges that exceed the estimate. Set provider-side spending controls for a hard billing limit.

## Team messages

Agents can communicate directly. In the sidebar, open **Team messages** to see updates as they happen. The link under a build in Chat opens the same view filtered to that build. Choose an agent to see messages they sent or received. Select a task ID to inspect the assignment, contract and checks. If you scroll up, incoming messages leave your place intact. **Jump to latest** resumes following the conversation.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="team-dark.png">
  <img src="team.png" width="100%" alt="Nova asks Finn how to save edits. Finn explains the API and Relay links the verified backend file to the integration task.">
</picture>

### Try it without API keys

1. With the default mock team, send **Build a habit tracker with blue accents.**
2. Open **Team messages**. Nova asks whether to submit one changed item or the entire list. Finn explains the GET and PUT endpoints. Nova compares the client request with Finn’s reply before submitting the file.
3. After the backend passes verification, Relay lists its files for the integration task. Open **T2** to see the source task or **T3** to see the integration work.
4. Ask Atlas **What are the agents discussing?** The mock shows the latest exchanges. Connected models can summarize the recent conversation using their own words.

The mock example is scripted. A connected provider chooses when to message or ask for help. Automatic handoffs and failure notices come from Relay itself.

| Event | What happens without user intervention |
| --- | --- |
| Team update | An agent sends a note to another agent’s inbox. It is available on their next relevant turn. Sending a note does not start an idle model. |
| Help request and advice | The requester gets one read-only turn from a teammate. The teammate receives the question, task context, API contract and board summary. It cannot use Relay tools during this turn. The requester’s task pays for the consultation, and the helper’s usage counter records it. |
| Help unavailable | When a helper is disabled, times out, or cannot provide an answer, the requester can continue independently. A budget overrun stops the requesting task. |
| Task handoff | When a dependent worker starts, Relay sends the verified prerequisite’s completion note and up to 12 changed filenames. A worker taking over a task gets the relevant handoffs. No model call is needed for delivery. |
| Task failed | Relay records a failure notice for Atlas. The Coordinator can explain the blocker in chat. You can also use the [recovery controls](#recover-a-stalled-build) directly. |

Team messages are saved in the local workspace and included in encrypted transfers. Workers receive messages for their own build and verified handoffs from explicit dependencies in the same chat. The Coordinator receives up to 12 recent team messages, truncated to 600 characters each, plus its own inbox. If you use different providers, information shared between agents can reach each recipient’s provider. Keep secrets out of messages and project files.

### Automatic repair

**Team messages → Automatic repair** is off by default because extra model calls can incur charges. Turn it on to let a worker correct a draft once per task attempt after an eligible built-in check fails. This setting persists across restarts. It is not enabled by importing a portable backup.

Relay keeps the draft private, retains the current attempt and checks the remaining step and cost limits. If there is room for an extra consultation, it asks an eligible teammate assigned to the same build for read-only advice, preferring a reviewer or tester. The owner gets the diagnostic and any advice. It must submit corrected files and pass verification before dependent work can use them. If the second check fails, the task stays failed and Relay alerts the Coordinator.

Automatic repair does not address billing errors, provider outages, file conflicts, empty submissions or missing external tests. It skips work that has already received command or external tool approval. The owner still reviews shell commands, external tool calls and proposed management changes.

<details>
<summary>Team messages on a phone</summary>
<p align="center"><img src="team-mobile.png" width="310" alt="A help request, its answer and a verified handoff in the mobile team view"></p>
</details>

## Recover a stalled build

Open **Task board** and select the task. The dialog shows the last progress note, failure details, dependencies, checks, attempt number and budget. The workspace also flags failed and held work. Choose the smallest action that solves the problem.

| Symptom | What to do |
| --- | --- |
| A worker reaches the step limit | Choose **Review task limits**. Raise **Max steps** and save, then reopen the task and choose **Continue draft** if available. |
| A model or connection test times out | Inspect the provider’s request log before retrying. The original call may have completed upstream. Adjust the HTTP timeouts in **Settings → Task limits**. |
| An API is temporarily busy | Wait for the scheduled retry shown on the task. The Coordinator stays available. |
| A worker freezes or its CLI exits | For active work, open **Agents**, select the worker and choose **Restart agent**. If the task has already failed, open the task and choose **Retry task** or **Reassign**. |
| An agent has no credits or its model is unavailable | Disable that worker in **Agents**. Reassign its unfinished tasks, or edit the connection, test it and enable the worker. Failed tasks still require an explicit retry. |
| You need to stop one assignment without stopping the team | Choose **Withdraw task**. It appears under **Blocked** with an **On hold** label. **Resume task** starts a fresh attempt. **Reassign** starts with a different worker. |
| A task is blocked | Open its prerequisites. A failed or missing contract review can also hold the build. A retry uses the same contract. Ask for a new plan if the contract itself is wrong. |
| A command or external tool was interrupted | Check what actually happened before retrying. Relay cannot undo an external change or determine whether a remote service completed it. |
| The Coordinator fails | Its error message links to **Agent settings**. Check the connection and the existing task board before resending the request. You can still operate the worker and task controls directly. |
| The Relay server stops | Run `npm start` again with the same data directory. Relay reopens its saved checkpoint. An interrupted model call may incur another charge. If the workspace cannot open, follow [local recovery](../UPGRADING.md#recover-a-local-snapshot). |

![Moving an on-hold task from Nova to Finn in the task board](reassign.png)

**What a restart does.** Workers run on demand. Restarting a worker cancels its current attempt and schedules a new one. Relay cannot start an independent model service or sign a CLI back in. Disabling a worker stops its running task and prevents new assignments. Turning it back on releases ordinary queued work. Held and failed tasks stay stopped. If the agent had already been allowed to run a command or external tool, check its effect before retrying.

**Step limits and drafts.** Each model turn and each tool call uses one step. Approving a request does not reset the counter. Relay includes the remaining steps in model requests and avoids suggesting repeated polls for information already supplied. **Continue draft** preserves the attempt, files, cost, steps and unstarted calls when work stopped at a step boundary with a valid local draft. Raising a limit alone does not restart a failed job. An interrupted command or a portable import without a private draft requires a fresh attempt.

**Rejecting a command.** Relay records the denial, cancels the remaining calls in that batch and lets the worker revise its approach within the remaining budget. The same command cannot run again in that attempt. Rejecting a test never counts as verification. A project requiring an external test must still pass an approved one.

**Timeouts.** HTTP chat, contract and worker turns default to 600 seconds per request. HTTP connection tests default to 120 seconds and can be canceled. Choose 5–1,800 seconds for each in **Settings → Task limits**. For a new workspace use `modelTimeout` and `testTimeout` in the configuration file. Changes apply to new requests. Separate limits apply to CLI agents, helper consultations and shell commands. Gateways can enforce shorter timeouts. Connection tests may incur charges, including when canceled.

**What survives.** Task IDs, progress, contracts, dependencies, verified files and usage history remain. Retry, resume, handoff and restart begin from the latest verified project with a new attempt budget. Unpublished drafts and old approval requests are discarded. Late responses cannot publish over a replacement attempt. **Pause** instead if you want to keep work in progress. Approved commands can finish while paused.

**Automatic retry.** A worker's model or contract call can retry once per attempt on an explicit HTTP 408, 429, 502, 503 or 504. Relay waits three seconds by default and honors supported `Retry-After` values with a minimum delay of one second. A requested wait over five minutes needs manual review. The retry uses the remaining steps and budget. The deadline persists across restarts. Recognized billing or credential problems, unresolved verification failures, CLI failures, connection loss, ambiguous timeouts and work following an approved tool call require review. There is no automatic provider switch.

### Ask the Coordinator for help

You can ask the Coordinator to propose a change while other agents work. Select **Review request**, check the target and consequences, then choose **Approve** or **Reject**. The request remains separate from shell and external tool permissions. The Coordinator cannot approve its own proposal, disable itself or reopen verified work.

| Example in mock chat | Requested change |
| --- | --- |
| `/agent off B` or `/agent on B` | Disable or enable Nova. |
| `/agent restart B` | Restart an active or scheduled retry attempt. |
| `/task withdraw T1` | Put T1 on hold. |
| `/task retry T1` | Retry a failed task or release a hold. |
| `/task reassign T1 C` | Move unfinished work to Finn. |
| `/task add T1 C Write a review` | Add a follow-up that depends on T1 and inherits its contract. |

The mock understands these commands and simple English requests such as “Reassign T1 to Finn.” With a connected model, Relay supplies the management tools and the model decides how to interpret your message. Direct controls remain available without a functioning Coordinator. A follow-up added from the board has its own title, instructions and owner. In the mock, it writes a separate report. Requests for brand-new builds still use normal planning.

<details>
<summary>Review a proposed worker change on mobile</summary>
<p align="center"><img src="worker-approval.png" width="300" alt="Coordinator request to disable Nova, with Reject and Approve buttons"></p>
</details>

## Skills and external MCP tools

Type `/` in chat to see the shortcuts, or open **Settings → Skills & MCP**. Relay stores the library and access choices in this workspace. Newly imported skills and newly connected servers start **off**. Expand an entry, inspect its contents, choose the agents that may use it and switch it on. **All agents** includes agents added later. Disabling an entry prevents future lookups. It cannot remove text already sent to a model or copied into chat, task history or files.

### Import a skill

1. Enter `/skill` in chat. Choose [examples/review/SKILL.md](../examples/review/SKILL.md), drop a ZIP or select **Paste SKILL.md**.
2. Click **Import skill**. Check **Instructions** and any reference files. For this example, leave **All agents** selected and turn the skill on.
3. Click **Use skill** and add a request. For example, send `/skill review Build a keyboard-accessible notes app`. The selected instructions accompany this request and its worker tasks wherever access allows. Enabled skills can also be discovered by agents during ordinary requests.

The mock provider can display the imported instructions when you send `/skill review` alone with access for Atlas. It uses fixed templates for builds. Connect a capable model to interpret arbitrary guidance.

![Skill instructions and agent access in Relay](skills.png)

Relay reads a text-only subset of the [Agent Skills format](https://agentskills.io/specification). Use UTF-8 Markdown with a YAML header between `---` lines, a `name` of up to 64 lowercase letters, digits or single interior hyphens, a `description` of up to 1,024 characters, and a nonempty instruction body. Optional metadata grants no permissions. A document can be up to 64 KiB. A ZIP must contain exactly one `SKILL.md`, at its root or inside a single enclosing folder. Limits are 1 MiB compressed, 256 KiB expanded and 128 entries. Relay reads text references such as Markdown, TXT, JSON, YAML and CSV in memory. It skips executable scripts and binary assets. Unsafe paths, links and credential filenames are rejected. Review content before enabling it, as imported instructions may influence model behavior.

### Try a local MCP tool without a model account

1. Keep Relay running. In another terminal at the repository root, run `npm run example:mcp`. This starts a read-only [word counter](../examples/text-server.mjs) on loopback.
2. Enter `/mcp` in chat. Use the name `words` and URL `http://127.0.0.1:4318/mcp`. Leave the token blank and choose **Connect server**. This contacts the endpoint to discover its tools.
3. Review `word_count`, allow Atlas, and turn on the server. **Use tool** inserts the command. Send `/mcp words word_count {"text":"Hello Relay"}`.
4. Check the destination, tool and JSON arguments. **Approve** returns `{"words":2,"characters":11}`. **Reject** cancels the request before the external call. Stop the example server with Ctrl+C when finished.

A direct `/mcp` command uses the Coordinator's permissions and bypasses the model. It accepts a JSON object and no attachments. The request and response remain in local chat and are omitted from subsequent model chat context. Agents can also request external tools during their work. Their tool results enter their model history. **Every external tool call requires a separate approval**, including calls from CLI agents. Read the arguments carefully, especially if a tool can modify data, spend money or send information elsewhere. A server change invalidates pending approvals. Refreshing the catalog switches the server off for review. After a restart an undecided request can still be reviewed, while an interrupted approved call is flagged for inspection and never automatically reissued.

![Local MCP server with the word counter schema](mcp.png)

### Connect your own servers

Relay implements [MCP tool listing and calls](https://modelcontextprotocol.io/specification/2025-11-25/server/tools) over [Streamable HTTP and stdio](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports). HTTP supports JSON or SSE responses, HTTPS endpoints and loopback HTTP. Enter a bearer token in the dedicated field if required. The local vault encrypts it and the UI receives only a saved-token indicator. Keep secrets out of URLs, tool arguments, skills and chat. Use a URL without embedded credentials, query string or fragment. Calls have a 30-second timeout. Relay consumes text and structured JSON results. Legacy standalone SSE endpoints, OAuth sign-in, prompt and resource browsing, and server-initiated model calls are outside this client.

For local stdio, install a trusted server separately. Define it in the `mcpServers` object of your private `relay.config.json`. For the bundled example, replace the script path below with the absolute path on your computer.

```json
{
  "mcpServers": {
    "local-words": {
      "command": "node",
      "args": ["/absolute/path/to/relay/examples/text-server.mjs", "--stdio"]
    }
  }
}
```

Restart Relay, open `/mcp`, expand **local-words**, select **Refresh tools** and enable access. You can now send `/mcp local-words word_count {"text":"Hello Relay"}` without the HTTP example running. Configuration changes require a restart. Remove a configuration-managed server by deleting its entry and restarting.

**Trust boundary.** The browser and agents cannot register local programs. A configured stdio executable runs as the Relay account, outside the shell sandbox, even during discovery. Relay starts it directly in a temporary folder with a minimal environment. Use absolute script paths and trusted executables. Optional `env` values and any credentials in a configuration file are plaintext on disk. Protect that file, keep it out of version control and use the UI vault for HTTP tokens. External servers have their own permissions and charges. Approving a tool may disclose its arguments to the server. Never attach a general shell or unrestricted filesystem server to an untrusted workflow.

## Usage and analytics

Open **Usage & Analytics** near the bottom of the sidebar. The sidebar numbers are lifetime agent totals. The dashboard uses individual requests recorded since analytics became available in your workspace. Older aggregate counters stay intact. Relay cannot infer the dates, models or cache hits behind those older counts.

- **Overview** opens on the last seven calendar days. Switch to today, the rolling last 24 hours, 7, 30 or 60 calendar days, or all history. Calendar boundaries follow the computer running Relay. Longer histories use monthly chart points.
- The network shows the configured team and providers used during the period. Green indicates current activity, red a provider whose latest call failed, and gray idle. Drag to pan or use the zoom and fit controls. Select a provider or agent to see its requests.
- Select a recent request to inspect its model, provider, agent, purpose, completion time, status, latency, token counts and estimated cost. **Details** filters both the history and summary cards by provider, model, agent and outcome. The history has 25 rows per page.
- Switch the timeline between **Tokens**, **Requests** and **Cost**. Compare provider and model rankings, then group the sortable table by model, provider or agent. Select a group to inspect its underlying requests.

These screenshots use a separate sample database. New workspaces have no sample requests. For a quick check without API keys, run the mock habit tracker. The dashboard shows request activity and zero billable tokens.

![Dashboard with sample traffic, provider network and recent requests](analytics.png)

![Sample time series, provider comparison and model rankings](charts.png)

**What counts.** One request is one adapter invocation, including contract reviews, help, retries and connection tests. A CLI can perform several internal calls in one invocation. The log includes failed and canceled calls. A call without a usable response can have zero recorded usage even if the provider charged for it. Connection tests stay outside agent and task budgets. Manual voice transcription is separate.

**How totals work.** Input contains cached reads. Total tokens are input plus output. A dash means the adapter did not supply a value. When only some calls report cache hits, the card indicates coverage. Relay estimates missing token counts from text. Costs use reported charges when available or the input and output prices set at the time of the request. The configured input price covers cached input too. At zero rates, calls without reported charges show zero cost. A single reported charge may have no input/output split. Use provider invoices for billing.

**Privacy.** History stays in the workspace SQLite database across restarts. It records request metadata and numbers, excluding prompts, responses, files, API keys and endpoint URLs. It is served through the authenticated `/api/analytics` route and excluded from generated project ZIPs. Keep model and agent labels free of secrets.

## Software updates and database backups

Use **Settings → Software updates** to check a public GitHub repository. Set `updateRepository` in the private configuration file to trust a publisher for installation. For new releases, `npm run release` builds the source archive to attach to a GitHub release.

Use **Settings → Database & backups** to create a local recovery snapshot or transfer workspace data with an encrypted export and a preview before import. Portable transfers exclude credentials and replace destination data. Upgrading automatically snapshots existing data and migrates the SQLite schema. Existing unversioned configuration files are still accepted.

See [Update, publish, transfer and recover Relay](../UPGRADING.md) for exact steps, compatibility and rollback.

## Storage and configuration

The [Node SQLite driver](https://nodejs.org/api/sqlite.html) stores a workspace checkpoint for all chats, including the project, previous file versions, jobs, messages, usage, approvals and queued calls. Run one server per data directory. A restart restores pending work, retries interrupted model turns within the remaining budget, and presents pending approvals again. An interrupted approved command fails for manual retry. A remote request may have already been billed. The live log keeps the most recent 1,000 entries and each task keeps up to 100 progress notes. Diffs compare each file with its preceding committed version.

| Setting | Default | Purpose |
| --- | --- | --- |
| `PORT` | `4317` | Local HTTP port. Use `0` for an available port printed at startup. |
| `RELAY_DATA` | `.relay` | State, key file, and work folders. Choose a fresh directory to start a separate project. |
| `RELAY_CONFIG` | `relay.config.json` | Optional local JSON configuration |

To start with a fourth agent, copy [relay.config.example.json](../relay.config.example.json) to `relay.config.json` before the first startup. Agent and budget settings seed a new database only. Use the UI to change them later. Relay loads the command registry and configured MCP servers on each startup. Stop the server before backing up the **whole** data directory. Keep the backup private.

## Isolation and limitations

Relay is for one local workspace owner. It binds to IPv4 loopback, checks Host and Origin, requires a custom header on browser mutations, and scopes MCP access to a separate short-lived turn token. Keep this HTTP service on a trusted computer. Local programs and other servers on the same hostname are inside the trust boundary. Browser cookies are shared across ports on a host. Avoid running untrusted services there. Do not expose Relay through a public proxy.

- Relay stores a salted [scrypt password hash](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) with N = 131072, r = 8 and p = 1. The minimum is 8 characters with or without 2FA. Each password operation uses approximately 128 MiB of working memory. Relay serializes credential updates.
- [TOTP](https://www.rfc-editor.org/rfc/rfc6238.html) uses six digits and 30-second steps. Relay tolerates one step of clock drift in either direction and rejects reuse. The setup secret is encrypted with the local vault key. Only hashes of the [single-use recovery codes](https://cheatsheetseries.owasp.org/cheatsheets/Multifactor_Authentication_Cheat_Sheet.html) and session tokens are stored. The browser gets an [HttpOnly, SameSite=Strict cookie](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html). Keep your data directory private.

- API keys are encrypted with [AES-256-GCM](https://nodejs.org/api/crypto.html) in a separate SQLite table. The master key is a private local file alongside the database. Browser state contains only a saved-key flag. Provider errors are sanitized. The vault is excluded from prompts, CLI environments and sandbox mounts. Anyone with the data directory and key file can recover the secrets.
- Each model-generated shell or test command requires an individual decision. The runner requires Linux, merged `/usr`, unprivileged user namespaces, `/usr/bin/prlimit` and [Bubblewrap](https://github.com/containers/bubblewrap) at `/usr/bin/bwrap` supporting `--disable-userns` and `--size`. On Debian, the packages are `bubblewrap` and `util-linux`. Missing sandbox support causes failure. There is no unsandboxed fallback.
- A disposable, network-isolated copy is mounted with system tools, Node and an empty environment except for runner defaults. Writes are discarded. Limits include 15 seconds wall time, 10 CPU seconds per process, 64 MiB scratch space, 64 KiB output and a 2 GiB per-process address-space limit. No dependency installation from the network is available inside this sandbox. Custom provider executables remain trusted host programs.
- Projects support up to 512 UTF-8 text files, 512 KiB per file, 8 MiB total. The [sandboxed iframe](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/sandbox) supports HTML with inline code and direct links to local JS, CSS and SVG assets. It has an opaque origin, blocks network fetches and form destinations, and allows JavaScript form handlers. It does not launch a backend, resolve arbitrary module graphs or run a framework dev server. The preview resets on reload. Review downloaded code before running it.

## Repository guide

| Path | Responsibility |
| --- | --- |
| `engine/collaboration.ts`, `web/TeamMessages.tsx` | Handoffs, repair eligibility, helper selection and the team inbox |
| `engine/recovery.ts`, `engine/transient.ts`, `web/Recovery.tsx` | Worker controls, retry classification, handoffs and approval prompts |
| `engine/engine.ts` | Coordinator queue, worker loop, tool execution and state transitions |
| `engine/planning.ts`, `scheduler.ts`, `prompts.ts` | Task graph validation, parallel dispatch and model instructions |
| `engine/database.ts`, `engine/portable.ts` | Schema migrations, local recovery snapshots and encrypted portable database transfers |
| `server/maintenance.ts`, `web/Maintenance.tsx` | Authenticated maintenance actions, release checks and restore preview |
| `server/releases.ts`, `updates.ts`, `launch.ts` | GitHub client, archive verification, staging and launch |
| `server/package.ts`, `recover.ts`, `config.ts` | Source packaging, offline recovery and configuration compatibility |
| `engine/storage.ts`, `types.ts` | SQLite persistence, credential vault and shared contracts |
| `engine/reasoning.ts`, `endpoints.ts` | Shared reasoning choices, validation and provider URLs |
| `engine/ledger.ts`, `engine/analytics.ts`, `server/analytics.ts` | Request accounting, report types, date ranges, grouped totals and paged history |
| `web/analytics/` | Interactive provider network, usage charts, request history and filters |
| `engine/workspace.ts`, `verification.ts`, `sandbox.ts` | File handling, checks and approved command execution |
| `providers/` | Offline, HTTP, CLI and ACP adapters and their registry |
| `protocols/mcp.ts` | Stdio MCP board server and role-specific tool schemas |
| `protocols/client.ts` | Outbound MCP tool discovery and invocation over Streamable HTTP or stdio |
| `engine/extensions.ts`, `skill-import.ts` | Persistent skill and server library, agent access, Markdown and ZIP validation |
| `web/Extensions.tsx`, `web/Chat.tsx` | Library manager, chat commands and tool selection |
| `examples/` | Review skill and a local word-count MCP server |
| `engine/media.ts`, `attachments.ts`, `documents.ts` | Attachment limits, validation and document excerpts |
| `web/Media.tsx`, `attachments.ts`, `voice.ts` | Composer controls, previews, recording and playback |
| `i18n/` | Shared language selection, formatting and common labels |
| `server/` | Local API, server-sent events, static web client and preview |
| `server/auth.ts`, `credentials.ts`, `rate-limit.ts` | Sign-in, session and credential storage, authenticator checks and throttling |
| `web/Auth.tsx`, `session.ts` | Login screens, Security settings, recovery codes and tab synchronization |
| `web/`, `web/graph/` | React screens, interface artwork and interactive graph |
| `tests/` | Engine, providers, protocols, sandbox, graph and HTTP integration tests |

To add a provider, implement `Adapter.run(turn)` from [engine/types.ts](../engine/types.ts), then register the adapter in [providers/registry.ts](../providers/registry.ts). Return assistant text or structured calls and optional input, output and cost. Set `acceptsKey` for an authenticated API. Respect the abort signal, turn budget and role-specific schemas. The engine enforces tool permissions for both API calls and MCP sessions. A bare `npm run --silent mcp` can negotiate and list tools. Only a live agent session has the capability to use the board.

The test suite uses deterministic adapters, local protocol fixtures and temporary databases. It requires no live model account. Sandbox tests report a skip when the OS lacks the required isolation.

[Back to Relay](../README.md) · [Back to the guide index](#relay-user-guide)
