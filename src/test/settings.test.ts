import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { installVscodeMock, MockUri } from "./vscodeMock";

interface ConfigurationGroup {
  id: string;
  title: string;
  order: number;
  properties: Record<string, Record<string, unknown>>;
}
const manifest = JSON.parse(readFileSync(path.resolve("package.json"), "utf8")) as {
  contributes: {
    configuration: ConfigurationGroup[];
    commands: { command: string; title: string; category: string; icon?: string }[];
    menus: Record<string, { command: string; when: string; group: string }[]>;
  };
};

test("OMP Settings categories preserve every supported property contract", () => {
  const groups = manifest.contributes.configuration;
  assert.deepEqual(
    groups.map((group) => group.id),
    ["omp.general", "omp.permissions", "omp.editor"],
  );
  assert.deepEqual(
    groups.map((group) => group.title),
    ["General", "Permissions", "Editor"],
  );
  assert.deepEqual(
    groups.map((group) => group.order),
    [1, 2, 3],
  );
  const properties = Object.assign({}, ...groups.map((group) => group.properties));
  const expected = {
    "omp.executablePath": { type: "string", default: "omp" },
    "omp.executableArgs": { type: "array", default: [], items: { type: "string" } },
    "omp.provider": { type: "string", default: "" },
    "omp.model": { type: "string", default: "" },
    "omp.thinkingLevel": {
      type: "string",
      default: "default",
      enum: ["default", "off", "minimal", "low", "medium", "high", "xhigh", "max"],
    },
    "omp.sensitiveContextNames": {
      type: "array",
      default: [".env", "credential", "secret", "id_rsa", "id_ed25519"],
      items: { type: "string" },
    },
    "omp.annotations.initialState": { type: "string", default: "collapsed", enum: ["collapsed", "expanded"] },
    "omp.inlineCompletions.enabled": { type: "boolean", default: false },
    "omp.inlineCompletions.debounceMilliseconds": { type: "number", default: 650, minimum: 100, maximum: 5000 },
    "omp.inlineCompletions.minimumPrefixLength": { type: "number", default: 3, minimum: 0, maximum: 100 },
    "omp.inlineCompletions.excludedLanguages": {
      type: "array",
      default: ["plaintext", "scminput"],
      items: { type: "string" },
    },
  };
  assert.deepEqual(Object.keys(properties).sort(), Object.keys(expected).sort());
  assert.equal(properties["omp.approveProjectResources"], undefined);
  assert.equal(
    groups.reduce((count, group) => count + Object.keys(group.properties).length, 0),
    11,
  );
  for (const [key, contract] of Object.entries(expected)) {
    const { description, markdownDescription, order, ...actual } = properties[key];
    assert.deepEqual(actual, contract, key);
    assert.ok(description || markdownDescription, key);
    assert.ok(!/\bPi\b/.test(String(description ?? markdownDescription ?? "")), `${key} copy must not mention Pi`);
    assert.ok(Number.isInteger(order), key);
  }
});

test("OMP Settings uses the single standard gear destination in the title overflow group", () => {
  const destinations = [["omp.openSettings", "OMP Settings", "configuration@10"]];
  for (const [id, title, group] of destinations) {
    const entries = manifest.contributes.menus["view/title"].filter((item) => item.command === id);
    assert.deepEqual(entries, [{ command: id, when: "view == omp.chatView", group }]);
    assert.ok(!group.startsWith("navigation"), "Settings must not have standalone title buttons");
    const command = manifest.contributes.commands.find((item) => item.command === id);
    assert.equal(command?.title, title);
    assert.equal(command?.category, "OMP");
    assert.equal(command?.icon, "$(gear)");
  }
  assert.equal(
    manifest.contributes.menus["view/title"].some((item) => /openPiConfiguration|openNativeSettings/i.test(item.command)),
    false,
  );
  const sidebar = readFileSync(path.resolve("src/vscode/views/sidebar.ts"), "utf8");
  const more = sidebar.slice(
    sidebar.indexOf("private async showMoreActions("),
    sidebar.indexOf("private assertSettingsIdle("),
  );
  assert.ok(more.length > 0);
  for (const [id] of destinations) assert.ok(!more.includes(id), "Composer More must not duplicate global settings");
});

test("registerOmpSettingsCommand opens the native VS Code settings page for this extension", async () => {
  const vscode = installVscodeMock();
  const { registerOmpSettingsCommand } =
    require("../vscode/settings/ompSettings") as typeof import("../vscode/settings/ompSettings");
  const commands: unknown[][] = [];
  vscode.commands.executeCommand = async (...args: unknown[]) => commands.push(args);
  vscode.workspace.getConfiguration = () => {
    throw new Error("The settings command must not read or write setting values");
  };
  const context = {
    extensionUri: MockUri.file(process.cwd()),
    subscriptions: [] as import("vscode").Disposable[],
  } as unknown as import("vscode").ExtensionContext;
  try {
    registerOmpSettingsCommand(context);
    await vscode.registrations.get("omp.openSettings")();
    assert.deepEqual(commands, [["workbench.action.openSettings", "@ext:liyang.omp-vscode"]]);
    assert.equal(vscode.registrations.has("omp.openPiConfiguration"), false);
    assert.equal(vscode.registrations.has("omp.openNativeSettings"), false);
  } finally {
    for (const disposable of context.subscriptions) disposable.dispose();
    vscode.restore();
  }
});

test("restart command preserves Sidebar guards and cleanup while returning cancellation or completion", async () => {
  const vscode = installVscodeMock();
  vscode.window.registerWebviewViewProvider = () => ({ dispose() {} });
  delete require.cache[require.resolve("../vscode/views/sidebar")];
  const { registerPiSidebar } = require("../vscode/views/sidebar") as typeof import("../vscode/views/sidebar");
  const subscription = () => ({ dispose() {} });
  const calls: string[] = [];
  let outcome: boolean | Error = false;
  const runtime = {
    currentState: { connected: true },
    clientGeneration: 7,
    currentCwd: process.cwd(),
    onEvent: subscription,
    onDidChangeState: subscription,
    restartSessionProcess: async () => {
      calls.push("restart");
      if (outcome instanceof Error) throw outcome;
      return outcome;
    },
  };
  const context = {
    workspaceState: { get: () => undefined, update: async () => {} },
    extensionUri: MockUri.file("/extension"),
    subscriptions: [] as import("vscode").Disposable[],
  };
  const provider = registerPiSidebar(
    context as unknown as import("vscode").ExtensionContext,
    runtime as unknown as import("../runtimeHost").VscodeRuntime,
  ) as unknown as {
    isForegroundRequestActive(): boolean;
    proposals: { clear(): void };
    clearToolMessages(): void;
    attachments: { clearPins(): void };
    syncMessagesFromPi(...args: unknown[]): Promise<void>;
    postState(): void;
    retryRequest: unknown;
  };
  provider.isForegroundRequestActive = () => false;
  provider.proposals.clear = () => calls.push("proposals");
  provider.clearToolMessages = () => calls.push("tools");
  provider.attachments.clearPins = () => calls.push("pins");
  provider.syncMessagesFromPi = async (...args: unknown[]) => {
    assert.deepEqual(args, [false, undefined, "history-refresh", true]);
    calls.push("history");
  };
  provider.postState = () => calls.push("state");
  const retry = {};
  provider.retryRequest = retry;
  try {
    const restart = vscode.registrations.get("omp.restartResources");
    assert.equal(await restart(), false);
    assert.deepEqual(calls, ["restart"]);
    assert.equal(provider.retryRequest, retry);
    outcome = new Error("Restart failed");
    await assert.rejects(restart(), /Restart failed/);
    assert.deepEqual(calls, ["restart", "restart"]);
    assert.equal(provider.retryRequest, retry);
    provider.isForegroundRequestActive = () => true;
    await assert.rejects(restart(), /Wait for OMP/);
    assert.deepEqual(calls, ["restart", "restart"]);
    provider.isForegroundRequestActive = () => false;
    outcome = true;
    calls.length = 0;
    assert.equal(await restart(), true);
    assert.deepEqual(calls, ["restart", "proposals", "tools", "pins", "history", "state"]);
    assert.equal(provider.retryRequest, undefined);
  } finally {
    for (const disposable of context.subscriptions) disposable.dispose();
    vscode.restore();
  }
});
