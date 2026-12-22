import assert from "node:assert/strict";
import path from "node:path";
import { installVscodeMock, MockUri } from "./vscodeMock";

const mock = installVscodeMock();
const { readPiInvocationOptions, readPiInvocationSettings } =
  require("../vscode/settings/launch") as typeof import("../vscode/settings/launch");
afterAll(() => mock.restore());

test("runtime settings read the omp section and preserve User, Workspace and folder overrides", () => {
  const user = new Map<string, string>();
  const workspace = new Map<string, string>();
  const folder = new Map<string, string>();
  const sections: string[] = [];
  const resource = MockUri.file(path.join(process.cwd(), "sample.ts"));
  mock.workspace.workspaceFolders = [{ uri: MockUri.file(process.cwd()) }];
  mock.workspace.getWorkspaceFolder = () => mock.workspace.workspaceFolders[0];
  mock.workspace.getConfiguration = (section: string, uri: unknown) => {
    sections.push(section);
    return {
      get: (key: string, fallback: string) =>
        (uri ? folder.get(key) : undefined) ?? workspace.get(key) ?? user.get(key) ?? fallback,
    };
  };
  const defaults = () => {
    assert.equal(readPiInvocationSettings(resource as any).executablePath, "omp");
    assert.equal(readPiInvocationOptions(resource as any).executablePath, "omp");
  };
  defaults();
  user.set("executablePath", "bun.exe");
  assert.equal(readPiInvocationOptions(resource as any).executablePath, "bun.exe");
  workspace.set("executablePath", " ./workspace omp ");
  assert.equal(readPiInvocationOptions(resource as any).executablePath, "./workspace omp");
  folder.set("executablePath", "./folder/omp");
  assert.equal(readPiInvocationOptions(resource as any).executablePath, "./folder/omp");
  folder.delete("executablePath");
  assert.equal(readPiInvocationOptions(resource as any).executablePath, "./workspace omp");
  workspace.set("executablePath", " \t ");
  defaults();
  workspace.delete("executablePath");
  assert.equal(readPiInvocationOptions(resource as any).executablePath, "bun.exe", "Reset reveals the saved User override");
  user.delete("executablePath");
  defaults();
  assert.equal(user.size + workspace.size + folder.size, 0, "Reading never rewrites configuration");
  assert.ok(sections.length > 0 && sections.every((section) => section === "omp"), "settings use the omp section");
});

test("passive settings and cwd reads do not inspect packaged runtime assets", () => {
  mock.workspace.getConfiguration = () => ({ get: (_key: string, fallback: unknown) => fallback });
  const spawn = vi.spyOn(require("node:child_process"), "spawn").mockImplementation(() => {
    throw new Error("Unexpected process");
  });
  try {
    assert.equal(readPiInvocationSettings().executablePath, "omp");
    assert.equal(readPiInvocationOptions().executablePath, "omp");
    assert.equal(readPiInvocationSettings().cwd, process.cwd());
    assert.equal(spawn.mock.calls.length, 0);
  } finally {
    spawn.mockRestore();
  }
});
