import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm, stat, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { listRecentPiSessions, piSessionKey } from "../pi/sessions/sessionHistory";

function session(entries: readonly Record<string, unknown>[]): string {
  return entries.map((entry) => JSON.stringify(entry)).join("\n") + "\n";
}

test("recent OMP sessions are workspace-scoped, newest-first, and use names before prompts", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-session-history-"));
  const workspace = path.join(root, "workspace");
  const otherWorkspace = path.join(root, "other");
  const sessions = path.join(root, "sessions");
  await Promise.all([mkdir(workspace), mkdir(otherWorkspace), mkdir(sessions)]);
  try {
    const older = path.join(sessions, "older.jsonl");
    const newer = path.join(sessions, "newer.jsonl");
    const foreign = path.join(sessions, "foreign.jsonl");
    await writeFile(
      older,
      session([
        { type: "session", version: 3, id: "older-id", cwd: workspace },
        {
          type: "message",
          id: "1",
          parentId: null,
          message: {
            role: "user",
            content: [
              {
                type: "text",
                text: "<<<PI_VSCODE_CONTEXT_START: src/sidebar.ts>>>\nconst context = true;\n<<<PI_VSCODE_CONTEXT_END>>>\n<<<PI_VSCODE_REQUEST_START>>>\nFix the sidebar\n<<<PI_VSCODE_REQUEST_END>>>",
              },
            ],
          },
        },
      ]),
    );
    await writeFile(
      newer,
      session([
        { type: "session", version: 3, id: "newer-id", cwd: workspace },
        { type: "message", id: "1", parentId: null, message: { role: "user", content: "Initial prompt" } },
        { type: "session_info", id: "2", parentId: "1", name: "Named conversation" },
      ]),
    );
    await writeFile(
      foreign,
      session([
        { type: "session", version: 3, id: "foreign-id", cwd: otherWorkspace },
        { type: "message", id: "1", parentId: null, message: { role: "user", content: "Do not show" } },
      ]),
    );
    const now = new Date();
    await utimes(older, new Date(now.getTime() - 2_000), new Date(now.getTime() - 2_000));
    await utimes(newer, new Date(now.getTime() - 1_000), new Date(now.getTime() - 1_000));
    await utimes(foreign, now, now);

    const result = await listRecentPiSessions(newer, workspace);
    assert.ok(result);
    assert.deepEqual(
      result.map((item) => ({ id: item.sessionId, title: item.title })),
      [
        { id: "newer-id", title: "Named conversation" },
        { id: "older-id", title: "Fix the sidebar" },
      ],
    );
    assert.equal(result[0]?.key, piSessionKey(newer));
    assert.match(result[0]?.key ?? "", /^[a-f0-9]{24}$/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("recent OMP sessions use slash commands instead of expanded skill blocks as prompt titles", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-session-skill-titles-"));
  const workspace = path.join(root, "workspace");
  const sessions = path.join(root, "sessions");
  await Promise.all([mkdir(workspace), mkdir(sessions)]);
  try {
    const skillBlock =
      '<skill name="write-plans" location="/skills/write-plans/SKILL.md">\n' +
      "References are relative to /skills/write-plans.\n\n# Internal instructions\n</skill>";
    const request = `${skillBlock}\n\nDraft a plan\nfor the release`;
    const cases = [
      { id: "with-args", content: request, title: "/skill:write-plans Draft a plan for the release" },
      {
        id: "skill-only",
        content: [{ type: "text", text: skillBlock }],
        title: "/skill:write-plans",
      },
      {
        id: "with-image",
        content: [
          { type: "text", text: request },
          { type: "image", data: "a".repeat(300_000), mimeType: "image/png" },
        ],
        title: "/skill:write-plans Draft a plan for the release",
      },
      { id: "named", content: request, name: "Release planning", title: "Release planning" },
      {
        id: "literal-xml",
        content: '<skill name="example">\nExample XML\n</skill>',
        title: '<skill name="example"> Example XML </skill>',
      },
    ];
    await Promise.all(
      cases.map(({ id, content, name }) =>
        writeFile(
          path.join(sessions, `${id}.jsonl`),
          session([
            { type: "session", version: 3, id, cwd: workspace },
            { type: "message", id: "1", parentId: null, message: { role: "user", content } },
            ...(name ? [{ type: "session_info", id: "2", parentId: "1", name }] : []),
          ]),
        ),
      ),
    );

    const result = await listRecentPiSessions(path.join(sessions, "with-args.jsonl"), workspace);
    assert.ok(result);
    assert.deepEqual(
      new Map(result.map(({ sessionId, title }) => [sessionId, title])),
      new Map(cases.map(({ id, title }) => [id, title])),
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("recent OMP sessions rank every directory entry before capping metadata reads", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-session-order-"));
  const workspace = path.join(root, "workspace");
  const sessions = path.join(root, "sessions");
  await Promise.all([mkdir(workspace), mkdir(sessions)]);
  try {
    await Promise.all(
      Array.from({ length: 501 }, (_, index) =>
        writeFile(
          path.join(sessions, `${String(index).padStart(3, "0")}.jsonl`),
          session([
            { type: "session", version: 3, id: `session-${index}`, cwd: workspace },
            { type: "message", id: "1", parentId: null, message: { role: "user", content: `Prompt ${index}` } },
          ]),
        ),
      ),
    );
    const directoryOrder = await readdir(sessions);
    const newest = path.join(sessions, directoryOrder.at(-1)!);
    const future = new Date(Date.now() + 60_000);
    await utimes(newest, future, future);

    const result = await listRecentPiSessions(newest, workspace, 1);
    assert.ok(result);
    assert.equal(result[0]?.path, newest);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("recent OMP sessions validate workspace headers before limiting candidates", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-session-workspace-cap-"));
  const workspace = path.join(root, "workspace");
  const otherWorkspace = path.join(root, "other");
  const sessions = path.join(root, "sessions");
  await Promise.all([mkdir(workspace), mkdir(otherWorkspace), mkdir(sessions)]);
  try {
    const matching = path.join(sessions, "matching.jsonl");
    await writeFile(
      matching,
      session([
        { type: "session", version: 3, id: "matching", cwd: workspace },
        { type: "message", id: "1", parentId: null, message: { role: "user", content: "Matching prompt" } },
      ]),
    );
    await Promise.all(
      Array.from({ length: 501 }, (_, index) =>
        writeFile(
          path.join(sessions, `foreign-${String(index).padStart(3, "0")}.jsonl`),
          session([
            { type: "session", version: 3, id: `foreign-${index}`, cwd: otherWorkspace },
            { type: "message", id: "1", parentId: null, message: { role: "user", content: `Foreign ${index}` } },
          ]),
        ),
      ),
    );
    const old = new Date(Date.now() - 60_000);
    await utimes(matching, old, old);

    const result = await listRecentPiSessions(matching, workspace, 1);
    assert.ok(result);
    assert.equal(result[0]?.path, matching);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("recent OMP sessions bound inspections of empty candidates", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-session-empty-cap-"));
  const workspace = path.join(root, "workspace");
  const sessions = path.join(root, "sessions");
  await Promise.all([mkdir(workspace), mkdir(sessions)]);
  try {
    const matching = path.join(sessions, "matching.jsonl");
    await writeFile(
      matching,
      session([
        { type: "session", version: 3, id: "matching", cwd: workspace },
        { type: "message", id: "1", parentId: null, message: { role: "user", content: "Matching prompt" } },
      ]),
    );
    await Promise.all(
      Array.from({ length: 1_024 }, (_, index) =>
        writeFile(path.join(sessions, `empty-${String(index).padStart(4, "0")}.jsonl`), ""),
      ),
    );
    await utimes(matching, new Date(0), new Date(0));

    const result = await listRecentPiSessions(matching, workspace, 1);
    assert.deepEqual(result, []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("recent OMP sessions recover a bounded prompt before a large image and skip invalid files", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-session-bounds-"));
  const workspace = path.join(root, "workspace");
  const sessions = path.join(root, "sessions");
  await Promise.all([mkdir(workspace), mkdir(sessions)]);
  try {
    const large = path.join(sessions, "large.jsonl");
    const invalid = path.join(sessions, "invalid.jsonl");
    const header = JSON.stringify({ type: "session", version: 3, id: "large-id", cwd: workspace });
    const largeMessage = JSON.stringify({
      type: "message",
      id: "1",
      parentId: null,
      message: {
        role: "user",
        content: [
          { type: "text", text: "Describe this image" },
          { type: "image", data: "a".repeat(300_000), mimeType: "image/png" },
        ],
      },
    });
    await writeFile(large, `${header}\n${largeMessage}\n`);
    await writeFile(invalid, "not-json\n");

    const result = await listRecentPiSessions(large, workspace, 1);
    assert.ok(result);
    assert.equal(result.length, 1);
    assert.equal(result[0]?.title, "Describe this image");
    assert.equal(await listRecentPiSessions(large, path.join(root, "missing")), undefined);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("recent OMP sessions find the latest name between oversized records", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-session-name-"));
  const workspace = path.join(root, "workspace");
  const sessions = path.join(root, "sessions");
  await Promise.all([mkdir(workspace), mkdir(sessions)]);
  try {
    const named = path.join(sessions, "named.jsonl");
    const image = (marker: string) => ({ type: "image", data: marker.repeat(300_000), mimeType: "image/png" });
    await writeFile(
      named,
      session([
        { type: "session", version: 3, id: "named-id", cwd: workspace },
        {
          type: "message",
          id: "1",
          parentId: null,
          message: { role: "user", content: [{ type: "text", text: "Initial prompt" }, image("a")] },
        },
        { type: "session_info", id: "2", parentId: "1", name: "Middle name" },
        {
          type: "message",
          id: "3",
          parentId: "2",
          message: { role: "user", content: [{ type: "text", text: "Later prompt" }, image("b")] },
        },
      ]),
    );

    let result = await listRecentPiSessions(named, workspace, 1);
    assert.ok(result);
    assert.equal(result[0]?.title, "Middle name");

    const bounded = path.join(sessions, "bounded.jsonl");
    await writeFile(
      bounded,
      session([
        { type: "session", version: 3, id: "bounded-id", cwd: workspace },
        { type: "message", id: "1", parentId: null, message: { role: "user", content: "Bounded prompt" } },
        { type: "session_info", id: "2", parentId: "1", name: "Out of budget" },
        {
          type: "message",
          id: "3",
          parentId: "2",
          message: { role: "user", content: [{ type: "text", text: "Later prompt" }, image("c"), image("d")] },
        },
      ]),
    );
    result = await listRecentPiSessions(bounded, workspace, 1);
    assert.ok(result);
    assert.equal(result[0]?.title, "Bounded prompt");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("recent OMP sessions hide unnamed zero-turn stubs without hiding named or engaged sessions", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-session-stubs-"));
  const workspace = path.join(root, "workspace");
  const sessions = path.join(root, "sessions");
  await Promise.all([mkdir(workspace), mkdir(sessions)]);
  try {
    const slot = (title: string) => ({
      type: "title",
      v: 1,
      title,
      updatedAt: "2026-12-12T00:00:00.000Z",
      pad: "",
    });
    const header = (id: string, title = "") => ({ type: "session", version: 3, id, cwd: workspace, title });
    const activation = { type: "custom", customType: "session_activation" };

    const stubOld = path.join(sessions, "stub-old.jsonl");
    const stubNew = path.join(sessions, "stub-new.jsonl");
    const namedStub = path.join(sessions, "named-stub.jsonl");
    const userOnly = path.join(sessions, "user-only.jsonl");
    const greeting = path.join(sessions, "greeting.jsonl");

    await writeFile(
      stubOld,
      session([
        slot(""),
        header("stub-old"),
        { type: "model_change", id: "1", parentId: null, provider: "openai", modelId: "gpt" },
        activation,
      ]),
    );
    await writeFile(stubNew, session([header("stub-new"), activation]));
    await writeFile(namedStub, session([slot("Pinned draft"), header("named-stub")]));
    await writeFile(
      userOnly,
      session([
        header("user-only"),
        {
          type: "message",
          id: "1",
          parentId: null,
          message: { role: "user", content: [{ type: "text", text: "帮我看下这个" }] },
        },
      ]),
    );
    await writeFile(
      greeting,
      session([
        header("greeting"),
        {
          type: "message",
          id: "1",
          parentId: null,
          message: {
            role: "user",
            content: "<<<PI_VSCODE_REQUEST_START>>>\n你好\n<<<PI_VSCODE_REQUEST_END>>>",
          },
        },
        {
          type: "message",
          id: "2",
          parentId: "1",
          message: { role: "assistant", content: "你好！有什么可以帮你？" },
        },
      ]),
    );
    const now = new Date();
    await utimes(stubOld, now, now);
    await utimes(stubNew, new Date(now.getTime() - 1_000), new Date(now.getTime() - 1_000));
    await utimes(namedStub, new Date(now.getTime() - 2_000), new Date(now.getTime() - 2_000));
    await utimes(userOnly, new Date(now.getTime() - 3_000), new Date(now.getTime() - 3_000));
    await utimes(greeting, new Date(now.getTime() - 4_000), new Date(now.getTime() - 4_000));

    const result = await listRecentPiSessions(stubOld, workspace);
    assert.ok(result);
    assert.deepEqual(
      result.map((item) => item.sessionId),
      ["named-stub", "user-only", "greeting"],
    );
    assert.deepEqual(
      result.map((item) => item.title),
      ["Pinned draft", "帮我看下这个", "你好"],
    );
    assert.ok(result.every((item) => item.title !== "New conversation"));
    assert.ok((await stat(stubOld)).isFile());
    assert.ok((await stat(stubNew)).isFile());
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("recent OMP sessions resolve title_change records, title slots, and header.title", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-session-titles-"));
  const workspace = path.join(root, "workspace");
  const sessions = path.join(root, "sessions");
  await Promise.all([mkdir(workspace), mkdir(sessions)]);
  try {
    const slot = (title: string) => ({
      type: "title",
      v: 1,
      title,
      updatedAt: "2026-12-12T00:00:00.000Z",
      pad: "",
    });
    const header = (id: string, title = "") => ({ type: "session", version: 3, id, cwd: workspace, title });
    const prompt = {
      type: "message",
      id: "1",
      parentId: null,
      message: { role: "user", content: "Prompt" },
    };

    await writeFile(
      path.join(sessions, "with-slot.jsonl"),
      session([slot("Slot title"), header("with-slot", "Header title"), prompt]),
    );
    await writeFile(
      path.join(sessions, "with-header.jsonl"),
      session([slot(""), header("with-header", "Header title"), prompt]),
    );
    await writeFile(
      path.join(sessions, "with-tail-renames.jsonl"),
      session([
        slot(""),
        header("with-tail-renames"),
        prompt,
        { type: "session_info", id: "2", parentId: "1", name: "Old legacy name" },
        { type: "title_change", id: "3", parentId: "2", title: "New OMP title" },
        { type: "title_change", id: "4", parentId: "3", title: "Latest rename" },
      ]),
    );

    const result = await listRecentPiSessions(path.join(sessions, "with-slot.jsonl"), workspace);
    assert.ok(result);
    assert.deepEqual(
      new Map(result.map(({ sessionId, title }) => [sessionId, title])),
      new Map([
        ["with-slot", "Slot title"],
        ["with-header", "Header title"],
        ["with-tail-renames", "Latest rename"],
      ]),
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("recent OMP sessions scan past oversized gaps before filtering untitled large files", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "pi-session-gaps-"));
  const workspace = path.join(root, "workspace");
  const sessions = path.join(root, "sessions");
  await Promise.all([mkdir(workspace), mkdir(sessions)]);
  try {
    const deep = path.join(sessions, "deep-conversation.jsonl");
    const largeStub = path.join(sessions, "large-stub.jsonl");
    const header = (id: string) => ({ type: "session", version: 3, id, cwd: workspace, title: "" });
    const filler = { type: "custom", customType: "filler", payload: "x".repeat(300 * 1024) };
    const tailFiller = { type: "custom", customType: "tail-filler", payload: "y".repeat(600 * 1024) };

    await writeFile(
      deep,
      session([
        header("deep-conversation"),
        filler,
        {
          type: "message",
          id: "1",
          parentId: null,
          message: { role: "user", content: "帮我分析跨窗口问题" },
        },
        {
          type: "message",
          id: "2",
          parentId: "1",
          message: { role: "assistant", content: "已分析" },
        },
        tailFiller,
      ]),
    );
    await writeFile(
      largeStub,
      session([header("large-stub"), filler, tailFiller, { type: "custom", customType: "session_activation" }]),
    );
    const now = new Date();
    await utimes(largeStub, now, now);
    await utimes(deep, new Date(now.getTime() - 1_000), new Date(now.getTime() - 1_000));

    const result = await listRecentPiSessions(largeStub, workspace);
    assert.ok(result);
    assert.deepEqual(
      result.map(({ sessionId, title }) => [sessionId, title]),
      [["deep-conversation", "帮我分析跨窗口问题"]],
    );
    assert.ok((await stat(largeStub)).isFile());
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("recent OMP sessions fold continuationOf chains to one copy while keeping deliberate forks separate", async () => {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), "pi-session-continuations-"));
  const workspace = path.join(rootDir, "workspace");
  const sessionsDir = path.join(rootDir, "sessions");
  await Promise.all([mkdir(workspace), mkdir(sessionsDir)]);
  try {
    const entries = (id: string, prompt: string, continuationOf?: string) => [
      { type: "session", version: 3, id, cwd: workspace, ...(continuationOf ? { continuationOf } : {}) },
      { type: "message", id: `${id}-u`, parentId: null, message: { role: "user", content: prompt } },
      { type: "message", id: `${id}-a`, parentId: `${id}-u`, message: { role: "assistant", content: "好的" } },
    ];
    const files: Record<string, { path: string; content: string; ageMs: number }> = {
      root: {
        path: path.join(sessionsDir, "root.jsonl"),
        content: session(entries("root", "帮我写组件")),
        ageMs: 6_000,
      },
      mid: {
        path: path.join(sessionsDir, "mid.jsonl"),
        content: session(entries("mid", "帮我写组件", "root")),
        ageMs: 5_000,
      },
      tip: {
        path: path.join(sessionsDir, "tip.jsonl"),
        content: session(entries("tip", "帮我写组件", "mid")),
        ageMs: 2_000,
      },
      renamed: {
        path: path.join(sessionsDir, "renamed.jsonl"),
        content: session(entries("renamed", "更新 Day02 学习记录", "root")),
        ageMs: 2_500,
      },
      fork: {
        path: path.join(sessionsDir, "fork.jsonl"),
        content: session(entries("fork-id", "手动分叉")),
        ageMs: 1_800,
      },
      orphanA: {
        path: path.join(sessionsDir, "orphan-a.jsonl"),
        content: session(entries("orphan-a", "孤儿甲", "missing-root")),
        ageMs: 1_500,
      },
      orphanB: {
        path: path.join(sessionsDir, "orphan-b.jsonl"),
        content: session(entries("orphan-b", "孤儿乙", "missing-root")),
        ageMs: 1_000,
      },
    };
    const now = Date.now();
    for (const item of Object.values(files)) {
      await writeFile(item.path, item.content);
      const time = new Date(now - item.ageMs);
      await utimes(item.path, time, time);
    }

    const newest = await listRecentPiSessions(files.tip.path, workspace);
    assert.ok(newest);
    assert.deepEqual(
      newest.map((item) => [item.sessionId, item.title]),
      [
        ["orphan-b", "孤儿乙"],
        ["orphan-a", "孤儿甲"],
        ["fork-id", "手动分叉"],
        ["tip", "帮我写组件"],
        ["renamed", "更新 Day02 学习记录"],
      ],
    );
    for (const item of Object.values(files)) assert.ok((await stat(item.path)).isFile());

    // When a non-tip copy in a chain is the active session, prefer it so callers can dedupe by open path.
    const activeMiddle = await listRecentPiSessions(files.mid.path, workspace);
    assert.ok(activeMiddle);
    assert.equal(activeMiddle.find((item) => item.title === "帮我写组件")?.sessionId, "mid");
    assert.equal(activeMiddle.find((item) => item.title === "帮我写组件")?.path, files.mid.path);

    // Public summaries keep their exact public field set (no internal continuationOf field leaked).
    assert.ok(newest.every((item) => !("continuationOf" in item)));
  } finally {
    await rm(rootDir, { recursive: true, force: true });
  }
});
