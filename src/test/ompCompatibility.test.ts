import assert from "node:assert/strict";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildRpcArguments, matchesOmpPackagedCommand, type PiRpcEvent, verifyPackagedCommands } from "../pi/rpc";
import { PiRpcClient } from "../pi/rpc/client";
import { readSessionSwitchTarget } from "../pi/sessions";
import { findSessionHeaderText } from "../pi/sessions/sessionHeader";

test("buildRpcArguments never emits project-resource approval flags", () => {
  const args = buildRpcArguments({
    executablePath: "bun.exe",
    executableArgs: ["C:\\global\\node_modules\\@oh-my-pi\\pi-coding-agent\\dist\\cli.js"],
    cwd: "/workspace",
    provider: "dummy",
    model: "dummy-model",
    thinkingLevel: "high",
    extensions: ["/extension/pi-bridge.ts"],
    appendSystemPrompt: "system",
    sessionPath: "/tmp/session.jsonl",
  });
  assert.deepEqual(args, [
    "--mode",
    "rpc",
    "--provider",
    "dummy",
    "--model",
    "dummy-model",
    "--thinking",
    "high",
    "--append-system-prompt",
    "system",
    "--extension",
    "/extension/pi-bridge.ts",
    "--session",
    "/tmp/session.jsonl",
  ]);
  const minimal = buildRpcArguments({ executablePath: "omp", cwd: "/workspace" });
  assert.deepEqual(minimal, ["--mode", "rpc"]);
  for (const value of [...args, ...minimal]) {
    assert.notEqual(value, "--approve");
    assert.notEqual(value, "--no-approve");
  }
});

test("verifyPackagedCommands accepts OMP metadata markers without sourceInfo", async () => {
  const commands = [
    {
      name: "vscode-omp-control",
      source: "extension",
      description: "Internal VS Code resource reload and session navigation",
    },
    {
      name: "vscode-omp-bridge-ready",
      source: "extension",
      description: "Internal VS Code context bridge readiness marker",
    },
    {
      name: "vscode-omp-read-only-ready",
      source: "extension",
      description: "VS Code read-only direct-shell policy v1; OMP 19.4.9",
    },
  ];
  assert.equal(
    matchesOmpPackagedCommand("vscode-omp-read-only-ready", "VS Code read-only direct-shell policy v1; OMP 1.10.0"),
    true,
  );
  assert.equal(
    matchesOmpPackagedCommand("vscode-omp-read-only-ready", "VS Code read-only direct-shell policy v1; Legacy 1.10.0"),
    false,
  );
  assert.equal(matchesOmpPackagedCommand("vscode-pi-read-only-ready", commands[2].description), false);
  await verifyPackagedCommands(commands);
  await assert.rejects(
    verifyPackagedCommands([...commands.slice(0, 2), { ...commands[2], description: "foreign" }]),
    /not owned/,
  );
  await assert.rejects(verifyPackagedCommands(commands.slice(0, 2)), /missing or conflicting/);
});

test("session header readers accept OMP title slots and reject malformed prefixes", async () => {
  const slot = JSON.stringify({ type: "title", v: 1, title: "Named", updatedAt: "2026-01-01T00:00:00.000Z", pad: " ".repeat(20) });
  const header = JSON.stringify({
    type: "session",
    version: 3,
    id: "019a0000-0000-7000-8000-000000000000",
    timestamp: "2026-01-01T00:00:00.000Z",
    cwd: "/tmp/workspace",
  });
  assert.deepEqual(findSessionHeaderText(`${slot}\n${header}\n`), {
    header: JSON.parse(header),
    title: "Named",
  });
  assert.deepEqual(findSessionHeaderText(`${header}\n`), { header: JSON.parse(header) });
  assert.equal(findSessionHeaderText(`${JSON.stringify({ type: "title", v: 1, title: 1 })}\n${header}\n`), undefined);
  assert.equal(findSessionHeaderText(`${JSON.stringify({ type: "other" })}\n${header}\n`), undefined);
  assert.equal(findSessionHeaderText(`${slot}\n`), undefined);

  const root = await realpath(await mkdtemp(path.join(tmpdir(), "omp-session-")));
  try {
    const file = path.join(root, "session.jsonl");
    await writeFile(
      file,
      `${slot}\n${JSON.stringify({ ...JSON.parse(header), cwd: root })}\n`,
    );
    const target = await readSessionSwitchTarget(file, root);
    assert.equal(target.sessionId, "019a0000-0000-7000-8000-000000000000");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("OMP RPC maps commands, queue removal and synthesizes agent_settled", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "omp-rpc-"));
  const script = path.join(root, "fake-omp.cjs");
  await writeFile(
    script,
    String.raw`
const readline = require("node:readline");
const queued = [{ steering: ["queued one"], followUp: [] }];
const respond = (req, data) => process.stdout.write(JSON.stringify({ id: req.id, type: "response", command: req.type, success: true, data }) + "\n");
readline.createInterface({ input: process.stdin }).on("line", line => {
  const req = JSON.parse(line);
  if (req.type === "get_state") {
    const current = queued[0];
    respond(req, { sessionId: "omp-session", sessionFile: "/tmp/omp.jsonl", queuedMessageCount: current.steering.length + current.followUp.length, queuedMessages: { ...current, liveSteered: 0 } });
  } else if (req.type === "remove_queued_message") {
    const current = queued[0];
    current[req.queue] = current[req.queue].filter(message => message !== req.message);
    respond(req, { removed: true });
  } else if (req.type === "get_available_commands") {
    respond(req, { commands: [{ name: "review", source: "builtin" }] });
  } else if (req.type === "get_branch_messages") {
    respond(req, { messages: [{ entryId: "user-1", text: "Prompt" }] });
  } else if (req.type === "fork") {
    respond(req, { cancelled: false });
  } else if (req.type === "prompt") {
    if (req.message === "/handled-command") respond(req, { agentInvoked: false });
    else {
      respond(req, {});
      process.stdout.write(JSON.stringify({ type: "prompt_result", id: req.id, agentInvoked: true, status: "completed", sessionSettled: true }) + "\n");
      process.stdout.write(JSON.stringify({ type: "session_settled" }) + "\n");
    }
  } else respond(req, {});
});
setInterval(() => {}, 1000);
`,
  );
  const client = new PiRpcClient({
    executablePath: process.execPath,
    executableArgs: [script],
    cwd: root,
    requestTimeoutMs: 5_000,
  });
  const events: PiRpcEvent[] = [];
  const subscription = client.onEvent((event) => events.push(event));
  try {
    await client.start();
    assert.equal((await client.getState()).pendingMessageCount, 1);
    assert.deepEqual(await client.getCommands(), [{ name: "review", source: "builtin" }]);
    assert.deepEqual(await client.getForkMessages(), [{ entryId: "user-1", text: "Prompt" }]);
    assert.deepEqual(await client.clone(), { cancelled: false });
    assert.deepEqual(await client.clearQueue(), { steering: [], followUp: [] });
    assert.equal(await client.prompt("/handled-command"), "handled");
    assert.equal(await client.prompt("hello"), undefined);
    const deadline = Date.now() + 2_000;
    while (!events.some((event) => event.type === "agent_settled") && Date.now() < deadline)
      await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(events.filter((event) => event.type === "agent_settled").length, 1);
    assert.ok(events.some((event) => event.type === "session_settled"));
  } finally {
    subscription.dispose();
    await client.stop();
    await rm(root, { recursive: true, force: true });
  }
});
