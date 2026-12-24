# User guide for OMP for VS Code

See the [overview](../README.md) for requirements, installation, and first use.

| Task | Go to |
| --- | --- |
| Set up OMP | [Installation](#installation) · [Runtime selection and recovery](#runtime-selection-and-recovery) · [Windows launches](#windows-process-launches) |
| Work with sessions | [Get started](#get-started) · [Sidebar sessions](#concurrent-sidebar-sessions) · [Editor sessions](#concurrent-editor-sessions) · [Switch sessions](#switch-sessions) |
| Write a request | [Conversation controls](#conversation-controls) · [Recover a draft](#text-draft-recovery) · [Attach files](#attach-files-and-context) · [Slash commands](#slash-commands) · [Direct shell](#direct-shell) |
| Work with code | [Editor actions](#editor-actions) · [Focused workflows](#focused-workflows) · [Review changes](#review-changes) · [Repair and restore](#repair-and-restore) · [Worktrees](#open-a-worktree-in-a-new-window) |
| Configure or troubleshoot | [Settings](#settings) · [OMP resources and terminal handoff](#omp-resources-branches-and-terminal-ownership) · [Diagnostics](#operation-diagnostics) · [Security and limits](#security-and-limits) · [Extension bridge](#extension-bridge) |

## Installation

The extension ID is `liyang.omp-vscode`.
Install `omp-vscode.vsix` through **Extensions: Install from VSIX…** or with `code --install-extension omp-vscode.vsix`.
After installation or an update, run **Developer: Reload Window**.

The extension does not bundle an agent runtime and does not install OMP.
Install OMP separately and make sure the Extension Host can run `omp`, or configure `omp.executablePath` and `omp.executableArgs`.

## Runtime selection and recovery

The default runtime is `omp` on the Extension Host PATH.
Choose an explicit runtime with `omp.executablePath` and optional `omp.executableArgs` on the workspace Extension Host.

```json
"omp.executablePath": "C:\\Users\\you\\.bun\\bin\\bun.exe",
"omp.executableArgs": ["D:\\path\\node_modules\\@oh-my-pi\\pi-coding-agent\\dist\\cli.js"]
```

On Windows, the standard Bun `omp.cmd` global shim is recognized and launched through `bun.exe` plus the OMP CLI script.
Non-standard batch wrappers are rejected with an actionable error; use `bun.exe` plus `omp.executableArgs` instead.
Use `omp.model`, `omp.provider`, and `omp.thinkingLevel` only as overrides for new processes.

OMP uses the packaged RPC bridge extensions supplied by this extension, including `vscode_*` tools.
OMP stores credentials, models, and configuration under its own agent directory.
Model providers, MCP servers, authentication, and project-resource discovery are managed with OMP's own configuration and tools.

Settings changes affect new processes, not running clients.
To switch the current persistent session, choose **OMP: Restart OMP (Current Launch Policy)** and confirm.

### Recover from startup and history errors

Inspect uncertain work and resolve terminal ownership or cleanup warnings before restarting or repeating an operation.

- **Missing session file (`ENOENT`):** the extension clears the restore reference and starts a fresh session without confirmation.
  Check the Sidebar notice: any pending request continues in the new session.
- **Other restore errors:** an invalid header, a missing workspace named in an existing header, or a permission error stops startup without a replacement session.
- **Missing OMP executable or invalid wrapper:** startup fails with an OMP error and does not fall back to another runtime.
  Set `omp.executablePath` to a valid OMP executable or standard shim and retry.
- **History synchronization failure:** no automatic replacement session or request replay occurs.

## Windows process launches

On Windows, `omp.executablePath` supports native `.exe` files, the standard npm Node `cmd-shim` template, and the standard Bun `omp.cmd` shim for OMP.
For a Bun shim, the extension resolves `bun.exe` beside the shim or on the child PATH and starts `bun.exe <cli.js> ...args` without a shell.
Custom `.cmd`/`.bat` wrappers are rejected with a launch error.

Bare names require a nonempty PATH in the child environment.
Explicit directory-qualified paths use the workspace launch directory.
Drive-relative paths such as `C:omp.cmd` and rooted paths without a drive are rejected, including in PATH entries.

On all platforms, cleanup is verified when the root process exits and all stdio pipes close within the deadline.
A fully detached descendant that holds no stdio pipe may still run.
If cleanup is unverified, check remaining work before starting conflicting operations.

## Get started

1. Run **OMP: Open Sessions** from the Command Palette or open **OMP** in the Secondary Sidebar.
   Choose a conversation from **Sessions**, or use **View all** to search the current workspace.
   To start a new conversation, send from the Sessions composer.
   **Back to Sessions** returns to that composer.
2. Choose **Attach** to add code, files, or images, or paste a supported image with Ctrl/Cmd+V.
3. Enter your request.
   To change the active model or thinking level, open the button that shows both and choose **切换模型** or **切换思考等级**.
   The small context-usage ring between that button and **Send** shows OMP's reported context usage.
   Hover over or focus the ring to see an immediate bubble with the used context amount, the model's context window and the two-decimal percentage (for example, `187k/1M（18.70%）`).
   When usage is not reported yet, the ring is hollow and shows `上下文用量暂不可用`; usage refreshes when session state refreshes (startup, model change, turn completion, compaction or session switch).
   See **More… → 对话详情 → 提交帮助** for shortcuts.
4. For an ordinary request, choose **Send**.
   Without a [permission policy](#security-and-limits), tools can change files without confirmation.
   For a focused edit proposal, choose **Choose Hunks → Preview → Apply**.
   If you change the selection, preview it again before applying it.

Open **More…** for session management, export, terminal handoff, staged review, repair tools, checkpoints, and background or worktree agents.
Open **对话详情** to use **会话详情** (copy the full session ID), inspect **上下文用量**, and check extension status under **扩展状态**.

To use the native chat participant instead, enter `@pi` in VS Code's Chat view.
Native Chat and the OMP Sidebar have separate histories.

### Open a worktree in a new window

Use a trusted, local VS Code desktop workspace with the built-in Git extension enabled and a repository visible in Source Control.
You can open a subfolder if VS Code associates it with the repository in Source Control.

1. Choose **New Worktree in New Window** from the OMP Sidebar title's **⋯** menu, or run **OMP: New Worktree in New Window** from the Command Palette.
2. If the open folders have multiple repositories, choose the source repository.

OMP creates a `pi/worktree-…` branch from the selected repository's current commit and opens the worktree in a new window.
The Git extension chooses the location.
You do not enter a branch name or path.

The original branch, staged and unstaged changes, and running OMP sessions stay in the original window.
OMP does not move conversations or send a prompt.
VS Code can still [copy or link ignored files](https://code.visualstudio.com/docs/sourcecontrol/branches-worktrees#_include-files-when-creating-a-worktree) and run configured worktree tasks.
A worktree has its own checked-out files, but it shares Git history and can share folders; it is not a security sandbox.

If the worktree was created but the new window could not open, use the displayed path to open the folder in a new window.
Closing the window does not delete the worktree.
Manage or remove worktrees in [Source Control](https://code.visualstudio.com/docs/sourcecontrol/branches-worktrees#_working-with-git-worktrees).

### Concurrent Sidebar sessions

Start a request, choose **Back to Sessions**, then open another conversation without stopping the first request.
You can also use [session switching shortcuts](#switch-sessions).
Before using `/new` or `/resume`, remove attachments and cancel prepared editor actions.
Sending from the Sessions composer starts a separate conversation with that composer's text and attachments.

Each conversation keeps its own history, draft, attachments, queue, model, thinking level, and **Stop** control.
Hiding or closing the Sidebar does not close its sessions.
If an import or branch change blocks your draft, verify the session and clear the retained text before sending.

#### Read session status

**Recent Sessions** and **View all** show a status icon before each title.
Hover over the row to read the status name or use a screen reader to hear it.

| Sessions status | Icon in standard themes | Meaning in this window |
| --- | --- | --- |
| Idle | Gray hollow circle | No request outcome is known in this window; saved history does not imply success. |
| Running | Green ring with a gap | OMP is starting, processing a request, or finishing queued work. |
| Waiting for input | Yellow exclamation mark | This conversation needs a response or approval. |
| Completed | Green check mark | The request finished successfully; check the answer and file changes yourself. |
| Failed | Red cross | Startup or the request failed, or OMP disconnected before completion. |
| Stopped | Gray square | Cancellation finished. |

With reduced motion enabled, the **Running** ring keeps its gap but does not rotate.
Connection, delivery, and cleanup warnings remain separate from these activity labels.
Native input and approval dialogs identify their source conversation, including when another conversation is displayed.

The **Unread result** dot next to the time indicates a new result or failure that needs attention.
To mark it read, open the conversation in the visible Sidebar and follow the latest output.
Selecting a row or reading earlier history is not enough.

#### Capacity, closing, and reload

The Sidebar and editor tabs share a limit of **one Primary session and up to eight additional sessions**.
Idle sessions and sessions with unverified cleanup count toward this limit.
At capacity, close a session before opening another.

New and saved Sidebar sessions open without confirmation.
OMP does not automatically create a worktree or isolate files.
Concurrent tools can change the same files, so review Source Control and checkpoint warnings.

- **Close an auxiliary session:** If a restore failed, keep its protected recovery data before closing.
  Choose **Close Session** and confirm to stop the work and discard unsent text and attachments held only in memory.
  Saved OMP history remains available.
  The slot becomes available after verified cleanup.
  You cannot close **Primary** this way.
- **If cleanup is uncertain:** The slot, session file, and exclusive workspace actions stay blocked until reload.
  Inspect and stop residual processes before reloading.
  OMP does not retry requests automatically.
- **After reload:** Only **Primary** keeps its restore information.
  Auxiliary sessions, activity, unread markers, and queued work do not return.
  Resume saved OMP history explicitly.
  Optional [text draft recovery](#text-draft-recovery) uses shared limits across sessions.

#### Primary-only integrations

**Primary** is the session that handles window-wide actions, even when you select another conversation or focus an editor tab.
Select **Primary** for terminal handoff and recovery, restart, annotations, editor actions, review, repair, debugging, provider authentication, and session transfer or sharing.
Other sessions show fewer actions in **More…**.
Ordinary requests can overlap.
Direct shell, session and resource changes, Apply, import, and checkpoint restore require exclusive workspace access.

See [Security and Privacy](security.md#concurrent-sidebar-sessions) for origin and writer checks.
Offline unit, browser, and VS Code 1.146.0 native checks passed; see [current validation and limits](feature-matrix.md#concurrent-sidebar-sessions).

### Concurrent editor sessions

Use a trusted, file-backed workspace.
Editor tabs share the [session limit](#capacity-closing-and-reload) with Sidebar conversations.
They also share workspace files, OMP credentials, configuration, resources, and session storage on the Extension Host.
They are not sandboxes.

1. Run **OMP: New Concurrent Session** from the Command Palette or choose **+** in the OMP view title.
   Review the warning about shared files.
   Choose **Open Session** to open an independent editor tab, or cancel without opening a panel.
2. Use the panel's composer and **Attach** controls for its own requests and context.
   Its native model/thinking pickers, **Steer**, **Follow-up**, and **Stop** apply to that panel's runtime.
3. Hide the panel or switch tabs to leave work running.
   Close the panel to stop only its runtime, without deleting saved OMP session files.
   Closing a tab does not prove that every detached process stopped; inspect any cleanup warning before conflicting work.

#### Reconnect or resume an editor session

Reconnecting uses the original workspace, not the active editor's workspace.
If you remove the original folder or its alias points to another root, startup, reconnect, and new ordinary requests fail.
Restore the original workspace binding or open a new panel for the intended workspace.

Editor tabs do not reopen after a window reload.
After the panel closes and writer cleanup is verified, resume its saved session from the Sidebar with **OMP: Switch Session** or **More… → 恢复会话**.
Sidebar navigation and [Primary-only integrations](#primary-only-integrations) do not follow editor focus.

#### Resolve ownership and checkpoint warnings

This window permits only one writer per saved OMP session.
That protection does not extend to other windows or external OMP processes.

- If cleanup is unverified, the session file, slot, and [exclusive workspace actions](#primary-only-integrations) stay blocked until reload, even after you close the tab.
  A cleanup-unverified warning triggers this block and a confirmation prompt for terminal handoff.
  Inspect and stop residual processes before reloading.
  OMP does not retry requests automatically.
- Ordinary requests can still run, but OMP cannot reliably attribute their changes to checkpoints.
  Overlapping requests or later operations by another owner can prevent a restore even if the file contents still match.
  Failed-restore recovery snapshots remain available.
  Background tasks require exclusive workspace access.

See [text draft recovery](#text-draft-recovery) for shared retention and [Security and Privacy](security.md#concurrent-editor-sessions) for ownership limits.
[Earlier editor-session checks](feature-matrix.md#concurrent-interactive-editor-sessions) covered offline scenarios and focused macOS tests, not final Sidebar concurrency or the shared session pool.
Native, remote, platform, reload, and live-provider limits remain separate.

### Switch sessions

Run **OMP: Switch Session** and search by title or session ID.
**Current** marks the selection; **Primary** marks the session that handles window-wide actions.
Press Enter to select a live conversation or open a saved one; Escape leaves the conversation and composer unchanged.
If an editor panel owns the selected session, navigation focuses that panel instead.

| Action | Windows/Linux | macOS |
| --- | --- | --- |
| Switch Session | Ctrl+K, then Ctrl+Alt+Shift+S | Cmd+K, then Cmd+Alt+Shift+S |
| Previous Session | Ctrl+K, then Ctrl+Alt+Shift+Left | Cmd+K, then Cmd+Alt+Shift+Left |
| Next Session | Ctrl+K, then Ctrl+Alt+Shift+Right | Cmd+K, then Cmd+Alt+Shift+Right |

Change these shortcuts in VS Code **Keyboard Shortcuts** if needed.
The defaults do not run in terminal input or while another Quick OMPck is open.

The list includes live Sidebar conversations and up to 100 saved sessions for this workspace.
Discovery uses the selected session's directory or Primary's directory on the workspace Extension Host.
It is not a complete search across all OMP stores.
Unnamed session files without an explicit title, user prompt text, or an assistant reply are omitted, but their JSONL files stay on disk.
Saved-session titles use the explicit title when present and otherwise fall back to the first user prompt, then to `New conversation`.
Your currently open conversation stays listed even when it is a new session with no saved messages yet.
Continuation copies of one conversation linked by `continuationOf` whose titles match share one row (the open or newest copy), while renamed branches and deliberate forks keep separate rows; files on disk are never deleted.
Use **More… → 恢复会话** to select a saved file outside this discovered list.
A session from another workspace or worktree must be opened in its matching VS Code window.

**Next Session** and **Previous Session** wrap around the list of live and saved sessions.
Changes to modification times do not reorder an active cycle.

You can switch conversations while another conversation is busy or waiting for input.
Opening a new or unloaded session requires a trusted, matching file-backed workspace and a free slot.
Retained drafts are never restored or sent automatically.
If history refresh fails, use **Refresh history** or reconnect as directed.
Do not repeat navigation to replay work.

### Conversation controls

Look above the composer for progress, problems, and recovery actions such as **Reconnect**, **Retry**, or **Refresh history**.
Choose **Stop** in the composer to cancel work.

Search **More…** for session, display, review, repair, background, and configuration actions.
Auxiliary Sidebar and editor sessions omit [Primary-only actions](#primary-only-integrations).
Open **More… → 对话详情** for submission help, file completion, draft recovery, session details, and extension status (dialog labels are in Chinese).
Press Escape to return to **More…**.

#### Read and search history

- **Follow output:** Scroll up to pause automatic following.
  **New output** indicates a transcript change, not a status update.
  Choose **Jump to latest** to return to current output and resume following.
- **Wrap code:** Choose **More… → 自动换行** to wrap long code lines in this view only.
  Copied text and editor files do not change.
- **Search:** Open **Find text** in the header for a literal, case-sensitive search of the current history window.
  Search includes code and diagram source but excludes thinking, tool details, and images.
  Use **Previous/Next** or Enter/Shift+Enter.
  Escape closes search and returns focus to the icon.
- **Browse:** Choose **Earlier history** to load older messages or **Latest history** to return to the latest output.
  Use message headings to navigate with assistive technology.
  Earlier Orca checks covered the previous layout, so the current layout needs a separate screen-reader check.

Each history window shows at most 100 messages and 250,000 characters of message and thinking text combined.
Omitted portions of long messages are labelled and cannot be browsed.
OMP still sends the full active branch when fetching history.
Responses above 64 MiB are unavailable.
Decoding the full response and parsing JSON synchronously can increase memory use and pause the Extension Host.

#### Operation diagnostics

Choose **Show Output** on a diagnostic notice to open **Output → OMP**.

The log records operation metadata, not conversation content, session names or paths, credentials, raw errors, or process output.
Use VS Code's built-in log-level controls for additional safe timing records.
Logs are not a full process transcript and do not establish that detached work stopped.
Follow uncertainty instructions before repeating commands.

VS Code owns log-file storage and retention.
Files can outlive the window; review them before sharing.
See [Operational logging](security.md#operational-logging) for the metadata and volume limits.

#### Text draft recovery

Enable recovery only for **non-secret text**.
Open **More… → 对话详情 → 文本草稿恢复 → 启用恢复** to review and accept retention before saving composer text.

Choose the **有可恢复的文字 · 查看** notice button to open the panel.

| Action | Effect |
| --- | --- |
| **恢复文本** | Fills an empty composer without sending, queuing, or executing the text. |
| **丢弃保留的文本** | Removes this composer's saved copy but keeps the text in the input. |
| **关闭并丢弃全部草稿** | Disables recovery and removes retained text across all views. |

Recovery excludes attachments, pins, image bytes, extension dialogs, and queued-message recovery payloads.
Recent edits can be lost before storage completes.
If you change sessions, OMP keeps newer text rather than assigning it to another session.
Verify the session and clear that text before sending again.

**Storage and privacy:** All Sidebar and editor sessions share workspace storage without Settings Sync.
The limits are 50,000 characters per draft, 20 drafts, and 250,000 characters in total.
Drafts expire after seven days.
OMP removes expired records on the next activation or access.
VS Code manages backups, so removal is not secure erasure.

- On the Linux desktop builds tested, drafts reside in the local profile's workspace database.
- On the VS Code Server web clients tested, drafts reside in the browser's IndexedDB workspace storage.
  Other remote client layouts remain unverified.
  Remote updates pass through the workspace Extension Host over VS Code's connection, even with client-side storage.
  These updates are not requests to a model or provider.

See [Composer behavior and validation](composer-ux.md) for state priorities, history bounds, and validation limits.

### OMP extension dialogs

OMP extensions can request single-line input or a native multiline editor through the public RPC UI protocol (reference: OMP 1.3.0).
No model request is needed to display a dialog.

#### Respond to a multiline editor

**Do not enter credentials.**
VS Code can retain untitled text in hot-exit backups.

1. Choose **Open Non-Secret Editor** before each multiline editor opens, or press Escape to cancel.
2. With that editor active, choose how to finish:
   - **Submit:** Use **OMP: Submit Extension Editor** or Ctrl/Cmd+Enter to return all current text, including an empty value.
   - **Cancel:** Use **OMP: Cancel Extension Editor**, Ctrl/Cmd+Escape, or close the document to cancel without returning partial text.
3. On cleanup, choose **Don't Save** to discard the text.
   Cancelling the close leaves an inactive document that you must close yourself.

**Save does not submit** and can prompt for a file path.
The submit and cancel actions appear only for the active editor that belongs to the request.

Only one multiline editor request can be active across the Sidebar and all editor sessions.
Dialogs identify their source conversation.
Selecting a different conversation does not answer or cancel a dialog.
Prefill and returned text are limited to 100,000 characters.
VS Code's document line endings can normalize mixed line endings.
On timeout, the extension closes the local UI and OMP supplies its own timeout default.

#### Review a confirmation

Untimed confirmations keep the native permission modal.
Timed confirmations default to **Block**.
**Review Full Message** opens the complete bounded Unicode/multiline message in a read-only, memory-only document.
Only that active review enables **OMP: Allow Reviewed Extension Action** and **OMP: Block Reviewed Extension Action**.
Closing the review blocks the action; timeout removes the review and disables its actions.

### Editor actions

The OMP button in the editor title opens Sessions.

| Action | Shortcut or location |
| --- | --- |
| Fix a diagnostic or open inline edit | **Ctrl/Cmd+I** |
| Request an inline completion | **Alt+]** |
| Suggest the next edit | **Ctrl+Alt+N** / **Cmd+Alt+N** on macOS |
| Add a selection reference | **Ctrl+Alt+A** / **Cmd+Alt+A** on macOS; editor lightbulb → **Rewrite → Ask OMP**; or editor context menu → **OMP → Ask About Selection** |
| Modify a selection with Preview/Apply | Editor lightbulb → **Rewrite → Modify with OMP**, or editor context menu → **OMP** |

#### Ask about a selection

**Ask About Selection** adds selected text to the **Primary** Sidebar composer without sending it or replacing your draft.
Each time you add a selection, focus returns to the composer.
Repeat for other selections, then describe what to discuss or change for each file or range.
Remove references individually or capture the same range again to update its snapshot.
Range labels use one-based lines and columns and exclude the end position.
Existing attachment limits and **Attach → View attachments** inspection, redaction, refresh, and pin controls apply.

Capturing a reference can start OMP but does not send a model request.
Choose **Send** to submit the remaining references with ordinary session permissions.
If OMP is busy, you can use the steering or follow-up queue when available.

#### Prepare a read-only action

The other selection-menu actions prepare a labelled, read-only action above the composer.
Only one action can be active.
Choosing another replaces the action but keeps your other references.

- **Modify Selection (Preview):** Enter the desired change before sending.
- **Explain Selection** and **Review Selection:** Check the default request and add details if needed.
- **Fix Selection (Preview)**, **Document Selection (Preview)**, and **Generate Tests (Preview):** Check the preset and add details before generating a proposal.

The action identifies the selected range.
Preview actions use that range as the replacement target and other references as context.
The complete target reference must fit within attachment limits.
If it does not fit, select less text or remove other attachments.
Changing or removing the target reference invalidates the action.
If the preview target changes or closes, capture it again before generation.

Wait for OMP to be idle.
Prepared actions cannot use the ordinary queue, shell or slash commands, background submission, or the Sessions composer for a new session.

- **Send** combines the displayed preset with your message.
  Preview actions generate a proposal under the read-only policy and require **Preview** before **Apply**.
- **Cancel** removes only the action, keeps references and text, and restores ordinary permissions.

#### Inline completions

Automatic inline completions are disabled by default.
Enable `omp.inlineCompletions.enabled` to request them after a typing pause.
A matching cached result can appear immediately without another request.
Otherwise, the completion reads a bounded range around the cursor for the prompt.

### Temporary passage annotations

Only the **Primary** Sidebar agent can use `vscode_annotate` in code or text documents with an open text or diff tab.
Look for whole-line highlights, hovers, and read-only comments at the end of each annotated range.
In **VS Code Settings → OMP → Editor → Annotation initial state**, choose `collapsed` (default) or `expanded` for `omp.annotations.initialState`.
The setting applies to new or replaced annotations, not existing comments.
Treat explanations as untrusted text, not verified diagnostics.
The native Comments panel also lists them.

VS Code may auto-open the Comments panel and change editor layout or visible range/scroll during expansion, replacement or removal.
Annotations do not change files, open tabs, or change VS Code's comment settings.
VS Code comments visibility settings may hide widgets.
Inactive open tabs show annotations when you return to them, subject to those settings.

Each call replaces the annotations for one file; an empty annotation list clears that file.
The agent must supply the exact current lines.
Stale text, invalid ranges and unsafe paths are rejected without replacing existing annotations.
Use **OMP: Clear Annotations** to remove all highlights, hovers and native threads locally, even when OMP is disconnected.

Annotations are memory-only.
Editing a document or closing its last text/diff tab removes its annotations.
Saving without text changes keeps them.
Session or branch changes, resource reload, client replacement, disconnect, terminal handoff and window reload remove all annotations.
Hiding the sidebar does not remove them.
Annotations require a trusted, matching file-backed workspace.

OMP accepts up to 20 annotations per call and retains up to 100 across 20 documents.
The temporary editor UI is not persisted; ordinary OMP tool arguments and history have their normal retention.

## Focused workflows

[Attachments](#attach-files-and-context) · [Review](#review-changes) · [Repair and restore](#repair-and-restore) · [Debugger](#ask-about-debugger-state) · [Direct shell](#direct-shell) · [Slash commands](#slash-commands) · [In-flight instructions](#in-flight-instructions)

Use a trusted, file-backed workspace for actions that start processes or make changes.
The OMP session's working directory must match the active workspace.
Open an isolated worktree in its own VS Code window before resuming its session.
For window-wide actions, select [Primary](#primary-only-integrations).

### Attach files and context

File completion runs locally in a trusted, file-backed workspace that matches OMP's working directory.
It does not start OMP or send a model request.

| To | Type | Choose a result |
| --- | --- | --- |
| Attach a file snapshot | `@` | Use Up/Down, then Enter, Tab, or a click to capture the file and remove only that token. |
| Insert a path without opening or attaching the file | `./src/` or a filename with an extension | Use Tab or click a visible result. |

Quote tokens that contain spaces.
Escape closes suggestions.
Tab keeps normal focus navigation if there are no results.
Shell input (`!` or `!!`), slash commands, email addresses, and selected text do not trigger completion.

File suggestions can be incomplete, including for some Unicode case variants such as Greek sigma.
Completion uses `files.exclude` and `search.exclude`, **not** `.gitignore`.
Add private or ignored paths to those VS Code exclusions.
Completion excludes nested symlinks and non-file resources but supports a workspace-root alias.

To capture semantic context at the cursor, choose **Attach → Definition / References / Callers / Callees / Document Symbols**.
If no provider is available, OMP shows a notice instead of guessing.
Attach again for a fresh provider lookup.

Before you choose **Send**, open **Attach → View attachments**.
A snapshot includes unsaved editor text at selection time.
Inspect the exact snapshot, edit or redact it, refresh it explicitly, or pin it for later requests.
The token estimate covers attachment text only, not images or your typed prompt.
Choose **Open image preview** for a larger view.

### Review changes

- **Staged changes:** Run **OMP: Review Staged Changes**, confirm the bounded snapshot, then use **OMP: Show Staged Findings** to navigate the immutable before and after text.
  Findings become stale when HEAD or the index changes.
- **Choose a scope:** Run **OMP: Review Changes** and choose staged changes, unstaged changes (including untracked files), all working-tree changes, or the current branch versus a local or remote base ref.
  Use **OMP: Show Review Findings** to navigate the latest captured result.
  OMP does not fetch refs or access a hosted pull request.

Entries in **Problems** open immutable text labelled with the review scope and time.
Open the row's Quick Fix (lightbulb) menu and choose **Ask OMP About Finding**.
**Fix Finding with OMP (Preview)** is available only when the writable target exactly matches the captured after-image.
These entries are not live diagnostics.
Run a new review if an action is stale or the Primary OMP client has restarted, even if you reopened the same session.

### Repair and restore

- **Workspace diagnostics:** Run **OMP: Fix Workspace Diagnostics (Preview)** and select errors or warnings in one workspace.
  Inspect the complete captured files and confirm transmission.
  Choose hunks, preview every selected file, then apply once.
  Diagnostic updates are observations, not test results.
- **Failed test:** Run **OMP: Repair Failed Test (Preview)**.
  Approve a command or provide an existing UTF-8 log, inspect the evidence, then preview and apply the repair.
- **Selected edits:** On a proposal card, choose **Choose Hunks → Preview → Apply**.
  Changing the selection invalidates the preview.
  If a diff fails to open, retry **Preview** before applying.
  If the proposal expires, generate a new one.
  Normal editor Undo remains available after application.
- **Worktree results:** Start an isolated agent from **More…**.
  When it becomes inactive, choose **Review Results → Apply Selected** to import reviewed text files into the originating worktree.
- **Checkpoints:** Choose **More… → Request Checkpoints** to inspect coverage, preview a restore, and revert covered changes.
  Checkpoints recover files from memory only.
  They do not rewind Git or the conversation.

### Ask about debugger state

Pause a Node.js debugger and run **OMP: Ask Debug Context**.
Approve capture, choose local variables, inspect or redact the snapshot, and ask a read-only question.

### Direct shell

Direct shell requires a verified packaged OMP read-only policy.
OMP and installed extensions control shell permissions.
**pi-vscode adds no execution confirmation.**

Remove attachments and use an idle session composer.
You cannot queue shell commands or run them from the Sessions composer.

| Input | Result |
| --- | --- |
| `!command` | Run the command and include its output in the next model prompt. |
| `!!command` | Run the command but exclude its output from model context. |
| `\!text` | Send literal prompt text starting with `!`. |

Both command forms remain in OMP history and exports.

### Slash commands

Type `/` in either Sidebar composer to list shortcuts without starting OMP.
After connection, the list also includes extension commands, prompt templates, and skills.
Type `/com` to find names that contain `com`.
Select with Up/Down, complete with Enter, Tab, or a click, then press Enter to run.
Escape closes the list.

Remove attachments and cancel prepared editor actions before using local commands.
You cannot queue commands.
Of the Sidebar shortcuts, only `/compact` accepts inline arguments.
Use the controls for the others.

| Shortcut | Action |
| --- | --- |
| `/new`, `/resume` | Start a new session or resume one, even while a request runs. |
| `/rewind` | Select an earlier user message, navigate the session tree back to it, and restore its text to the input. |
| `/model`, `/thinking` | Open the native model or thinking picker. |
| `/settings` | Open OMP Settings in VS Code without starting OMP. |
| `/session` | Open **对话详情** without starting OMP. |
| `/skills` | Search loaded skills. |
| `/commands` | Search loaded extension commands, prompt templates, and skills. |
| `/reconnect` | Connect to OMP and refresh conversation history. |
| `/reload` | Refresh approved OMP resources and the command catalog without a model prompt. |
| `/compact` | Compact the current session through OMP, with optional instructions. |

`/skills` and `/commands` can start OMP under the usual trust and project-resource rules.
Choosing a result inserts its command without sending it.
After connection, use `/skill:` to filter skills directly.
Sidebar shortcuts take precedence over identically named OMP extension commands.
Other TUI-only commands are not listed.

`/rewind` requires an idle session without attachments.
It lists user messages on the active conversation path only (messages cut off by a previous rewind stay hidden), navigates the session tree to the selected message, restores its original request text to the composer, and keeps the old path as a branch.
It does not start a new session.
File restoration follows the installed `omp-rewind-files` OMP extension and its `~/.omp/agent/extensions/rewind-files.jsonc` configuration; with `off` or outside a Git workspace, only the conversation rewinds.

### Message copy and timing

Each user message shows its local time above the message and a copy button.
Each assistant reply shows its local time, response duration when available, and a copy button below the content.
Copy copies only the plain message body text; Thinking, tool calls, attachments and shell output are not copied.
Each rendered Markdown code block has a copy button fixed at its top-right corner that copies only the block's code text, even when the block is scrolled horizontally.

Live reply duration is measured from OMP agent start to settlement and preserved across history refresh.
Saved history derives reply duration from OMP session entry timestamps, not from the inner message start timestamp.

### In-flight instructions

When queuing is available, choose when OMP should receive your message:

- **Steer** after the current tool finishes: click the up arrow or press Enter.
- **Follow-up** after OMP finishes responding: press Alt+Enter on macOS or Linux, or Ctrl+Q on Windows (including remote WSL sessions).

Check **提交帮助** for shortcuts and **Steer** or **Follow-up** for pending messages.
If delivery is uncertain, check history and **Restore drafts** before resending.

## OMP resources, branches, and terminal ownership

Use these controls in an idle, trusted, file-backed workspace that matches the session's canonical working directory.
Active queues, extension dialogs, and conflicting Apply, import, or restore operations block them.
The packaged control extension uses OMP's extension API compatibility shim.

Resource reload and tree navigation do not send a model request.
If a control is missing, conflicts with another command, or cannot handle the session tree, OMP reports an error instead of sending a model prompt.
A disconnect or refresh failure does not mean the operation failed.
Inspect history before repeating it.

### Reload resources or restart OMP

- **Refresh approved foreground resources:** Choose **More… → Reload OMP Resources** or run local `/reload` without attachments.
  Reload clears temporary extension UI and pinned context but keeps the process's project-resource decision.
- **Apply a new launch policy or recover the session:** Choose **Restart OMP (Current Launch Policy)** and confirm.
  A restart does not replace the persistent session or replay a request.

### Browse, fork, or clone a session

Choose **More… → Browse Session Tree / Fork / Clone**.
Fork accepts user entries, including those on abandoned branches.
Clone copies the active branch.
Navigation never requests a summary or submits a draft.
These actions do not restore files, Git state, or external effects.

- Session trees support up to 2,000 entries and 100 levels.
  Selected user text is limited to 50,000 characters.
  OMP does not restore images into the composer.
- A successful fork or navigation does not overwrite a newer draft.
  
  To keep the selection, submit a new branch message or use a separate fork or clone.
- Before OMP saves the session header, the session ID can change during recovery.
  You can still import a session, but export and sharing require a saved source.

### Hand off to a terminal

Choose **Open in Terminal** to move the **Primary** session to a terminal instead of starting a second writer.
The Sidebar writer stops.
If cleanup is unverified, inspect remaining processes and confirm again before launch.
Ordinary attachments and typed drafts remain available during handoff.

The terminal uses the same bridge, read-only policy, and project-resource approval.
A terminal process can receive the foreground bridge token, but independent background and worktree agents do not.
In both the Sidebar and the controlled OMP terminal, `!` and `!!` can run without confirmation unless OMP or an installed extension requires it.

Terminal ownership blocks automatic Sidebar startup and survives a window or Extension Host reload.
Cancellation or a failed launch can leave the terminal in control.
Closing it does not prove that tools or descendants stopped.

1. Inspect remaining processes.
2. Choose **Return OMP from Terminal / Recover Ownership** and confirm to resume the same persistent session with the current launch policy.
   An invalid ownership record requires explicit recovery.
   OMP does not guess which session to resume.

The controlled terminal and selected OMP runtime run in the workspace Extension Host.
Remote SSH, WSL, and container windows use that host's bundled package or explicit external executable and filesystem.
See [Bundled runtime validation](bundled-runtime-validation.md) for historical native results and unverified remote/platform handoff paths.

### Extension-author compatibility

Use `ctx.hasUI` for standard dialogs; it is true in RPC.
Use `ctx.mode === "tui"` for terminal components:

```typescript
if (ctx.mode === "tui") {
  // Use ctx.ui.custom() or terminal components here.
} else if (ctx.hasUI) {
  const value = await ctx.ui.input("Choose a value");
}
```

Use standard dialogs and text widgets in the Sidebar.
For custom components, keybindings, tool renderers, or OMP themes, choose **Extension UI Compatibility** to review terminal handoff.

Unsupported calls can be silent, so do not rely on automatic detection.
A new serializable component protocol or PTY design requires upstream support and separate design approval.

## Provider authentication

Use a trusted, file-backed workspace.
The helper uses the selected OMP runtime on the workspace Extension Host.
It accepts only OMP **1.3.0, 1.5.2, or 1.10.0** and does not try another authentication route for unsupported installations.

1. Run **OMP: Sign In to Provider** or **OMP: Sign Out of Provider**, also available under **More…**.
2. Select a built-in provider.
   The chooser lists provider IDs and available API-key or OAuth methods without reading the selected credential store or loading extension-defined providers.
3. Confirm the host and OMP store to change.
   OMP writes credentials to the approved store.
4. For sign-in, enter credentials, private configuration, or complete manual redirects **only in the masked native input**.
   Browser or device approval opens only a validated HTTPS URL in your local browser.
   OMP checks redirect state and expiry.

**Sign-out removes OMP's stored credential, not provider access.**
Environment and `models.json` credentials can remain effective.

A catalog refresh failure does not mean the credential change failed.
Check the store before retrying an uncertain sign-in.
Restart a running OMP explicitly to refresh model availability.
Authentication does not change its selected model, conversation, or composer.

The native input uses generic field labels to avoid forwarding potentially sensitive provider text.
Some provider-specific flows require OMP's terminal UI.
Deterministic fixtures cover API keys, browser and device flows, manual redirects, and cancellation.
Live-provider and remote authorization remain unverified.

## Session transfer and sharing

Stop active work before you run **OMP: Export Session**, **OMP: Import Session Copy**, or **OMP: Share Session**.
These commands are also available under **More…**.
JSONL operations require the isolated helper with exactly OMP 1.3.0, 1.5.2, or 1.10.0.
The UI transcript is not a session backup.
OMP 1.10.0 can defer creation of its session directory until the first save.
The directory must exist before the extension can verify the session location.

| Operation | Content | Size limit |
| --- | --- | --- |
| HTML export | OMP's renderer includes the complete entry tree and abandoned branches. | 32 MiB |
| JSONL export | The OMP SDK exports only the active branch at the captured leaf, **not the full tree**. | 32 MiB |
| JSONL import | Complete OMP v3 tree with the same canonical working directory | 50,000 entries, 8 MiB per line, 32 MiB per file |
| GitHub share | Reviewed active-branch JSONL through the authenticated `gh` CLI on the Extension Host | 2 MiB |

Radius sharing is blocked because OMP 1.3.0 has no verified public artifact-upload contract.
The extension does not use a private endpoint.

### Export or import locally

Choose a new filename for each local export.
OMP does not replace existing files.
If the file or active branch changes, prepare the JSONL export or share again.

Import rejects older or newer formats, malformed references, unsupported entries, unsafe paths, and links.
Imported images are limited to 5 MiB each and 25 MiB in total.
Import creates a copy in OMP's configured session directory, which may differ from the source file's folder.
OMP can append initialization metadata to the copy.
Source files are unchanged.
If activation fails or you cancel it, the copy remains available.
Verify the active session before selecting the copy manually.

### Review and share on GitHub

**A non-public gist is not confidential storage.**
Anyone with its link can read it.
Images, `!!` shell entries, tool arguments and output, thinking signatures, and custom metadata can contain secrets even when hidden in the conversation.

1. Prepare the share without sending data over the network.
   You must choose the destination yourself.
2. Inspect the exact read-only JSONL payload.
   To redact text, use masked input to replace a literal in string values and inspect the result after each change.
   Redaction can make the session impossible to resume.
3. Confirm the upload separately to create a non-public GitHub gist from the inspected payload.

The extension never uploads automatically or retries an upload whose outcome is unknown.
Delete remote copies separately on GitHub.
Deleting local history does not remove an upload.

## Panel content

### Extension status and widgets

Open **More… → 对话详情** and read the **扩展状态** section to see OMP extension status.
Plain-text widgets appear above or below the composer.
Treat both as extension-provided text, not verified identities, permission prompts, or host controls.
The public RPC contract was checked against OMP 1.3.0.

Extension UI is memory-only.
A new session, client replacement, disconnect, or extension disposal clears it.
After an invalid or oversized update, the previous value can remain visible.

### Thinking and tool calls

Expand **Thinking** to read the thinking text a provider makes available.
Redacted blocks show an unavailable-content label.
The panel never displays signatures or hidden reasoning.
Expanding a block does not change the **Thinking** level or guarantee that a provider returns thinking.

Thinking shares the [history limits](#read-and-search-history) with message text.
The extension does not save thinking in VS Code workspace storage, add it to prompts, or parse it as an edit proposal.

Tool calls start collapsed.
Expand a call to inspect its status, input, output, and errors.
The extension does not save tool payloads in VS Code workspace storage.
OMP session history has its own retention rules.
**Earlier history** cannot recover truncated tool details.

### Markdown, math, and diagrams

The panel renders Markdown with syntax highlighting for supported code blocks.

Math uses KaTeX with `$…$`, `$$…$$`, `\(...\)`, and `\[...\]`.
This is math rendering, not full TeX document support.
Currency text such as `$5 and $10`, shell-variable expressions such as `$PATH:$HOME`, and code are not treated as math.
Invalid or incomplete formulas remain readable source.

Complete `mermaid` code fences can render flowcharts (`flowchart` or `graph`) and sequence diagrams.
Source stays visible below the diagram.
Other diagram types, invalid diagrams, configuration directives, custom CSS, HTML labels, images, links, and callbacks stay source-only.
Oversized or invalid diagrams do not prevent the rest of the response from displaying.

Links permit only HTTP, HTTPS, and email targets.
Raw HTML and Markdown images are not enabled; use image attachments instead.
Native `@pi` chat and OMP HTML exports retain their own renderers.

## Settings

Choose a settings page from the OMP view title's **⋯** menu or run its command.

| Command | What it changes | How to save |
| --- | --- | --- |
| **OMP: Extension Settings** | Extension preferences in native VS Code Settings | Changes save automatically. |
| **OMP: OMP Settings** | [Native OMP files and MCP settings](#native-pi-settings-and-mcp) | Choose **Save** for each row. |

### Extension settings

Opening native Settings does not start OMP.
Select the scope before editing.
Available User, Workspace, folder, language, and remote-user targets depend on the window and the setting's declared scope.
**Reset Setting** removes only that target's override.
Another override can remain in effect.
See [VS Code Settings](https://code.visualstudio.com/docs/configure/settings#_settings-editor) for native controls.

Executable, provider, model, thinking, and project-resource settings are used when a OMP process starts.
Running foreground and background sessions are unchanged.
Reconnect does not restart a running process.
The model and thinking controls in chat change the current session separately; resumed sessions can restore their own model.
Completion settings affect later requests, subject to in-flight work and cached results.
Use `pi.sensitiveContextNames` for best-effort warnings about attachment names.
Always inspect the content before sending.

In remote windows, native Settings handles local-user and remote-user values where available.
Do not assume that native Settings disables `pi.approveProjectResources` in an untrusted window.
Host trust and launch checks independently prevent untrusted process launches and resource activation.

For launch and editor settings, see [Runtime selection and recovery](#runtime-selection-and-recovery) and [Temporary passage annotations](#temporary-passage-annotations).

### Native OMP settings and MCP

Use a trusted, file-backed workspace, even for global settings.
Run **OMP: OMP Settings** and select a target under **Save to**:

- **Global OMP** uses the Extension Host's `~/.pi/agent`, or `PI_CODING_AGENT_DIR` when set.
- **Project OMP** uses `.pi` in the first workspace folder, even in multi-root workspaces.

Remote windows use the remote Extension Host's paths.
Expand **File locations and precedence** for scope details.
Choose **Open Extension Settings** to return to VS Code settings.
Opening the form or native dialogs does not start OMP or connect to servers.

#### Edit and save an override

1. Choose **Set global override** or **Set project override** to change an inherited value.
2. Edit the setting.
   Enter provider and model IDs manually, including custom IDs.
   The form does not check model availability or read credentials to suggest IDs.
   Enter scoped model patterns in order, one per line.
   These patterns do not control access.
3. Choose **Save** to write the override, even if its value matches the inherited one.
   To restore inheritance, choose **Remove global override** or **Remove project override** from the row menu.
   This removes only the selected scope's saved override.

The first explicit override save creates only the required `settings.json` or `mcp.json` and missing OMP directories.
Opening the form or resetting an absent override creates nothing.
Saving does not install packages, connect servers, or approve project resources.

Project overrides stay **inactive** while project-resource approval is off.
Use **Review project approval setting** to inspect `pi.approveProjectResources` in VS Code Settings.
Opening that setting does not change approval, trust, or runtime state.
Editing OMP files does not activate project resources.

#### Manage drafts and running sessions

Drafts are separate for each scope and setting.
They survive failed saves and scope changes, but closing the panel discards them.

- **Discard changes** removes the local draft without changing saved files or removing a saved override.
- **Reload row** discards edits to a stale row and reads the latest value.
- **Reload saved values** preserves unrelated drafts and does not reload OMP resources.

**Save** changes files only.
Neither saved values nor drafts necessarily match the running session.
Choose **Restart OMP…** and confirm to use the current launch policy.
Cancellation or failure retains saved files and drafts.
If restart fails, inspect the uncertain runtime state before retrying.
Resumed-session values and VS Code launch overrides can still take precedence after restart.

#### MCP servers and advanced controls

For MCP servers, you can save or reset the enabled state and exposure at the selected scope.
Project metadata overrides preserve inherited transport and credentials.
The form shows the connection state as **unknown** because a saved configuration does not prove the server is connected.
The form does not receive raw configuration files, MCP commands, URLs, arguments, environment or header values, or OAuth objects.

Choose **Advanced** for native OMP settings and MCP management dialogs.

- **OMP: Open Native OMP Settings** opens native dialogs for Global OMP or Project OMP `settings.json` overrides.
- **OMP: Native Runtime Controls (Global Save)** changes queue grouping, auto-compaction, or auto-retry for idle foreground OMP and requests a **Global OMP** save.
  An acknowledgment does not verify disk persistence; retry state has no public read in OMP 1.3.0.
- **OMP: Manage Native MCP Configuration** lets you add, edit, or remove servers without connecting to them.
  The explicit approved CLI diagnostic connects all enabled file-configured servers separately from the current session.
  Interactive management and authentication stay in OMP's controlled terminal after native `/mcp` ownership is verified.
- **OMP: Apply Saved Native Configuration (Reload Resources)** reloads resources but does not apply startup model preferences.
  A failed apply retains the saved file and reports that active state is not verified.

Common edits require bounded regular files at canonical paths and fresh revisions.
They preserve unrelated members.
For an existing `settings.json` or `mcp.json`, you can open the advanced native editor after a warning.
It uses normal VS Code Save and backups instead of the bounded controls.
For an absent file, save an override through the common controls first.

OMP can already supply inherited MCP tools.
These controls do not replace OMP's MCP client or add a permission policy.
See [Native configuration contract](native-configuration.md) for persistence, CLI trust differences, safe-write limits, and upstream API gaps.

## Security and limits

OMP sessions expose OMP's default coding tools and tools contributed by installed OMP extensions.
OMP and installed extensions own tool and shell permissions.
pi-vscode adds no built-in tool or shell confirmation policy.
Without a permission policy, tools and commands can run with no confirmation.

Focused edit workflows use a packaged read-only policy while generating proposals.
Applying edits, importing worktree results, rerunning tests, and restoring checkpoints always require explicit user action.
Project-local OMP resources remain disabled until the workspace is trusted and `pi.approveProjectResources` is enabled.

Prompts and approved context are sent to OMP through standard input, not command-line arguments.
The selected provider receives that content under its own data policy.
Transcript state stores image metadata, but not Base64 image payloads.

### Response, attachment, and review limits

- Persistent OMP responses are limited to 64 MiB per RPC line, bridge messages to 1 MiB, and one-shot OMP output to 5 MiB.
- Attachments allow 8 items and 400,000 total text characters, including up to 5 images of 5 MiB each.
- Each Git review supports up to 100 text files, 100 KB per side, 400 KB of retained text, a 200 KB diff, and a 45-second capture deadline.
  Unsupported files remain explicitly not reviewed.
- Semantic lookups return at most 50 locations with a five-second provider deadline.
  Attachments include at most 20 excerpts of 4,000 characters each, within the existing attachment limits.
  Language providers can activate third-party extensions and require workspace trust.

### Repair and recovery limits

- Workspace diagnostic repair supports up to 100 errors or warnings in 20 files, 100,000 characters per file, and 400,000 serialized characters per request or response.
  It includes existing unsaved buffers.
  Other document text must match safely captured disk bytes.
  OMP rejects unknown paths, symlinks, stale or read-only targets, and unverifiable text encodings.
  The repair uses one workspace edit with native Undo.
- Failed-test repair accepts an executable and argument array, not a shell expression.
  Each run stops after 60 seconds and caps output at 256 KiB.
  Repair is limited to two attempts.
  **Apply** asks for save and rerun approval and revalidates the source before changing the buffer.
  Cancellation or rejected workspace aliases leave no repair to save later.
- Checkpoints keep up to 20 requests in memory and restore only deterministically observed edits to captured regular text files.
  Overlapping interactive requests and later operations from another owner conservatively invalidate restoration, without dropping failed-restore snapshots.
  Direct-shell effects are non-restorable.

### Shell, queue, and debugger limits

- Direct shell accepts up to 8,000 command characters and retains up to 64,000 output characters per card.
  Commands have a 60-second deadline.
  If cancellation or timeout leaves cleanup uncertain, inspect remaining processes.
  An acknowledgement or process exit does not prove that escaped or Windows descendants stopped.
  Never repeat an uncertain command automatically.
- In-flight instructions are limited to 10 messages and 50,000 characters.
  **Steer** and **Follow-up** messages can include captured text attachments and up to 5 images; slash commands cannot be queued.
  Pending and recovered attachment snapshots stay in memory only, up to 30 MiB.
- Debug capture supports paused `node` and `pwa-node` js-debug sessions only; it does not evaluate expressions or mutate debugger state.

Read [Security and Privacy](security.md) for trust boundaries and safeguards.
[Workflow Validation](workflow-validation.md) records historical validation evidence and deferred checks; it is not the source for current commands.

## Extension bridge

The VS Code extension and bundled OMP bridge communicate over an authenticated local connection.

The bridge provides `vscode_context`, `vscode_code_context`, `vscode_open_file`, and `vscode_notify` for Sidebar sessions, concurrent editor sessions, and Sidebar **Open in Terminal** handoffs.
Each additional session uses its own authenticated bridge.
Only **Primary** sets the bridge environment for future integrated terminals.
The [`vscode_annotate` tool](#temporary-passage-annotations) requires separate private authorization and works only in the **Primary** Sidebar session.

### Load the bridge in an ordinary terminal

A new integrated terminal inherits the authenticated bridge environment and path, but plain `pi` does not load the bridge.
Use a separately installed external OMP because the bundled runtime does not add `pi` to PATH.
To load the bridge, run:

```bash
pi --extension "$PI_VSCODE_BRIDGE_EXTENSION"
```

In PowerShell, use `pi --extension $env:PI_VSCODE_BRIDGE_EXTENSION`.

### Integrate with other extensions

Other OMP extensions can use `pi.events` to send an allowlisted `vscode:request` and receive a correlated `vscode:response` or `vscode:event`.

Session replacement or resource reload cancels pending requests without replay.
Intentional cleanup does not emit `vscode:disconnected`; active connection failures do.

`vscode_code_context` uses one-based line and column input and returns zero-based ranges.
It provides metadata only; read the file separately for source text.
The tool is not loaded by independent background/worktree agents.

VS Code extensions in the same Extension Host can activate `narumi.narumi-pi` and call its exported `broadcast(event, data)` API.
Broadcast targets Primary's existing integration, not the selected auxiliary conversation.
