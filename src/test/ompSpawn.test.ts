import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { planPiSpawn } from "../piSpawn";

const windows = test.skipIf(process.platform !== "win32");

function bunShim(target = "node_modules\\@oh-my-pi\\pi-coding-agent\\dist\\cli.js"): string {
  return `@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n\r\nIF EXIST "%dp0%\\bun.exe" (\r\n  SET "_prog=%dp0%\\bun.exe"\r\n) ELSE (\r\n  SET "_prog=bun"\r\n  SET PATHEXT=%PATHEXT:;.JS;=;%\r\n)\r\n\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\${target}" %*\r\n`;
}

windows("standard OMP Bun shims resolve to bun.exe plus the OMP CLI script", async () => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "omp-spawn-")));
  try {
    const bin = path.join(root, "bin with spaces");
    await mkdir(path.join(bin, "node_modules", "@oh-my-pi", "pi-coding-agent", "dist"), { recursive: true });
    await writeFile(path.join(bin, "bun.exe"), "");
    const cli = path.join(bin, "node_modules", "@oh-my-pi", "pi-coding-agent", "dist", "cli.js");
    await writeFile(cli, "");
    await writeFile(path.join(bin, "omp.cmd"), bunShim());
    const plan = planPiSpawn("omp", ["--mode", "rpc"], { cwd: root, env: { PATH: bin } });
    assert.deepEqual(plan, {
      command: path.join(bin, "bun.exe"),
      args: [cli, "--mode", "rpc"],
      shell: false,
    });
    const explicit = planPiSpawn(path.join(bin, "omp.cmd"), ["--session", "x y"], {
      cwd: root,
      env: { PATH: bin },
    });
    assert.deepEqual(explicit, {
      command: path.join(bin, "bun.exe"),
      args: [cli, "--session", "x y"],
      shell: false,
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

windows("non-standard batch wrappers are rejected with an actionable OMP error", async () => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "omp-spawn-invalid-")));
  try {
    const bin = path.join(root, "bin");
    await mkdir(path.join(bin, "node_modules", "@oh-my-pi", "pi-coding-agent", "dist"), { recursive: true });
    await writeFile(path.join(bin, "bun.exe"), "");
    await writeFile(path.join(bin, "node_modules", "@oh-my-pi", "pi-coding-agent", "dist", "cli.js"), "");
    for (const content of [
      "@echo off\r\necho injected %*\r\n",
      bunShim("node_modules\\@oh-my-pi\\pi-coding-agent\\dist\\cli.js").replace("%_prog%\"", "%_prog% --inspect\""),
      bunShim("node_modules\\other\\cli.js"),
    ]) {
      await writeFile(path.join(bin, "omp.cmd"), content);
      assert.throws(
        () => planPiSpawn("omp", [], { cwd: root, env: { PATH: bin } }),
        (error: unknown) =>
          error instanceof Error &&
          /Unsupported Windows batch wrapper/.test(error.message) &&
          /\bOMP\b/.test(error.message) &&
          /omp\.executablePath/.test(error.message),
      );
    }
    await rm(path.join(bin, "omp.cmd"));
    assert.throws(
      () => planPiSpawn("omp", [], { cwd: root, env: { PATH: bin } }),
      /OMP executable was not found/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
