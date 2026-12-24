# OMP for VS Code

Use OMP in VS Code to understand code, run tools, and apply focused modifications in the Sidebar, editor sessions, or `@omp` chat.

Based on [pi-vscode](https://github.com/narumiruna/pi-vscode) by narumiruna (MIT).

**Permission boundary:** Focused edits use a read-only policy to generate proposals and require explicit **Apply**.
Ordinary agent sessions can run tools and change files without **Preview** or **Apply**.
OMP and installed extensions control tool and shell permissions.
Without a permission policy, actions can run without confirmation.

[Requirements](#requirements) · [Install](#install) · [Get started](#get-started) · [Commands](#commands) · [Workflows](#focused-workflows) · [Settings](#settings) · [Troubleshooting](#troubleshooting) · [Security and limits](#security-and-limits)

## Requirements

1. VS Code **1.146.0 or newer**.
2. OMP available on the Extension Host PATH as `omp`, or an explicit `omp.executablePath`.
3. A provider and model configured in OMP's own agent configuration.
4. A trusted, file-backed workspace for process-launching and mutation workflows.

The extension launches OMP directly and does not bundle a model-agent runtime.
On Windows, the extension resolves the standard Bun `omp.cmd` global shim to its `bun.exe` and OMP CLI script automatically.
Use `omp.executablePath` and `omp.executableArgs` only when OMP needs a manual launcher override, such as a Bun executable plus `@oh-my-pi/pi-coding-agent/dist/cli.js`.
Settings changes affect new processes; restart the session or reload the window to use them.

### OMP launcher configuration

Default settings:

```json
"omp.executablePath": "omp",
"omp.executableArgs": []
```

The extension searches `omp` on PATH. On Windows, a standard Bun global `omp.cmd` shim pointing to `node_modules\@oh-my-pi\pi-coding-agent\dist\cli.js` is resolved to the adjacent or PATH `bun.exe` without invoking a shell.
Unverified batch wrappers are rejected. If `omp` is not on VS Code's PATH, set a manual override:

```json
"omp.executablePath": "C:\\Users\\you\\.bun\\bin\\bun.exe",
"omp.executableArgs": [
  "C:\\path\\to\\node_modules\\@oh-my-pi\\pi-coding-agent\\dist\\cli.js"
]
```

OMP providers, credentials, models, MCP servers, extensions, skills, and prompts are managed by OMP itself under its agent directory (default `~/.omp/agent`).
Do not put API keys or tokens in VS Code `omp.*` settings or project files.

## Install

The extension ID is `liyang.omp-vscode`.

1. Uninstall or disable any older agent extension that claims the same commands or settings.
2. Download `omp-vscode.vsix` from [Releases](https://github.com/cannonfodder4/omp-vscode/releases) (or build it yourself), then open the Extensions view, choose **Install from VSIX...**, and select it.
   With the VS Code `code` command, run `code --install-extension omp-vscode.vsix`.
3. Run **Developer: Reload Window** after installation or an update.
4. Open the Command Palette and confirm the **OMP** category, `@omp` chat participant, OMP activity bar icon, and **Output → OMP** log channel are present.

To build locally:

```bash
cd omp-vscode
npm install
npm run compile
npx vsce package --out omp-vscode.vsix
```

## Get started

1. Open your project and run **OMP: Open Sessions** from the Command Palette.
   Choose a saved session or start a new one from the Sessions composer.
2. Choose **Attach** to add context.
   Use **Attach → View attachments** to inspect or redact it.
3. Choose a model and thinking level, enter your request, and send it.

Each user message shows its local time above the message, with a copy button.
Each assistant reply shows its local time, response duration when available, and a copy button below the content.
Each rendered Markdown code block has a copy button fixed at its top-right corner that copies only that block's code text, even during horizontal scrolling.
Copy copies only the message body text (or the code block's code text); Thinking, tool activity, attachments and shell output are not included.

To review changes before applying them, use **OMP: Modify Selection (Preview)** or another editor action.
For slash commands, editor actions, and session switching, see [the user guide](docs/user-guide.md).

### Concurrent Sidebar sessions

Use **OMP: Switch Session** to work in another conversation while a request runs.
Recent Sessions and Switch Session list up to 100 saved conversations for this workspace, newest first by file modification time.
Unnamed session files with no user prompt text and no assistant reply are omitted, and their files stay on disk.
OMP continuation copies linked by `continuationOf` whose titles match are folded into one row (for the open copy or the newest copy), while renamed branches and deliberate forks stay separate; discovery never deletes files.
Other unnamed sessions use their first user prompt as the title, and your currently open conversation stays listed even before it has messages.
Use **More… → 恢复会话** to open a specific JSONL file that the recent list omits.
After a session is deleted to Trash (or permanently after confirmation), best-effort cleanup also removes its sibling artifacts directory and matching `.bak` files.
Editor actions, review, repair, and terminal handoff target the **Primary** Sidebar session, not the selected conversation.
If the active request changes while OMP checks a queued instruction, OMP does not send it to the new request.
If OMP blocks a draft after replacing the session, verify the session and clear the retained text before sending.

**Completed** means the request finished, not that the answer or file changes are correct.

### Concurrent editor sessions

Run **OMP: New Concurrent Session** to work in a separate editor tab.
Concurrent Sidebar and editor sessions share workspace files, OMP configuration, credentials, and storage.
They are not isolated.
Concurrent changes can prevent checkpoint restoration.

If OMP cannot verify cleanup, inspect and stop remaining processes before reloading the window.
After closing a panel and verifying cleanup, resume its saved session through the Sidebar.

## Commands

| Command | Command ID |
| --- | --- |
| OMP: Open Sessions | `omp.openChat` |
| OMP: OMP Settings | `omp.openSettings` |
| OMP: Switch Session | `omp.switchSession` |
| OMP: Previous Session | `omp.previousSession` |
| OMP: Next Session | `omp.nextSession` |
| OMP: New Concurrent Session | `omp.newConcurrentSession` |
| OMP: New Worktree in New Window | `omp.newWorktreeInNewWindow` |
| OMP: Review Changes | `omp.reviewChanges` |
| OMP: Review Staged Changes | `omp.reviewStagedChanges` |
| OMP: Show Review Findings | `omp.showReviewFindings` |
| OMP: Fix Workspace Diagnostics (Preview) | `omp.fixWorkspaceDiagnostics` |
| OMP: Repair Failed Test (Preview) | `omp.repairFailedTest` |
| OMP: Ask Debug Context | `omp.askDebugContext` |
| OMP: Browse Session Tree / Fork / Clone | `omp.browseSessionTree` |
| OMP: Reload OMP Resources | `omp.reloadResources` |
| OMP: Restart OMP (Current Launch Policy) | `omp.restartResources` |
| OMP: Return OMP from Terminal / Recover Ownership | `omp.returnFromTerminal` |

### Sidebar actions and slash commands

The Sidebar **More…** menu provides session management, conversation display, review/repair, background work, and OMP configuration actions.
The Sidebar supports `/new`, `/rewind`, `/resume`, `/model`, `/thinking`, `/settings`, `/session`, `/skills`, `/commands`, `/reconnect`, `/compact`, and `/reload`.
Use `/rewind` in an idle session to select an earlier user message on the active conversation path, rewind the session tree to it, and restore its original request text to the composer.
Messages cut off by a previous rewind stay hidden from the picker; the old conversation path is kept as a branch.
File restoration follows the installed `omp-rewind-files` OMP extension configuration (`~/.omp/agent/extensions/rewind-files.jsonc`); outside a Git workspace or with file rewind off, only the conversation rewinds.
Resuming a JSONL session opens its file picker at `~/.omp/agent/sessions` by default.
**OMP: Open Sessions** restores saved sessions; **OMP: Restart OMP (Current Launch Policy)** restarts the current process while retaining the session.

## Focused workflows

| Task | Entry point |
| --- | --- |
| Review Git changes | **OMP: Review Changes**, then **OMP: Show Review Findings**. |
| Review staged changes | **OMP: Review Staged Changes**, then **OMP: Show Staged Findings**. Review again if Primary restarts. |
| Repair diagnostics | **OMP: Fix Workspace Diagnostics (Preview)**. |
| Repair a failed test | **OMP: Repair Failed Test (Preview)**. |
| Ask about paused Node.js values | **OMP: Ask Debug Context**. |
| Open a separate Git worktree | **OMP: New Worktree in New Window** in a local, trusted Git workspace. |
| Import isolated-agent results | **Review Results → Apply Selected** on an inactive worktree agent. |
| Recover files without rewinding Git | **More… → 检查点** (memory only). |
| Complete an inline suggestion | **OMP: Trigger Inline Completion** or automatic inline completions when enabled. |
| Change a code selection | **OMP: Ask About Selection**, **OMP: Modify Selection (Preview)**, and related selection actions. |

See [workflow instructions and limits](docs/user-guide.md#focused-workflows) and the [feature matrix](docs/feature-matrix.md).

Temporary passage annotations do not change source files.
VS Code may open the Comments panel and change the editor layout or scroll position.

## Settings

Open **OMP: OMP Settings** (or run **Preferences: Open Settings** and filter by `@ext:liyang.omp-vscode`) to edit the `omp.*` settings.

### General

| Setting | Default | Purpose |
| --- | --- | --- |
| `omp.executablePath` | `omp` | OMP command name or full path; Windows Bun `omp.cmd` shim is auto-resolved |
| `omp.executableArgs` | `[]` | Arguments passed before the extension's RPC arguments; use only for launcher overrides |
| `omp.provider` | empty | Provider override for new OMP processes; empty uses OMP settings |
| `omp.model` | empty | Model override for new OMP processes; empty uses OMP settings |
| `omp.thinkingLevel` | `default` | Thinking-level override for new OMP processes |

### Permissions

| Setting | Purpose |
| --- | --- |
| `omp.sensitiveContextNames` | Labels that trigger best-effort attachment warnings; inspect and redact before sending |

### Editor

| Setting | Default | Purpose |
| --- | --- | --- |
| `omp.annotations.initialState` | `collapsed` | Initial state of new or replaced OMP annotation threads |
| `omp.inlineCompletions.enabled` | `false` | Automatically request OMP inline completions after a typing pause |
| `omp.inlineCompletions.debounceMilliseconds` | `650` | Delay before an automatic inline completion request |
| `omp.inlineCompletions.minimumPrefixLength` | `3` | Minimum non-whitespace characters on the current line before automatic completion |
| `omp.inlineCompletions.excludedLanguages` | `["plaintext", "scminput"]` | Language IDs excluded from automatic inline completions |

Model providers, credentials, MCP servers, extensions, skills, and prompts are managed by OMP in OMP's own agent directory and configuration files.
The extension does not edit those files or manage OMP authentication.

## Troubleshooting

### OMP executable not found

1. In a terminal used by the same user, verify `where.exe omp` (Windows) or `which omp`, then run `omp --version`.
2. Confirm VS Code inherits the same PATH.
3. If `omp` is missing from VS Code's PATH, set `omp.executablePath` and `omp.executableArgs` as shown in [OMP launcher configuration](#omp-launcher-configuration).
4. Run **Developer: Reload Window** or restart OMP after changing launch settings.

### Unsupported Windows batch wrapper

If `omp.cmd` is not a standard Bun or npm shim, the extension rejects it without executing the batch file.
Set `omp.executablePath` to `bun.exe` and put the OMP CLI `dist/cli.js` path in `omp.executableArgs` instead.

### OMP could not connect or stopped unexpectedly

Open the **Output** panel and select **OMP**, then check the RPC startup log.
Confirm `omp` runs, no other process holds the same OMP session, and the extension was installed from the current `omp-vscode.vsix`; reload the window and try again.

### No model found or unauthenticated

The extension does not read, store, or inject OMP credentials.
Configure providers, API keys or login, and models in OMP's own configuration, then restart the OMP process or reload the window.

### Windows cleanup unverified after restart

The extension uses conservative process cleanup on Windows.
After stopping or restarting OMP, it may ask you to reload the window to confirm cleanup; follow the prompt and reload before continuing.

### Extension dialogs or forms do not appear

Common confirm, input, select, and editor requests are supported.
Some additional OMP UI requests, such as complex form dialogs, may not render in the Sidebar; complete that interaction in the OMP terminal or another OMP client.

## Security and limits

Ordinary agent sessions are not a sandbox.
Preview checks do not protect unrelated tool calls.
Review worktree imports, test commands, and checkpoint restores before you approve them.

The selected provider receives prompts and approved context under its own data policy.
Inspect attachments before sending.
Sensitive-filename warnings are best-effort.

**Stop** or process exit does not prove that every detached process stopped.
Inspect remaining work before repeating an uncertain command.

Choose **Show Output** on a diagnostic notice to open **Output → OMP**.
Use VS Code's log-level controls for Debug or Trace command timing.
Log files can outlive the window.
Review them before sharing.

Decoding and parsing large history responses can increase memory use and pause the Extension Host.

The extension verifies its packaged control commands using their unique description markers because OMP does not expose command source paths; this is not equivalent to a file-path ownership check.

Read [Security and Privacy](docs/security.md) for trust and logging boundaries, and [operational limits](docs/user-guide.md#security-and-limits) for attachment, review, repair, and history bounds.

## Uninstall

```bash
code --uninstall-extension liyang.omp-vscode
```

Run **Developer: Reload Window** afterwards. Uninstalling this extension does not alter your OMP installation or OMP configuration.

## Documentation

1. [User guide](docs/user-guide.md): conversation controls, rendering, and operational limits.
2. [Security and privacy](docs/security.md): workspace trust, process, bridge, and logging boundaries.
3. [Development](docs/development.md): builds, tests, and validation limits.
4. [Feature matrix](docs/feature-matrix.md): supported capabilities and verification status.

## License

[MIT](LICENSE)
