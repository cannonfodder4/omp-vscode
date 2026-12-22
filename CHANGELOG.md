# Changelog

## 0.13.3

- `/rewind` no longer shows messages that were cut off by a previous rewind: the picker lists only user messages on the active branch path from the current leaf.
- Restored `/rewind` (and fork) drafts now contain only the original request text; internal request envelope markers are stripped.

## 0.13.2

- Fix `/rewind` still failing with `OMP cleanup is unverified`: OMP delivers the control-result notification asynchronously, after the prompt RPC response resolves. `runControl` now waits a bounded window (default 5s) for the token-matched acknowledgement before treating navigation as failed.
- Add bounded control-path diagnostics to the OMP output channel (session/leaf identifiers and failure checkpoints; no user content).

## 0.13.1

- Fix `/rewind` failing with `OMP cleanup is unverified` on OMP 19.4.9: the token-matched control-result notification is now the authoritative confirmation for reload and navigation, since that OMP version returns a bare prompt response without a `handled` disposition for extension commands.
- Resource reloads now acknowledge before the context is invalidated, so the `reload` path of `/rewind` also verifies cleanly.

## 0.13.0

- Add one-click copy actions for user messages and assistant reply body text; copied text excludes Thinking, tool activity, attachments and shell output.
- Show local message timestamps and assistant response duration; live durations are measured from OMP agent start to settlement and saved history uses OMP session entry timestamps.
- Add the local `/rewind` slash command to select an earlier user message, navigate the session tree and restore its text to the composer; file restoration follows the installed `omp-rewind-files` extension configuration.
- Preserve measured live reply durations across history refresh and fix historical replies displaying `0s`.

## 0.12.3

- Rebrand the extension as **OMP for VS Code** with extension ID `liyang.omp-vscode`.
- Launch OMP by default from `omp` on PATH; resolve the standard Windows Bun `omp.cmd` shim automatically.
- Keep `omp.executablePath` and `omp.executableArgs` as explicit launcher overrides.
- Use OMP RPC commands, queue removal, and settled-event handling.
- Remove the legacy configuration panel, native provider sign-in/out commands, project resource approval setting, and session export/import/share commands.
- Register `omp.openSettings` as the single standard settings command and migrate all commands, settings, views, context keys, and storage keys to the `omp` namespace.
- Rewrite user documentation, icons, and bridge command markers for OMP.
