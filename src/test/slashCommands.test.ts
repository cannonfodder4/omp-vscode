import assert from "node:assert/strict";
import { discoverSlashCommands, parseSidebarSlashCommand, sidebarSlashCommands } from "../slashCommands";
import { installVscodeMock, MockUri } from "./vscodeMock";

const vscode = installVscodeMock();
vscode.window.registerWebviewViewProvider = () => ({ dispose() {} });
const { registerPiSidebar } = require("../vscode/views/sidebar") as typeof import("../vscode/views/sidebar");
afterAll(() => vscode.restore());

test("the local slash catalog has unique names and parses only complete local command names", () => {
  assert.equal(new Set(sidebarSlashCommands.map((command) => command.name)).size, sidebarSlashCommands.length);
  for (const command of sidebarSlashCommands) {
    assert.ok(command.description);
    assert.deepEqual(parseSidebarSlashCommand(` /${command.name} \n`), { name: command.name, arguments: "" });
  }
  assert.deepEqual(parseSidebarSlashCommand("/compact Keep the API\nand tests"), {
    name: "compact",
    arguments: "Keep the API\nand tests",
  });
  for (const text of ["/", "/newer", "/skill:review", "/custom", "explain /model", "/MODEL"])
    assert.equal(parseSidebarSlashCommand(text), undefined, text);
});

test("discovery preserves exact OMP skill names and excludes local collisions and internal commands", () => {
  const commands = [
    { name: "skill:review", description: "Review code", source: "skill" },
    { name: "skill:review", source: "skill" },
    { name: "template", source: "prompt" },
    { name: "skill:not-a-skill", source: "extension" },
    { name: "new", source: "extension" },
    { name: "vscode-omp-control", source: "extension" },
    { name: "VSCODE-OMP-CONTROL", source: "skill" },
    { name: "bad name", source: "skill" },
    { name: "/bad", source: "skill" },
    { name: "x".repeat(201), source: "skill" },
    { name: 3 },
  ];
  assert.deepEqual(
    discoverSlashCommands(commands).map((command) => command.name),
    ["skill:review", "template", "skill:not-a-skill"],
  );
  assert.deepEqual(discoverSlashCommands(commands, true), [
    { name: "skill:review", description: "Review code", source: "skill" },
  ]);
});

function fixture(connected = true) {
  const posted: any[] = [];
  const calls: unknown[][] = [];
  const stateListeners = new Set<() => void>();
  const eventListeners = new Set<(event: { type: string }) => void>();
  const runtime: any = {
    currentCwd: process.cwd(),
    clientGeneration: 1,
    currentState: {
      connected,
      busy: false,
      sessionId: "slash-session",
      commands: [],
      availableModels: [{ provider: "test", id: "model", name: "Test model" }],
      availableThinkingLevels: ["off", "high"],
    },
    hasPendingExtensionDialogs: false,
    onDidChangeState: (listener: () => void) => {
      stateListeners.add(listener);
      return { dispose: () => stateListeners.delete(listener) };
    },
    onEvent: (listener: (event: { type: string }) => void) => {
      eventListeners.add(listener);
      return { dispose: () => eventListeners.delete(listener) };
    },
    ensureStarted: async () => {
      calls.push(["start"]);
      runtime.currentState.connected = true;
    },
    setModel: async (...args: unknown[]) => calls.push(["setModel", ...args]),
    setThinkingLevel: async (...args: unknown[]) => calls.push(["setThinkingLevel", ...args]),
    prompt: async () => assert.fail("A local slash command must not send a model prompt"),
  };
  const context: any = {
    extensionUri: MockUri.file(process.cwd()),
    workspaceState: { get: () => undefined, update: async () => {} },
    subscriptions: [],
  };
  const provider = registerPiSidebar(context, runtime) as any;
  provider.postState = () => {};
  provider.scheduleState = () => {};
  provider.postMessage = (message: unknown) => posted.push(message);
  provider.postNotice = (...args: unknown[]) => posted.push({ type: "notice", args });
  provider.navigate = (type: string) => posted.push({ type });
  provider.runRequest = async () => assert.fail("A local slash command must not run an agent request");
  vscode.window.showQuickPick = async () => undefined;
  vscode.commands.executeCommand = async (...args: unknown[]) => calls.push(args);
  return {
    provider,
    runtime,
    calls,
    posted,
    emit: () => {
      for (const listener of stateListeners) listener();
    },
    event: (type: string) => {
      for (const listener of eventListeners) listener({ type });
    },
    dispose: () => {
      for (const disposable of context.subscriptions) disposable.dispose();
    },
  };
}

interface RewindEntry {
  readonly id: string;
  readonly parentId?: string | null;
  readonly type?: string;
  readonly role?: string;
  readonly text: string;
  readonly label?: string;
  readonly depth: number;
}

interface RewindTree {
  readonly leafId: string | null;
  readonly entries: readonly RewindEntry[];
}

interface RewindItem {
  readonly label: string;
  readonly description?: string;
  readonly detail: string;
  readonly entryId: string;
}

test("/rewind is a local command that rejects arguments", async () => {
  assert.ok(sidebarSlashCommands.some((command) => command.name === "rewind"));
  assert.deepEqual(parseSidebarSlashCommand("/rewind"), { name: "rewind", arguments: "" });
  const f = fixture();
  try {
    await assert.rejects(f.provider.send("/rewind extra", 1), /does not accept arguments/);
    assert.deepEqual(f.calls, []);
    assert.deepEqual(f.posted, []);
  } finally {
    f.dispose();
  }
});

test("/rewind lists only user messages and restores the selected draft after navigation", async () => {
  const f = fixture();
  try {
    const events: string[] = [];
    const originalPostMessage = f.provider.postMessage;
    f.provider.postMessage = (message: unknown) => {
      if (typeof message === "object" && message !== null && "type" in message && typeof message.type === "string")
        events.push(message.type);
      originalPostMessage(message);
    };
    f.provider.finishSessionTransition = async (status: string) => {
      events.push(`finish:${status}`);
    };
    const tree: RewindTree = {
      leafId: "u2",
      entries: [
        { id: "u1", parentId: null, type: "message", role: "user", text: "first request", label: "First label", depth: 0 },
        { id: "a1", parentId: "u1", type: "message", role: "assistant", text: "answer", label: "Answer", depth: 1 },
        { id: "tool1", parentId: "a1", type: "message", role: "toolResult", text: "tool", label: "Tool", depth: 2 },
        { id: "u2", parentId: "u1", type: "message", role: "user", text: "follow up", label: "Second label", depth: 1 },
        {
          id: "u3",
          parentId: "tool1",
          type: "message",
          role: "user",
          text: "abandoned branch",
          label: "Abandoned label",
          depth: 3,
        },
      ],
    };
    let pickItems: RewindItem[] = [];
    let pickOptions: Record<string, unknown> = {};
    vscode.window.showQuickPick = (async (
      items: RewindItem[],
      options: Record<string, unknown>,
    ) => {
      pickItems = items;
      pickOptions = options;
      return items[0];
    }) as unknown as typeof vscode.window.showQuickPick;
    let selectedAction: unknown;
    f.runtime.chooseSessionBranch = async (select: (tree: RewindTree) => Promise<unknown>) => {
      selectedAction = await select(tree);
      assert.deepEqual(selectedAction, { action: "navigate", targetId: "u1" });
      return { cancelled: false, text: "first request" };
    };
    await f.provider.send("/rewind", 7);
    assert.deepEqual(pickItems.map((item) => item.entryId), ["u1", "u2"]); // u3 is on an abandoned branch
    assert.ok(!pickItems.some((item) => item.entryId === "u3"));
    assert.deepEqual(pickItems.map((item) => item.label), ["user: first request", "  ● user: follow up"]);
    assert.deepEqual(pickItems.map((item) => item.description), ["First label", "Second label"]);
    assert.deepEqual(pickItems.map((item) => item.detail), ["u1", "u2"]);
    assert.equal(pickOptions.title, "OMP rewind · Select a user message");
    assert.equal(pickOptions.matchOnDescription, true);
    assert.deepEqual(events, ["finish:OMP conversation rewound", "clearInput", "restoreBranchDraft"]);
    assert.deepEqual(f.posted, [
      { type: "clearInput", expectedText: "/rewind", expectedRevision: 7 },
      { type: "restoreBranchDraft", text: "first request", expectedRevision: 8 },
    ]);
    assert.deepEqual(f.calls, []);
  } finally {
    f.dispose();
  }
});

test("/rewind after rewinding hides messages that were cut off by the previous rewind", async () => {
  const f = fixture();
  try {
    // After rewinding to "follow up"'s parent, the active leaf is u1: "follow up" was cut off.
    const tree: RewindTree = {
      leafId: "u1",
      entries: [
        { id: "u1", parentId: null, type: "message", role: "user", text: "first request", label: "First label", depth: 0 },
        { id: "a1", parentId: "u1", type: "message", role: "assistant", text: "answer", label: "Answer", depth: 1 },
        { id: "u2", parentId: "a1", type: "message", role: "user", text: "follow up", label: "Second label", depth: 2 },
      ],
    };
    let pickItems: RewindItem[] = [];
    f.provider.finishSessionTransition = async () => {};
    vscode.window.showQuickPick = (async (items: RewindItem[]) => {
      pickItems = items;
      return items[0];
    }) as unknown as typeof vscode.window.showQuickPick;
    f.runtime.chooseSessionBranch = async (select: (tree: RewindTree) => Promise<unknown>) => {
      const selected = await select(tree);
      assert.deepEqual(selected, { action: "navigate", targetId: "u1" });
      return { cancelled: false, text: "first request" };
    };
    await f.provider.send("/rewind", 11);
    assert.deepEqual(pickItems.map((item) => item.entryId), ["u1"]);
    assert.deepEqual(f.posted, [
      { type: "clearInput", expectedText: "/rewind", expectedRevision: 11 },
      { type: "restoreBranchDraft", text: "first request", expectedRevision: 12 },
    ]);
  } finally {
    f.dispose();
  }
});
test("/rewind cancellation rejects the draft without a session transition", async () => {
  const f = fixture();
  try {
    const transitions: unknown[] = [];
    f.provider.finishSessionTransition = async (...args: unknown[]) => {
      transitions.push(args);
    };
    let selected: unknown = "unset";
    vscode.window.showQuickPick = (async () => undefined) as unknown as typeof vscode.window.showQuickPick;
    f.runtime.chooseSessionBranch = async (select: (tree: RewindTree) => Promise<unknown>) => {
      selected = await select({
        leafId: "u1",
        entries: [{ id: "u1", role: "user", text: "message", label: "Label", depth: 0 }],
      });
      return { cancelled: true };
    };
    await f.provider.send("/rewind", 9);
    assert.equal(selected, undefined);
    assert.deepEqual(f.posted, [{ type: "sendRejected" }]);
    assert.deepEqual(transitions, []);
    assert.deepEqual(f.calls, []);
  } finally {
    f.dispose();
  }
});

test("/rewind explains when no user messages are available", async () => {
  const f = fixture();
  const originalShowInformationMessage = vscode.window.showInformationMessage;
  try {
    const infoMessages: unknown[][] = [];
    vscode.window.showInformationMessage = (async (...args: unknown[]) => {
      infoMessages.push(args);
    }) as unknown as typeof vscode.window.showInformationMessage;
    let quickPickCalled = false;
    vscode.window.showQuickPick = (async () => {
      quickPickCalled = true;
      return undefined;
    }) as unknown as typeof vscode.window.showQuickPick;
    const transitions: unknown[] = [];
    f.provider.finishSessionTransition = async (...args: unknown[]) => {
      transitions.push(args);
    };
    let selected: unknown = "unset";
    f.runtime.chooseSessionBranch = async (select: (tree: RewindTree) => Promise<unknown>) => {
      selected = await select({
        leafId: "a1",
        entries: [{ id: "a1", role: "assistant", text: "answer", label: "Answer", depth: 0 }],
      });
      return { cancelled: true };
    };
    await f.provider.send("/rewind", 3);
    assert.equal(selected, undefined);
    assert.equal(quickPickCalled, false);
    assert.deepEqual(infoMessages, [["No user messages are available to rewind to."]]);
    assert.deepEqual(f.posted, [{ type: "sendRejected" }]);
    assert.deepEqual(transitions, []);
    assert.deepEqual(f.calls, []);
  } finally {
    vscode.window.showInformationMessage = originalShowInformationMessage;
    f.dispose();
  }
});

for (const [command, method] of [
  ["new", "newSession"],
  ["model", "pickModel"],
  ["thinking", "pickThinkingLevel"],
  ["resume", "quickSwitchSession"],
  ["reconnect", "reconnect"],
  ["reload", "reloadResources"],
] as const) {
  for (const entry of ["send", "sendInNewSession"]) {
    test(`/${command} uses the existing host route from ${entry} without a model request`, async () => {
      const f = fixture();
      try {
        f.provider[method] = async () => {
          f.calls.push([method]);
          return true;
        };
        const text = `/${command} `;
        await f.provider[entry](text, 7);
        assert.deepEqual(f.calls, [[method]]);
        assert.ok(
          f.posted.some(
            (message) =>
              message.type === "clearInput" && message.expectedText === text && message.expectedRevision === 7,
          ),
        );
        if (command === "new") assert.ok(f.posted.some((message) => message.type === "showSessionDetail"));
      } finally {
        f.dispose();
      }
    });
  }
}

for (const [command, action] of [
  ["settings", "omp.openSettings"],
  ["session", undefined],
] as const) {
  test(`/${command} remains process-free while disconnected`, async () => {
    const f = fixture(false);
    try {
      await f.provider.send(`/${command}`, 5);
      assert.deepEqual(f.calls, action ? [[action]] : []);
      assert.equal(f.runtime.currentState.connected, false);
      if (!action) assert.equal(f.posted[0].type, "showConversationDetails");
      assert.equal(f.posted.at(-1).type, "clearInput");
    } finally {
      f.dispose();
    }
  });
}

test("/model starts OMP only on execution and then uses the existing guarded picker", async () => {
  const f = fixture(false);
  try {
    vscode.window.showQuickPick = async (items: any[], options: any) => {
      assert.deepEqual(f.calls, [["start"]]);
      assert.equal(options.title, "Choose OMP Model");
      return items[0];
    };
    await f.provider.send("/model", 2);
    assert.deepEqual(f.calls, [["start"], ["setModel", "test", "model"]]);
  } finally {
    f.dispose();
  }
});

for (const command of ["skills", "commands"]) {
  test(`/${command} discovers OMP resources and inserts a revision-bound command without executing it`, async () => {
    const f = fixture(false);
    try {
      f.runtime.currentState.commands = [
        { name: "skill:review", description: "Review code", source: "skill" },
        { name: "template", source: "prompt" },
        { name: "extension", source: "extension" },
        { name: "settings", source: "extension" },
        { name: "vscode-omp-control", source: "extension" },
      ];
      vscode.window.showQuickPick = async (items: any[], options: any) => {
        assert.deepEqual(f.calls, [["start"]]);
        assert.equal(options.title, command === "skills" ? "OMP Skills" : "OMP Commands, Prompts, and Skills");
        assert.equal(options.matchOnDetail, true);
        assert.equal(options.matchOnDescription, true);
        assert.deepEqual(
          items.map((item) => item.command),
          command === "skills" ? ["skill:review"] : ["skill:review", "template", "extension"],
        );
        return items[0];
      };
      await f.provider.send(`/${command} `, 11);
      assert.deepEqual(f.posted, [
        { type: "setInput", text: "/skill:review ", expectedText: `/${command} `, expectedRevision: 11 },
        { type: "sendRejected" },
      ]);
    } finally {
      f.dispose();
    }
  });
}

test("cancelling /skills keeps the command draft and releases pending submission", async () => {
  const f = fixture();
  try {
    f.runtime.currentState.commands = [{ name: "skill:review", source: "skill" }];
    await f.provider.send("/skills", 4);
    assert.deepEqual(f.posted, [{ type: "sendRejected" }]);
    assert.deepEqual(f.calls, []);
  } finally {
    f.dispose();
  }
});

test("empty skill discovery explains configuration and reload without changing approval or sending a prompt", async () => {
  const f = fixture();
  try {
    await f.provider.send("/skills", 4);
    assert.equal(f.posted[0].type, "notice");
    assert.match(f.posted[0].args[0], /OMP skill configuration.*\/reload/);
    assert.deepEqual(f.posted.at(-1), { type: "sendRejected" });
    assert.deepEqual(f.calls, []);
  } finally {
    f.dispose();
  }
});

for (const transition of ["session", "client", "busy", "reset", "view"]) {
  test(`/skills rejects a stale ${transition} while choosing a skill`, async () => {
    const f = fixture();
    try {
      f.runtime.currentState.commands = [{ name: "skill:review", source: "skill" }];
      vscode.window.showQuickPick = async (items: any[]) => {
        if (transition === "session") f.runtime.currentState.sessionId = "other";
        if (transition === "client") f.runtime.clientGeneration++;
        if (transition === "busy") f.runtime.currentState.busy = true;
        if (transition === "reset") f.event("extension_ui_reset");
        if (transition === "view") f.provider.view = {};
        f.emit();
        return items[0];
      };
      await assert.rejects(f.provider.send("/skills", 3), /changed|Wait for OMP/);
      assert.equal(
        f.posted.some((message) => message.type === "setInput"),
        false,
      );
    } finally {
      f.dispose();
    }
  });
}

for (const blocker of ["busy", "attachments", "dialogs", "queue", "pendingQueue", "background", "prepared"]) {
  test(`local commands reject ${blocker} before starting OMP or opening controls`, async () => {
    const f = fixture(false);
    let release: (() => void) | undefined;
    try {
      if (blocker === "busy") f.runtime.currentState.busy = true;
      if (blocker === "attachments") f.provider.attachments.attachments.push({ id: "a", label: "a", content: "keep" });
      if (blocker === "dialogs") f.runtime.hasPendingExtensionDialogs = true;
      if (blocker === "queue") f.runtime.currentState.queue = { steering: ["pending"], followUp: [] };
      if (blocker === "pendingQueue") f.runtime.currentState.pendingQueue = { steering: [], followUp: [{}] };
      if (blocker === "background") release = f.provider.backgroundSubmissionGate.acquire();
      if (blocker === "prepared") f.provider.preparedEditorRequest = { id: "prepared" };
      await assert.rejects(f.provider.sendSlashCommand("/skills", 3), /Wait for OMP|Remove attachments|editor action/);
      assert.deepEqual(f.calls, []);
      assert.equal(
        f.posted.some((message) => message.type === "setInput" || message.type === "clearInput"),
        false,
      );
    } finally {
      release?.();
      f.dispose();
    }
  });
}

for (const change of ["workspace", "view", "prepared", "busy", "disposed"]) {
  test(`cold slash execution rejects a changed ${change} after startup`, async () => {
    const f = fixture(false);
    try {
      f.runtime.ensureStarted = async () => {
        f.runtime.currentState.connected = true;
        if (change === "workspace") f.runtime.currentCwd += "/other";
        if (change === "view") f.provider.view = {};
        if (change === "prepared") f.provider.preparedEditorRequest = { id: "new-action" };
        if (change === "busy") f.runtime.currentState.busy = true;
        if (change === "disposed") f.provider.dispose();
      };
      await assert.rejects(f.provider.send("/skills", 8), /changed|Wait for OMP/);
      assert.equal(
        f.posted.some((message) => message.type === "setInput" || message.type === "clearInput"),
        false,
      );
    } finally {
      f.dispose();
    }
  });
}

test("unknown arguments and reserved controls cannot fall through to a model request", async () => {
  const f = fixture(false);
  try {
    for (const text of ["/new prompt text", "/model provider/model", "/skills review", "/settings extra"])
      await assert.rejects(f.provider.send(text, 1), /does not accept arguments/);
    for (const text of ["/vscode-omp-control {}", " /VSCODE-OMP-CONTROL {}"])
      await assert.rejects(f.provider.send(text, 1), /Internal OMP controls/);
    assert.deepEqual(f.calls, []);
    assert.deepEqual(f.posted, []);
  } finally {
    f.dispose();
  }
});

test("/compact clears only after acceptance and a cancelled /reload retains its draft", async () => {
  const f = fixture();
  try {
    f.provider.compact = async (instructions: string, accepted: () => void) => {
      assert.equal(instructions, "Preserve tests");
      assert.deepEqual(f.posted, []);
      accepted();
    };
    await f.provider.send("/compact Preserve tests", 4);
    assert.deepEqual(f.posted, [{ type: "clearInput", expectedText: "/compact Preserve tests", expectedRevision: 4 }]);
    f.posted.length = 0;
    f.provider.reloadResources = async () => false;
    await f.provider.send("/reload", 5);
    assert.deepEqual(f.posted, [{ type: "sendRejected" }]);
  } finally {
    f.dispose();
  }
});
