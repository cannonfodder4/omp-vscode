import { randomUUID } from "node:crypto";
import { lstat, realpath } from "node:fs/promises";
import path from "node:path";
import { buildPiProcessEnvironment, planPiSpawn } from "../../piSpawn";
import { acquireOperation } from "../../workspace/operations";
import { vscodeAnnotationTokenEnvironmentKey } from "../bridge";
import {
  buildRpcArguments,
  controlCommand,
  controlResultPrefix,
  type PiRpcClient,
  type PiRpcClientOptions,
  type PiRpcEvent,
  type PiSessionTree,
  verifyPackagedCommands,
} from "../rpc";
import { assertSessionWorkspace, branchTarget, canonicalAssignedSessionPath } from "../sessions";
import { parseAgentPrompt } from "../../prompts";
import { type ControlPlatform, externalOwnershipKey } from "./host";
import type { PiRuntimeState } from "./state";

export interface RuntimeControlHost<Resource = unknown> {
  readonly context: ControlPlatform<Resource>;
  readonly editorSession?: boolean;
  readonly cwd: string;
  readonly resource: Resource | undefined;
  readonly state: PiRuntimeState;
  readonly client: PiRpcClient | undefined;
  readonly hasPendingDialogs: boolean;
  readonly queuePending: boolean;
  owned<T>(action: () => Promise<T>): Promise<T>;
  start(): Promise<void>;
  startSession(sessionFile: string | undefined, allowUnsaved?: boolean, root?: string): Promise<void>;
  stop(): Promise<void>;
  refresh(): Promise<void>;
  emit(event: PiRpcEvent): void;
  resetUi(): void;
  /** Debug-branch diagnostics. Implementations must never log user/session content. */
  debug?(message: string): void;
  /** Bounded wait for the async control-result notify; tests inject a short value. */
  readonly ackTimeoutMs?: number;
  terminalOptions(): Promise<PiRpcClientOptions>;
}

interface ExternalOwnership {
  readonly version: 1;
  readonly root: string;
  readonly sessionFile?: string;
  readonly sessionId?: string;
}
function parseOwnership(value: unknown): ExternalOwnership | "invalid" {
  if (typeof value !== "object" || value === null) return "invalid";
  const marker = value as Record<string, unknown>;
  if (Object.keys(marker).some((key) => !["version", "root", "sessionFile", "sessionId"].includes(key)))
    return "invalid";
  if (
    marker.version !== 1 ||
    typeof marker.root !== "string" ||
    marker.root.length > 4_096 ||
    !path.isAbsolute(marker.root) ||
    (marker.sessionFile !== undefined &&
      (typeof marker.sessionFile !== "string" ||
        marker.sessionFile.length > 4_096 ||
        !path.isAbsolute(marker.sessionFile))) ||
    (marker.sessionId !== undefined && (typeof marker.sessionId !== "string" || marker.sessionId.length > 200))
  )
    return "invalid";
  return {
    version: 1,
    root: marker.root,
    sessionFile: marker.sessionFile as string | undefined,
    sessionId: marker.sessionId as string | undefined,
  };
}

/** Foreground control, origin validation, and terminal ownership share one lifecycle. */
export class PiRuntimeControl<Resource = unknown> {
  private generation = 0;
  private launchPolicy: string | undefined;
  private ownershipLoaded = false;
  private persistedOwnership: ExternalOwnership | "invalid" | undefined;
  private disposed = false;
  private terminal: { readonly root: string; readonly release: () => void } | undefined;

  public constructor(private readonly host: RuntimeControlHost<Resource>) {}

  public invalidate(): void {
    this.generation++;
  }
  public clientStarted(): void {
    this.generation++;
    this.launchPolicy = this.policyFingerprint();
  }
  public async initializeOwnership(): Promise<void> {
    if (this.disposed) return;
    if (this.host.editorSession) {
      this.assertSidebarOwnership();
      return;
    }
    if (!this.ownershipLoaded) {
      this.ownershipLoaded = true;
      const stored = this.host.context.workspaceState.get<unknown>(externalOwnershipKey);
      if (stored !== undefined) this.persistedOwnership = parseOwnership(stored);
    }
    if (!this.persistedOwnership || this.terminal) return;
    try {
      const root =
        this.persistedOwnership === "invalid"
          ? await this.workspaceRoot()
          : await realpath(this.persistedOwnership.root);
      if (this.persistedOwnership !== "invalid" && root !== this.persistedOwnership.root) {
        this.persistedOwnership = "invalid";
        return;
      }
      if (!this.disposed) this.terminal = { root, release: acquireOperation(root, "external OMP ownership recovery") };
    } catch {
      // Missing paths, trust, and conflicting operations do not authorize a new foreground writer.
    }
  }

  public assertSidebarOwnership(): void {
    if (this.disposed) throw new Error("OMP control is disposed.");
    if (this.host.editorSession && this.host.context.workspaceState.get<unknown>(externalOwnershipKey) !== undefined)
      throw new Error("Return OMP terminal ownership in the sidebar before using this editor session.");
    if (this.terminal || this.persistedOwnership)
      throw new Error(
        "OMP is owned by the terminal or cleanup is uncertain. Use Return OMP from Terminal / Recover Ownership first.",
      );
  }
  private async persistOwnership(
    root: string,
    assertCurrent: () => Promise<void>,
    expectedOrigin?: () => Promise<void>,
  ): Promise<void> {
    const sessionFile = this.host.state.sessionFile;
    let sessionId = this.host.state.sessionId;
    if (sessionFile) {
      let saved = true;
      try {
        await lstat(sessionFile);
      } catch (error) {
        if (!(error instanceof Error) || !("code" in error) || error.code !== "ENOENT") throw error;
        saved = false;
      }
      if (saved) await assertSessionWorkspace(sessionFile, root);
      else sessionId = undefined; // OMP can reopen an unsaved path; its pre-save ID is not durable.
    }
    const marker = parseOwnership({ version: 1, root, sessionFile, sessionId });
    if (marker === "invalid") throw new Error("OMP ownership metadata exceeds its bounds.");
    await this.host.context.workspaceState.update(externalOwnershipKey, marker);
    try {
      await expectedOrigin?.();
      await assertCurrent();
    } finally {
      this.persistedOwnership = marker;
      if (!this.disposed) this.terminal = { root, release: () => {} };
    }
  }

  private async assertSessionBinding(root: string, allowUnsaved = false): Promise<void> {
    const sessionFile = this.host.state.sessionFile;
    if (!sessionFile) return;
    try {
      await lstat(sessionFile);
    } catch (error) {
      if (allowUnsaved && error instanceof Error && "code" in error && error.code === "ENOENT") return;
      throw error;
    }
    await assertSessionWorkspace(sessionFile, root);
  }

  private requireActiveClient(): PiRpcClient {
    const client = this.host.client;
    if (!client?.isRunning) throw new Error("OMP did not establish a running client.");
    return client;
  }

  private policyFingerprint(): string {
    return JSON.stringify(this.host.context.settings(this.host.resource));
  }
  private async workspaceRoot(): Promise<string> {
    const { context, resource, cwd } = this.host;
    if (!context.isTrusted()) throw new Error("OMP controls require a trusted workspace.");
    if (resource && !["file", "untitled"].includes(context.describe(resource).scheme))
      throw new Error("OMP controls require a file-backed workspace.");
    const workspace = () => context.workspace(resource) ?? context.workspace();
    const folder = workspace();
    if (folder?.scheme !== "file") throw new Error("OMP controls require a file-backed workspace.");
    const root = await realpath(cwd);
    if (
      !context.isTrusted() ||
      this.host.resource !== resource ||
      cwd !== this.host.cwd ||
      workspace()?.identity !== folder.identity
    )
      throw new Error("OMP control workspace changed.");
    return root;
  }

  /** Cold operations do not start OMP. Approval callbacks must call assertCurrent after each dialog. */
  public async withWorkspaceOperation<T>(
    label: string,
    action: (assertCurrent: () => Promise<void>) => Promise<T>,
  ): Promise<T> {
    return this.withOperation(label, false, (_client, assertCurrent) => action(assertCurrent));
  }

  public async withForegroundOperation<T>(
    label: string,
    action: (client: PiRpcClient, assertCurrent: () => Promise<void>) => Promise<T>,
  ): Promise<T> {
    return this.withOperation(label, true, (client, assertCurrent) => {
      if (!client) throw new Error("OMP is not running.");
      return action(client, assertCurrent);
    });
  }

  private async withOperation<T>(
    label: string,
    foreground: boolean,
    action: (client: PiRpcClient | undefined, assertCurrent: () => Promise<void>) => Promise<T>,
  ): Promise<T> {
    return this.host.owned(async () => {
      await this.initializeOwnership();
      this.assertSidebarOwnership();
      const selectedRoot = await this.workspaceRoot();
      if (foreground) await this.host.start();
      if (this.host.state.busy || this.host.queuePending || this.host.hasPendingDialogs)
        throw new Error("Wait for foreground work, queues, and extension dialogs.");
      const root = await this.workspaceRoot();
      if (root !== selectedRoot) throw new Error("Workspace changed during OMP startup.");
      const client = this.host.client;
      const generation = this.generation;
      this.dbg(
        `withOperation enter: label=${label} client=${client ? "yes" : "no"} busy=${this.host.state.busy} queuePending=${this.host.queuePending} dialogs=${this.host.hasPendingDialogs} sessionId=${this.host.state.sessionId} sessionFile=${this.host.state.sessionFile}`,
      );
      const origin = JSON.stringify([this.host.state.sessionId, this.host.state.sessionFile]);
      const policy = this.policyFingerprint();
      const release = acquireOperation(root, label);
      const assertOrigin = async () => {
        this.assertSidebarOwnership();
        if (
          root !== (await this.workspaceRoot()) ||
          client !== this.host.client ||
          generation !== this.generation ||
          origin !== JSON.stringify([this.host.state.sessionId, this.host.state.sessionFile]) ||
          policy !== this.policyFingerprint() ||
          this.host.state.busy ||
          this.host.queuePending ||
          this.host.hasPendingDialogs
        )
          throw new Error("OMP operation origin changed. Start again.");
        if (foreground && (!client?.isRunning || this.launchPolicy !== policy))
          throw new Error(
            "OMP launch policy changed or OMP stopped. Restart OMP explicitly before applying these changes.",
          );
      };
      const assertCurrent = async () => {
        await assertOrigin();
        if (foreground && client) {
          // OMP assigns a path before an empty session is saved. The captured canonical
          // launch binding remains authoritative until a header exists; other I/O errors fail.
          await this.assertSessionBinding(root, true);
          const actual = await client.getState();
          if (
            actual.isStreaming ||
            actual.isCompacting ||
            Number(actual.pendingMessageCount ?? 0) > 0 ||
            actual.sessionId !== this.host.state.sessionId ||
            actual.sessionFile !== this.host.state.sessionFile
          )
            throw new Error("OMP actual session is busy or changed. Refresh before this operation.");
          await assertOrigin();
        }
      };
      try {
        await assertCurrent();
        return await action(client, assertCurrent);
      } catch (error) {
        this.dbg(`withOperation failed: label=${label} error=${String(error)}`);
        throw error;
      } finally {
        // Ownership transfer retains this exact lock, with no unlock/relock gap.
        if (!this.disposed && this.terminal?.root === root) this.terminal = { root, release };
        else release();
      }
    });
  }

  public async reloadResources(): Promise<boolean> {
    return this.withForegroundOperation("reload OMP resources", async (client, assertCurrent) => {
      const approval = await this.host.context.confirm(
        "Reload OMP resources? This executes extension code. Launch policy remains unchanged.",
        "Reload Resources",
      );
      if (!approval) return false;
      await assertCurrent();
      const tree = await client.getTree();
      await this.runControl(client, assertCurrent, tree.leafId, "reload");
      return true;
    });
  }
  public async restartSessionProcess(): Promise<boolean> {
    return this.withWorkspaceOperation("restart OMP with current launch policy", async (assertCurrent) => {
      const approval = await this.host.context.confirm(
        "Restart OMP with the current launch settings? This stops the foreground process, retains the session, and does not replay requests.",
        "Restart OMP",
      );
      if (!approval) return false;
      await assertCurrent();
      const client = this.host.client;
      const sessionId = this.host.state.sessionId;
      const sessionFile = this.host.state.sessionFile;
      const root = await this.workspaceRoot();
      const policy = this.policyFingerprint();
      if (client?.isRunning) {
        const state = await client.getState();
        if (state.isStreaming || state.isCompacting || Number(state.pendingMessageCount ?? 0) > 0)
          throw new Error("Wait for OMP before restarting.");
        if (state.sessionId !== sessionId || state.sessionFile !== sessionFile)
          throw new Error("OMP session changed before restart. Refresh before restarting.");
      }
      await assertCurrent();
      let uncertain = false;
      const subscription = client?.onEvent((event) => {
        if (event.type === "runtime_warning" && event.warningCode === "cleanup-unverified") uncertain = true;
      });
      try {
        await this.persistOwnership(root, assertCurrent);
        await this.host.stop();
      } finally {
        subscription?.dispose();
      }
      if (uncertain) {
        const inspected = await this.host.context.confirm(
          "OMP cleanup is unverified. Inspect and stop remaining OMP processes and tools before restarting.",
          "I Checked: Restart OMP",
        );
        if (!inspected) return false;
      }
      if (
        this.disposed ||
        !this.terminal ||
        root !== (await this.workspaceRoot()) ||
        policy !== this.policyFingerprint() ||
        this.host.client
      )
        throw new Error("OMP restart origin changed. Recover ownership explicitly before retrying.");
      this.terminal = undefined;
      try {
        await this.host.startSession(
          sessionFile,
          this.persistedOwnership !== undefined &&
            this.persistedOwnership !== "invalid" &&
            this.persistedOwnership.sessionId === undefined,
          root,
        );
        await verifyPackagedCommands(await this.requireActiveClient().getCommands());
        const expectedId =
          this.persistedOwnership && this.persistedOwnership !== "invalid"
            ? this.persistedOwnership.sessionId
            : sessionId;
        if (
          sessionFile &&
          (this.host.state.sessionFile !== sessionFile ||
            (expectedId !== undefined && this.host.state.sessionId !== expectedId))
        )
          throw new Error("OMP restart changed the persistent session identity. Inspect Sessions before continuing.");
        await this.host.refresh();
        if (this.disposed) throw new Error("OMP control disposed during restart.");
        await this.host.context.workspaceState.update(externalOwnershipKey, undefined);
        this.persistedOwnership = undefined;
        this.host.emit({ type: "resources_reloaded", action: "restart" });
        return true;
      } catch (error) {
        this.terminal = { root, release: () => {} };
        await this.host.stop();
        throw new Error(`OMP restart failed after stopping the old process. No replay or rollback. ${String(error)}`);
      }
    });
  }

  public async getSessionTree(): Promise<PiSessionTree & { readonly origin: string }> {
    return this.withForegroundOperation("browse OMP session tree", async (client, assertCurrent) => {
      const tree = await client.getTree();
      await assertCurrent();
      return { ...tree, origin: this.branchOrigin(tree.leafId) };
    });
  }
  private branchOrigin(leafId: string | null): string {
    return JSON.stringify([this.generation, this.host.state.sessionId, this.host.state.sessionFile, leafId]);
  }
  public async branchSession(
    action: "fork" | "clone" | "navigate",
    origin: string,
    targetId?: string,
  ): Promise<{ cancelled: boolean; text?: string }> {
    return this.withForegroundOperation(`${action} OMP session`, (client, assertCurrent) =>
      this.applyBranch(client, assertCurrent, action, origin, targetId),
    );
  }

  public async chooseSessionBranch(
    select: (tree: PiSessionTree) => Promise<{ action: "fork" | "clone" | "navigate"; targetId?: string } | undefined>,
  ): Promise<{ cancelled: boolean; text?: string }> {
    return this.withForegroundOperation("choose OMP branch", async (client, assertCurrent) => {
      const tree = await client.getTree();
      await assertCurrent();
      const origin = this.branchOrigin(tree.leafId);
      const selected = await select(tree);
      if (!selected) return { cancelled: true };
      await assertCurrent();
      return this.applyBranch(client, assertCurrent, selected.action, origin, selected.targetId);
    });
  }

  private async applyBranch(
    client: PiRpcClient,
    assertCurrent: () => Promise<void>,
    action: "fork" | "clone" | "navigate",
    origin: string,
    targetId?: string,
  ): Promise<{ cancelled: boolean; text?: string }> {
    const tree = await client.getTree();
    await assertCurrent();
    if (origin !== this.branchOrigin(tree.leafId)) throw new Error("Session tree changed. Browse it again.");
    if (action !== "navigate" && this.host.state.sessionFile) {
      try {
        await this.assertSessionBinding(await this.workspaceRoot());
      } catch (error) {
        if (error instanceof Error && "code" in error && error.code === "ENOENT")
          throw new Error("OMP has not saved this session yet. Fork/clone requires saved history.");
        throw error;
      }
      await assertCurrent();
    }
    const target = branchTarget(tree, action, targetId);
    if (action === "navigate") {
      this.dbg(
        `navigate start: leaf=${tree.leafId} target=${targetId} targetRole=${target?.role} targetType=${target?.type} targetParent=${target?.parentId} hostClientOwned=${this.host.client === client}`,
      );
      const cancelled = await this.runControl(client, assertCurrent, tree.leafId, action, targetId);
      try {
        const actual = await client.getTree();
        const expectedLeaf = target?.role === "user" || target?.type === "custom_message" ? target.parentId : targetId;
        this.dbg(
          `navigate post: cancelled=${cancelled} actualLeaf=${actual.leafId} expectedLeaf=${expectedLeaf} originalLeaf=${tree.leafId} hostClientOwned=${this.host.client === client}`,
        );
        if (this.host.client !== client || (!cancelled && actual.leafId !== expectedLeaf && targetId !== tree.leafId))
          throw new Error("Navigation did not reach the expected leaf.");
        // Session entries store the full envelope (context/policy/request markers); drafts restore the request only.
        return {
          cancelled,
          text: !cancelled && target?.role === "user" ? parseAgentPrompt(target.text).request : undefined,
        };
      } catch (error) {
        return this.uncertain(client, error);
      }
    }
    this.host.resetUi();
    this.generation++;
    const oldSessionId = this.host.state.sessionId;
    let extensionFailed = false;
    const subscription = client.onEvent((event) => {
      if (event.type === "extension_error") extensionFailed = true;
    });
    try {
      const result = action === "fork" && target ? await client.fork(target.id) : await client.clone();
      if (extensionFailed) throw new Error("OMP extension failed during branching.");
      if (!result.cancelled) {
        await verifyPackagedCommands(await client.getCommands());
        await this.host.refresh();
        if (extensionFailed || this.host.client !== client || this.host.state.sessionId === oldSessionId)
          throw new Error("OMP did not establish a new branch session identity.");
      }
      return result;
    } catch (error) {
      return this.uncertain(client, error);
    } finally {
      subscription.dispose();
    }
  }
  private dbg(message: string): void {
    try {
      this.host.debug?.(message);
    } catch {
      /* Diagnostics must never change control behavior. */
    }
  }
  private async uncertain(client: PiRpcClient, error: unknown): Promise<never> {
    this.dbg(`uncertain: ${String(error)}`);
    await client.stop();
    throw new Error(`OMP control outcome is uncertain; disconnected without replay. ${String(error)}`);
  }
  private async runControl(
    client: PiRpcClient,
    assertCurrent: () => Promise<void>,
    leafId: string | null,
    action: "reload" | "navigate",
    targetId?: string,
  ): Promise<boolean> {
    await verifyPackagedCommands(await client.getCommands());
    const cwd = await realpath(this.host.cwd);
    await assertCurrent();
    const token = randomUUID();
    const sessionId = this.host.state.sessionId;
    const sessionFile = this.host.state.sessionFile;
    let failure: string | undefined;
    let cancelled: boolean | undefined;
    // OMP delivers the control-result notify asynchronously after the prompt RPC response resolves.
    // Executor form: the project TS lib target predates Promise.withResolvers.
    let resolveAck: (() => void) | undefined;
    const ackReceived = new Promise<void>((resolve) => {
      resolveAck = resolve;
    });
    const subscription = client.onEvent((event) => {
      if (
        ["extension_error", "agent_start", "protocol_error"].includes(event.type) ||
        (event.type === "extension_ui_request" && event.method === "notify" && event.notifyType === "error")
      ) {
        const detail =
          event.type === "extension_ui_request"
            ? `notify-error: ${String((event as { message?: unknown }).message).slice(0, 300)}`
            : event.type === "extension_error"
              ? `extension-error: ${String((event as { message?: unknown }).message).slice(0, 300)}`
              : event.type;
        this.dbg(`runControl failure-event: ${detail}`);
        failure = "OMP reported extension failure or unexpected model activity.";
      }
      if (
        event.type === "extension_ui_request" &&
        event.method === "notify" &&
        typeof event.message === "string" &&
        event.message.startsWith(controlResultPrefix)
      ) {
        try {
          const result: unknown = JSON.parse(event.message.slice(controlResultPrefix.length));
          if (
            typeof result === "object" &&
            result !== null &&
            "token" in result &&
            result.token === token &&
            "cancelled" in result &&
            typeof result.cancelled === "boolean"
          ) {
            cancelled = result.cancelled;
            resolveAck?.();
          }
        } catch {
          failure = "Invalid control result.";
          resolveAck?.();
        }
      }
    });
    try {
      this.host.resetUi();
      this.generation++;
      this.dbg(
        `runControl start: leaf=${leafId} action=${action} target=${targetId} sessionId=${sessionId} sessionFile=${sessionFile} generation=${this.generation}`,
      );
      const disposition = await client.prompt(
        `/${controlCommand} ${JSON.stringify({
          action,
          token,
          cwd,
          sessionId: this.host.state.sessionId,
          leafId,
          targetId,
        })}`,
      );
      this.dbg(
        `runControl prompt done: disposition=${disposition} cancelled=${cancelled} failure=${failure ? "set" : "none"} hostClientOwned=${this.host.client === client}`,
      );
      if (cancelled === undefined) {
        // The ack notify races the prompt response; give it a bounded window before failing.
        const deadline = new Promise<void>((resolve) => setTimeout(resolve, this.host.ackTimeoutMs ?? 5_000));
        await Promise.race([ackReceived, deadline]);
        this.dbg(`runControl ack wait done: cancelled=${cancelled} failure=${failure ? "set" : "none"}`);
      }
      if (cancelled === undefined || failure || this.host.client !== client)
        throw new Error(failure ?? "Missing handled control acknowledgement.");
      await verifyPackagedCommands(await client.getCommands());
      await this.host.refresh();
      const refreshed = this.host.state;
      this.dbg(
        `runControl post-refresh: connected=${refreshed.connected} busy=${refreshed.busy} sessionId=${refreshed.sessionId} sessionFile=${refreshed.sessionFile} sessionIdSame=${refreshed.sessionId === sessionId} sessionFileSame=${refreshed.sessionFile === sessionFile} hostClientOwned=${this.host.client === client} failure=${failure ? "set" : "none"}`,
      );
      if (
        failure ||
        this.host.client !== client ||
        !this.host.state.connected ||
        this.host.state.busy ||
        this.host.state.sessionId !== sessionId ||
        this.host.state.sessionFile !== sessionFile
      )
        throw new Error("OMP resource refresh did not establish a safe idle runtime.");
      this.host.emit({ type: "resources_reloaded", action });
      return cancelled ?? false;
    } catch (error) {
      this.dbg(`runControl threw: ${String(error)}`);
      return this.uncertain(client, error);
    } finally {
      subscription.dispose();
    }
  }
  public async openInTerminal(expectedOrigin?: () => Promise<void>): Promise<void> {
    await this.withForegroundOperation("hand OMP to terminal", async (client, assertCurrent) => {
      const approval = await this.host.context.confirm(
        "Hand this session to OMP in a terminal? The sidebar writer will stop. Return ownership explicitly before resuming here.",
        "Hand Off to Terminal",
      );
      if (!approval) return;
      await expectedOrigin?.();
      await assertCurrent();
      const options = await this.host.terminalOptions();
      await expectedOrigin?.();
      await assertCurrent();
      const root = await this.workspaceRoot();
      const policy = this.policyFingerprint();
      let cleanupUnverified = false;
      const subscription = client.onEvent((event) => {
        if (event.type === "runtime_warning" && event.warningCode === "cleanup-unverified") cleanupUnverified = true;
      });
      // Persist before stopping: integrated terminals can survive an Extension Host reload.
      try {
        await this.persistOwnership(root, assertCurrent, expectedOrigin);
        await this.host.stop();
      } finally {
        subscription.dispose();
      }
      if (cleanupUnverified) {
        const inspected = await this.host.context.confirm(
          "OMP cleanup is unverified. Inspect and stop remaining OMP processes and tools before another writer starts. Continue only after that check.",
          "I Checked: Continue Handoff",
        );
        if (!inspected) return;
      }
      if (
        this.disposed ||
        !this.terminal ||
        root !== (await this.workspaceRoot()) ||
        policy !== this.policyFingerprint() ||
        this.host.client
      )
        throw new Error("Terminal launch origin changed. Return ownership explicitly before retrying.");
      const unsetEnv = [...(options.unsetEnv ?? []), vscodeAnnotationTokenEnvironmentKey];
      const env = buildPiProcessEnvironment(process.env, options.env, unsetEnv);
      const plan = planPiSpawn(
        options.executablePath,
        [...(options.executableArgs ?? []), ...buildRpcArguments(options).slice(2)],
        { cwd: options.cwd, env },
      );
      const terminalEnv: Record<string, string | null | undefined> = buildPiProcessEnvironment({}, options.env);
      for (const key of unsetEnv) terminalEnv[process.platform === "win32" ? key.toUpperCase() : key] = null;
      // Use the normalized executable and argument array, including standard Windows npm shims.
      this.host.context.openTerminal({ cwd: options.cwd, command: plan.command, args: plan.args, env: terminalEnv });
    });
  }
  public async returnFromTerminal(): Promise<boolean> {
    if (this.disposed) throw new Error("OMP control is disposed.");
    return this.host.owned(async () => {
      await this.initializeOwnership();
      if (!this.terminal && !this.persistedOwnership) return false;
      const marker = this.persistedOwnership;
      const root = await this.workspaceRoot();
      if (marker && marker !== "invalid" && marker.root !== root)
        throw new Error("Open the original canonical workspace before returning OMP ownership.");
      const ownership = this.terminal ?? { root, release: acquireOperation(root, "OMP ownership recovery") };
      this.terminal = ownership;
      const policy = this.policyFingerprint();
      const sessionFile = marker && marker !== "invalid" ? marker.sessionFile : this.host.state.sessionFile;
      const sessionId = marker && marker !== "invalid" ? marker.sessionId : this.host.state.sessionId;
      const approval = await this.host.context.confirm(
        marker === "invalid"
          ? "The saved OMP ownership record is invalid. Inspect and stop all OMP terminal processes and tools before clearing it. This does not resume an unverifiable session."
          : "Confirm OMP and its tools stopped. Closure does not prove descendants stopped. Resume sidebar ownership with the current launch settings despite this uncertainty?",
        "Return Ownership",
      );
      if (!approval) return false;
      if (
        this.disposed ||
        ownership !== this.terminal ||
        (await this.workspaceRoot()) !== ownership.root ||
        policy !== this.policyFingerprint()
      )
        throw new Error("Terminal ownership origin changed.");
      const client = this.host.client;
      let cleanupUnverified = false;
      const subscription = client?.onEvent((event) => {
        if (event.type === "runtime_warning" && event.warningCode === "cleanup-unverified") cleanupUnverified = true;
      });
      try {
        if (client) await this.host.stop();
      } finally {
        subscription?.dispose();
      }
      if (cleanupUnverified) {
        const inspected = await this.host.context.confirm(
          "OMP cleanup remains unverified. Inspect and stop remaining processes and tools before returning ownership.",
          "I Checked: Return Ownership",
        );
        if (!inspected) return false;
      }
      if (
        this.disposed ||
        root !== (await this.workspaceRoot()) ||
        policy !== this.policyFingerprint() ||
        this.host.client
      )
        throw new Error("Ownership recovery origin changed.");
      if (marker === "invalid") {
        await this.host.context.workspaceState.update(externalOwnershipKey, undefined);
        this.persistedOwnership = undefined;
        ownership.release();
        this.terminal = undefined;
        this.host.emit({
          type: "runtime_warning",
          message: "Unverifiable ownership was explicitly cleared. Select a saved session before resuming.",
        });
        return false;
      }
      try {
        await this.host.startSession(sessionFile, marker !== undefined && marker.sessionId === undefined, root);
        await verifyPackagedCommands(await this.requireActiveClient().getCommands());
        await this.host.refresh();
        if (
          sessionFile &&
          (this.host.state.sessionFile !== sessionFile ||
            (sessionId !== undefined && this.host.state.sessionId !== sessionId))
        )
          throw new Error("OMP session identity changed while returning ownership.");
        if (this.disposed) throw new Error("OMP control disposed during ownership recovery.");
        await this.host.context.workspaceState.update(externalOwnershipKey, undefined);
        this.persistedOwnership = undefined;
        this.terminal = undefined;
        ownership.release();
        return true;
      } catch (error) {
        try {
          await this.host.stop();
        } finally {
          this.terminal = ownership;
        }
        throw new Error(`Ownership recovery failed. No command was replayed. ${String(error)}`);
      }
    });
  }
  public dispose(): void {
    this.disposed = true;
    this.terminal?.release();
    this.terminal = undefined;
  }
}
