import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { assertSessionWorkspace, canonicalAssignedSessionPath, SessionWriters } from "../pi/sessions";

test("missing session directories resolve through the nearest existing ancestor without ENOENT", async () => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "omp-session-identity-")));
  try {
    const sessionDir = path.join(root, "sessions", "encoded-workspace");
    const sessionFile = path.join(sessionDir, "session.jsonl");
    assert.equal(await canonicalAssignedSessionPath(sessionFile), sessionFile);

    const writers = new SessionWriters();
    const owner = {};
    const reserved = await writers.reserve(owner, sessionFile);
    assert.equal(reserved, sessionFile);
    await writers.commit(owner, sessionFile);
    await writers.release(owner);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("an OMP title slot remains readable after the session directory exists", async () => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "omp-session-title-")));
  try {
    const sessionDir = path.join(root, "sessions", "encoded-workspace");
    const sessionFile = path.join(sessionDir, "session.jsonl");
    await mkdir(sessionDir, { recursive: true });
    const slot = JSON.stringify({
      type: "title",
      v: 1,
      title: "Named",
      updatedAt: "2026-01-01T00:00:00.000Z",
      pad: " ".repeat(20),
    });
    const header = JSON.stringify({
      type: "session",
      version: 3,
      id: "019a0000-0000-7000-8000-000000000000",
      timestamp: "2026-01-01T00:00:00.000Z",
      cwd: root,
    });
    await writeFile(sessionFile, `${slot}\n${header}\n`);
    await assertSessionWorkspace(sessionFile, root);
    assert.equal(await canonicalAssignedSessionPath(sessionFile), await realpath(sessionFile));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
