import assert from "node:assert/strict";
import { installVscodeMock } from "./vscodeMock";

const vscode = installVscodeMock();
const subscribe = () => ({ dispose() {} });
vscode.debug = {
  onDidChangeActiveStackItem: subscribe,
  registerDebugAdapterTrackerFactory: subscribe,
  onDidTerminateDebugSession: subscribe,
};
const restored: (() => void)[] = [];
function replace(module: string, name: string, value: unknown): void {
  const exports = require(module);
  const original = exports[name];
  exports[name] = value;
  restored.push(() => {
    exports[name] = original;
  });
}

replace(
  "../vscode/views/sidebarSessions",
  "SidebarSessions",
  class {
    async shutdown() {}
    dispose() {}
  },
);

let failOwnership = false;
let failBridge = false;
let createdRuntime = 0;
replace("../runtimeHost", "createVscodeRuntime", (_context: unknown, logger: unknown) => {
  createdRuntime++;
  return {
    logger,
    async initializeControlOwnership() {
      if (failOwnership) throw Object.assign(new Error("PRIVATE_ACTIVATION_SENTINEL"), { code: "EACCES" });
    },
    async initializeBridge() {
      if (failBridge) throw new Error("PRIVATE_ACTIVATION_SENTINEL");
    },
    clearAnnotations() {},
    broadcastToPi() {
      return 0;
    },
    dispose() {},
  };
});
for (const [module, method] of [
  ["../vscode/chat/chat", "registerPiChat"],
  ["../vscode/commands/editorActions", "registerEditorActions"],
  ["../vscode/views/extensionUiDialogs", "registerExtensionUiDialogs"],
  ["../vscode/commands/piCompatibility", "registerPiCompatibility"],
  ["../vscode/views/sidebar", "registerPiSidebar"],
])
  replace(module!, method!, () => undefined);
const { activate } = require("../extension") as typeof import("../extension");
afterAll(() => {
  for (const restore of restored.reverse()) restore();
  vscode.restore();
});

function context(): any {
  return {
    extensionUri: vscode.Uri.file(process.cwd()),
    subscriptions: [],
    extension: { packageJSON: { version: "0.12.0" } },
  };
}

beforeEach(() => {
  failOwnership = false;
  failBridge = false;
  createdRuntime = 0;
  vscode.outputChannels.length = 0;
});

test("activation registers each workflow command exactly once", async () => {
  const ctx = context();
  const register = vi.spyOn(vscode.commands, "registerCommand");
  try {
    await activate(ctx);
    for (const id of [
      "omp.fixWorkspaceDiagnostics",
      "omp.repairFailedTest",
      "omp.askDebugContext",
      "omp.askReviewFinding",
      "omp.fixReviewFinding",
      "omp.reviewChanges",
      "omp.reviewStagedChanges",
      "omp.showReviewFindings",
      "omp.showStagedFindings",
      "omp.openSettings",
    ]) {
      assert.equal(register.mock.calls.filter(([command]) => command === id).length, 1, id);
    }
  } finally {
    register.mockRestore();
    for (const subscription of ctx.subscriptions) subscription.dispose();
  }
});

test("activation owns exactly one OMP log channel before ownership and inline completion reuses it", async () => {
  const ctx = context();
  const api = await activate(ctx);
  assert.equal(createdRuntime, 1);
  assert.equal(vscode.outputChannels.length, 1);
  const channel = vscode.outputChannels[0];
  assert.equal(channel.name, "OMP");
  assert.deepEqual(channel.options, { log: true });
  assert.equal(api.broadcast("test", {}), 0);
  assert.deepEqual(channel.shown, []);
  assert.match(channel.records[0].message, /"extensionVersion":"0.12.0"/);
  assert.match(channel.records.at(-1).message, /"result":"ready"/);
  for (const subscription of ctx.subscriptions) subscription.dispose();
  assert.equal(channel.disposeCalls, 1);
});

test.each(["ownership", "bridge"])(
  "activation failure logs safe %s stage without masking the original failure",
  async (stage) => {
    failOwnership = stage === "ownership";
    failBridge = stage === "bridge";
    const ctx = context();
    await assert.rejects(activate(ctx), /PRIVATE_ACTIVATION_SENTINEL/);
    const channel = vscode.outputChannels[0];
    const failure = channel.records.at(-1);
    assert.equal(failure.level, "error");
    assert.match(failure.message, new RegExp(`"stage":"${stage}"`));
    assert.match(failure.message, /"result":"failed"/);
    assert.ok(!JSON.stringify(channel.records).includes("PRIVATE_ACTIVATION_SENTINEL"));
    assert.deepEqual(channel.shown, []);
    if (stage === "ownership") assert.equal(createdRuntime, 1);
    for (const subscription of ctx.subscriptions) subscription.dispose();
  },
);

test("channel creation failure does not prevent activation", async () => {
  const create = vscode.window.createOutputChannel;
  vscode.window.createOutputChannel = () => {
    throw new Error("channel unavailable");
  };
  const ctx = context();
  try {
    await activate(ctx);
    assert.equal(createdRuntime, 1);
  } finally {
    vscode.window.createOutputChannel = create;
    for (const subscription of ctx.subscriptions) subscription.dispose();
  }
});
