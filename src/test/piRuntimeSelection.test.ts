import assert from "node:assert/strict";
import { resolvePiRuntime } from "../pi/runtime";

test("runtime selection defaults to the OMP executable on PATH", () => {
  for (const setting of ["", " ", "\t\n"]) {
    assert.deepEqual(resolvePiRuntime(setting), { executablePath: "omp" });
  }
});

test("explicit OMP executable paths are returned without runtime probing or fallback", () => {
  for (const configured of [
    "omp",
    "./bin/omp",
    "../tools/omp with spaces",
    "C:\\Users\\me\\.bun\\bin\\bun.exe",
    "D:\\dev_tools\\npm\\global\\omp.cmd",
  ]) {
    assert.deepEqual(resolvePiRuntime(` ${configured} `), { executablePath: configured });
  }
});

test("the OMP package is a development dependency and never a bundled runtime", () => {
  const name = "@earendil-works/pi-coding-agent";
  const manifest = require("../../package.json");
  assert.equal(manifest.dependencies?.[name], undefined);
  assert.equal(manifest.devDependencies[name], "1.10.0");
  const lock = require("../../package-lock.json");
  assert.equal(lock.packages[""].dependencies?.[name], undefined);
  assert.equal(lock.packages[""].devDependencies[name], "1.10.0");
  assert.equal(lock.packages[`node_modules/${name}`].version, "1.10.0");
});
