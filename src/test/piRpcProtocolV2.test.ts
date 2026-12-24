import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PiRpcClient } from "../pi/rpc/client";
import { maxRpcJsonLineBytes, RpcChunkAssembler } from "../pi/rpc/framing";

const CHUNK_BYTES = 256 * 1024;

function makeChunks(logicalJson: string, chunkId = "rpc-test-1"): Record<string, unknown>[] {
  const bytes = Buffer.from(logicalJson, "utf8");
  const count = Math.ceil(bytes.byteLength / CHUNK_BYTES);
  const frames: Record<string, unknown>[] = [];
  for (let index = 0; index < count; index++) {
    frames.push({
      type: "rpc_chunk",
      chunkId,
      index,
      count,
      byteLength: bytes.byteLength,
      data: bytes.subarray(index * CHUNK_BYTES, (index + 1) * CHUNK_BYTES).toString("base64"),
    });
  }
  return frames;
}

test("RpcChunkAssembler reassembles UTF-8 payloads split across multibyte boundaries and enforces sequence bounds", () => {
  const assembler = new RpcChunkAssembler();
  // 400,000 CJK characters (~1.2 MB UTF-8) guarantees multi-byte characters straddle 256 KiB slice edges.
  const text = "汉🚀".repeat(200_000);
  const logical = JSON.stringify({ type: "response", data: { text } });
  const chunks = makeChunks(logical);
  assert.ok(chunks.length >= 4);
  const parts: string[] = [];
  for (const chunk of chunks) {
    const out = assembler.push(chunk);
    if (out !== undefined) parts.push(out);
  }
  assert.equal(assembler.active, false);
  assert.deepEqual(parts, [logical]);

  const first = makeChunks("x".repeat(1024 * 1024));
  assert.throws(() => assembler.push(first[1]!), /index 0/);
  assembler.push(first[0]!);
  assert.equal(assembler.active, true);
  assert.throws(() => assembler.push(first[2]!), /mismatch/);
  assembler.reset();
  assert.equal(assembler.active, false);

  assert.throws(() => assembler.push({ ...first[0], count: 1 }), /metadata/);
  assert.throws(() => assembler.push({ ...first[0], data: "!!!!" }), /chunk data/);
  assert.throws(() => assembler.push({ ...first[0], byteLength: maxRpcJsonLineBytes + 1 }), /metadata/);
});

const fixtureScript = `
const fs = require("node:fs");
const readline = require("node:readline");
const mode = process.env.RPC_V2_FAKE_MODE;
const logFile = process.env.RPC_V2_COMMAND_LOG;
let v2 = false;
const bigText = "上下文大段文本🚀".repeat(320000); // ~4.7 MB UTF-8

function sendFrame(frame) {
  const json = JSON.stringify(frame);
  const bytes = Buffer.from(json, "utf8");
  if (v2 && bytes.byteLength > 1024 * 1024) {
    const count = Math.ceil(bytes.byteLength / 262144);
    for (let index = 0; index < count; index++) {
      process.stdout.write(JSON.stringify({
        type: "rpc_chunk",
        chunkId: "c-" + frame.id,
        index,
        count,
        byteLength: bytes.byteLength,
        data: bytes.subarray(index * 262144, (index + 1) * 262144).toString("base64"),
      }) + "\\n");
    }
    return;
  }
  process.stdout.write(json + "\\n");
}

function respond(id, command, data, success = true, error) {
  process.stdout.write(JSON.stringify({ type: "response", id, command, success, ...(success ? { data } : { error }) }) + "\\n");
}

readline.createInterface({ input: process.stdin }).on("line", (line) => {
  if (!line.trim()) return;
  const q = JSON.parse(line);
  fs.appendFileSync(logFile, q.type + "\\n");
  if (q.type === "negotiate_protocol") {
    if (mode === "ignore") return;
    if (mode === "reject") {
      respond(q.id, q.type, undefined, false, "Unknown command: negotiate_protocol");
      return;
    }
    respond(q.id, q.type, { protocolVersion: 2 });
    // Switch to v2 only AFTER the negotiate response line has been written, like OMP.
    v2 = true;
    return;
  }
  if (q.type === "get_state") {
    const stateData = { sessionId: v2 ? "s-v2" : "s-v1", ...(v2 && mode !== "bad-chunks" ? { systemPrompt: [bigText] } : {}) };
    sendFrame({ type: "response", id: q.id, command: q.type, success: true, data: stateData });
    return;
  }
  if (q.type === "get_messages") {
    if (mode === "bad-chunks") {
      process.stdout.write(JSON.stringify({ type: "rpc_chunk", chunkId: "broken", index: 1, count: 4, byteLength: 2 * 1024 * 1024, data: Buffer.alloc(262144, 65).toString("base64") }) + "\\n");
      return;
    }
    sendFrame({ type: "response", id: q.id, command: q.type, success: true, data: { messages: [{ role: "user", content: bigText }, { role: "assistant", content: "done" }] } });
    return;
  }
  respond(q.id, q.type, {});
});
`;

test("PiRpcClient negotiates protocol v2 before get_state and receives multi-megabyte chunked responses", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "pi-rpc-v2-"));
  const scriptPath = path.join(dir, "fake-omp.cjs");
  const logPath = path.join(dir, "commands.log");
  await writeFile(scriptPath, fixtureScript);
  const client = new PiRpcClient({
    executablePath: process.execPath,
    executableArgs: [scriptPath],
    cwd: dir,
    env: { RPC_V2_FAKE_MODE: "v2", RPC_V2_COMMAND_LOG: logPath },
    requestTimeoutMs: 10_000,
  });
  try {
    await client.start();
    const state = await client.getState();
    assert.equal(state.sessionId, "s-v2");
    const messages = await client.getMessages();
    assert.equal(messages.length, 2);
    const firstMessage = messages[0];
    assert.ok(firstMessage && typeof firstMessage === "object" && "content" in firstMessage);
    assert.equal(firstMessage.content, "上下文大段文本🚀".repeat(320000));
    const commands = (await readFile(logPath, "utf8")).trim().split("\n");
    assert.deepEqual(commands.slice(0, 2), ["negotiate_protocol", "get_state"]);
    assert.equal(commands[2], "get_state");
    assert.equal(commands[3], "get_messages");
  } finally {
    await client.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

test("PiRpcClient falls back to protocol v1 when negotiation is rejected or ignored without replying", async () => {
  for (const mode of ["reject", "ignore"]) {
    const dir = await mkdtemp(path.join(os.tmpdir(), "pi-rpc-v1-fallback-"));
    const scriptPath = path.join(dir, "fake-omp.cjs");
    const logPath = path.join(dir, "commands.log");
    await writeFile(scriptPath, fixtureScript);
    const client = new PiRpcClient({
      executablePath: process.execPath,
      executableArgs: [scriptPath],
      cwd: dir,
      env: { RPC_V2_FAKE_MODE: mode, RPC_V2_COMMAND_LOG: logPath },
      requestTimeoutMs: 800,
    });
    try {
      await client.start();
      assert.equal((await client.getState()).sessionId, "s-v1");
      const messages = await client.getMessages();
      assert.equal(messages.length, 2);
    } finally {
      await client.stop();
      await rm(dir, { recursive: true, force: true });
    }
  }
});

test("PiRpcClient fails pending commands promptly when v2 chunk sequence is invalid", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "pi-rpc-bad-chunk-"));
  const scriptPath = path.join(dir, "fake-omp.cjs");
  const logPath = path.join(dir, "commands.log");
  await writeFile(scriptPath, fixtureScript);
  const client = new PiRpcClient({
    executablePath: process.execPath,
    executableArgs: [scriptPath],
    cwd: dir,
    env: { RPC_V2_FAKE_MODE: "bad-chunks", RPC_V2_COMMAND_LOG: logPath },
    requestTimeoutMs: 10_000,
  });
  try {
    await client.start();
    await assert.rejects(client.getMessages(), /chunk/i);
    await client.stop();
    assert.equal(client.isRunning, false);
  } finally {
    await client.stop();
    await rm(dir, { recursive: true, force: true });
  }
});
