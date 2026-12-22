import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

interface MenuContribution {
  readonly command?: string;
  readonly group?: string;
  readonly when?: string;
}

interface ExtensionManifest {
  readonly name: string;
  readonly displayName: string;
  readonly publisher: string;
  readonly scripts: Record<string, string>;
  readonly engines: { readonly vscode: string };
  readonly extensionKind: readonly string[];
  readonly devDependencies: Record<string, string>;
  readonly contributes: {
    readonly viewsContainers: { readonly secondarySidebar: readonly { readonly id: string; readonly title: string; readonly icon: string }[] };
    readonly views: Record<string, readonly { readonly id: string; readonly icon?: string }[]>;
    readonly commands: readonly {
      command: string;
      title: string;
      category: string;
      enablement?: string;
      icon?: string | { light: string; dark: string };
    }[];
    readonly chatParticipants: readonly { readonly id: string; readonly name: string; readonly fullName: string; readonly description: string }[];
    readonly submenus: readonly { readonly label: string }[];
    readonly menus: Record<string, readonly MenuContribution[]>;
    readonly configuration: readonly { readonly id: string; readonly title: string; readonly properties: Record<string, unknown> }[];
  };
}

const manifest = JSON.parse(readFileSync("package.json", "utf8")) as ExtensionManifest;
const configurationProperties = Object.assign(
  {},
  ...manifest.contributes.configuration.map((group) => group.properties),
);

test("extension identity is OMP-only across packaging, settings and documentation", () => {
  assert.equal(manifest.name, "omp-vscode");
  assert.equal(manifest.displayName, "OMP for VS Code");
  assert.equal(manifest.publisher, "liyang");
  assert.equal(manifest.contributes.viewsContainers.secondarySidebar[0].title, "OMP");
  assert.equal(manifest.contributes.viewsContainers.secondarySidebar[0].id, "omp");
  assert.equal(manifest.contributes.viewsContainers.secondarySidebar[0].icon, "resources/omp.svg");
  assert.deepEqual(Object.keys(manifest.contributes.views), ["omp"]);
  assert.equal(manifest.contributes.views.omp[0].id, "omp.chatView");
  assert.equal(manifest.contributes.views.omp[0].icon, "resources/omp.svg");
  assert.equal(manifest.contributes.chatParticipants[0].id, "omp.chat");
  assert.deepEqual(
    manifest.contributes.chatParticipants.map(({ name, fullName }) => ({ name, fullName })),
    [{ name: "omp", fullName: "OMP" }],
  );
  assert.ok(
    manifest.contributes.commands.every(
      (command) => command.category === "OMP" && !/\bPi\b/.test(command.title) && command.command.startsWith("omp."),
    ),
  );
  assert.ok(manifest.contributes.submenus.every((submenu) => submenu.label === "OMP"));
  assert.deepEqual(
    manifest.contributes.configuration.map((group) => group.title),
    ["General", "Permissions", "Editor"],
  );
  assert.ok(manifest.contributes.configuration.every((group) => group.id.startsWith("omp.")));
  const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
  assert.equal(lock.name, manifest.name);
  assert.equal(lock.packages[""].name, manifest.name);
  const id = `${manifest.publisher}.${manifest.name}`;
  assert.equal(id, "liyang.omp-vscode");
  assert.ok(readFileSync("src/vscode/commands/editorActions.ts", "utf8").includes(`"@ext:${id}"`));
  assert.ok(readFileSync("README.md", "utf8").includes(`The extension ID is \`${id}\``));
  assert.ok(manifest.scripts.package.includes("--out omp-vscode.vsix"));
  assert.ok(manifest.scripts["install:vsix"].includes("code --install-extension omp-vscode.vsix --force"));
  assert.ok(Object.keys(configurationProperties).every((key) => key.startsWith("omp.")));
  assert.ok(!/\bPi\b/.test(JSON.stringify(manifest)), "the manifest must not expose Pi copy");
  const removedCommands = [
    "signInProvider",
    "signOutProvider",
    "openNativeSettings",
    "openNativeMcp",
    "openPiConfiguration",
    "applyNativeConfiguration",
    "nativeRuntimeControls",
    "exportSession",
    "importSession",
    "shareSession",
  ];
  for (const suffix of removedCommands) {
    assert.equal(
      manifest.contributes.commands.some(({ command }) => command === `omp.${suffix}` || command === `pi.${suffix}`),
      false,
      `removed command ${suffix}`,
    );
  }
  assert.equal(configurationProperties["omp.approveProjectResources"], undefined);
  assert.equal(configurationProperties["pi.approveProjectResources"], undefined);
  for (const path of [
    "resources/omp.svg",
    "resources/omp-dark.svg",
    "resources/pi-bridge.ts",
    "resources/pi-read-only-gate.ts",
    "resources/pi-control.ts",
    "resources/icon.png",
    "resources/icon.svg",
  ]) {
    assert.equal(existsSync(path), true, `missing OMP asset: ${path}`);
  }
  for (const path of [
    "resources/pi.svg",
    "resources/pi-dark.svg",
    "resources/pi-isolated-helper.ts",
    "resources/pi-runtime-bootstrap.cjs",
    "resources/settings.css",
    "resources/screenshots",
    "scripts/remove-legacy-pi-extension.mjs",
    "scripts/test-settings.mjs",
    "scripts/test-bundled-runtime.mjs",
  ]) {
    assert.equal(existsSync(path), false, `obsolete OMP asset: ${path}`);
  }
  assert.equal(existsSync("src/legacyBridge.ts"), false);
  assert.equal(existsSync("src/isolatedPi.ts"), false);
  assert.equal(existsSync("src/sessionTransfer.ts"), false);
  assert.equal(existsSync("src/vscode/settings/settingsPanel.ts"), false);
  assert.equal(configurationProperties["omp.agent.confirmToolCalls"], undefined);
  assert.equal(existsSync("justfile"), false);
  assert.equal(manifest.scripts.install, undefined, "npm install must not install the extension");
  assert.equal(manifest.scripts["dev:pi"], undefined);
  assert.equal(manifest.scripts["test:bundled-runtime"], undefined);
  assert.equal(manifest.scripts["install:extension"], "npm run install:vsix");
});

test("Open Sessions uses explicit light and dark OMP icons with matching shapes", () => {
  const command = manifest.contributes.commands.find((item) => item.command === "omp.openChat");
  assert.ok(command);
  assert.deepEqual(command.icon, { light: "resources/omp.svg", dark: "resources/omp-dark.svg" });
  assert.ok(command.icon && typeof command.icon !== "string");

  const light = readFileSync(command.icon.light, "utf8");
  const dark = readFileSync(command.icon.dark, "utf8");
  assert.match(light, /fill="#424242"/);
  assert.match(dark, /fill="#C5C5C5"/);
  for (const svg of [light, dark]) {
    assert.doesNotMatch(svg, /currentColor/i, "image-loaded SVGs cannot inherit the toolbar foreground");
    assert.match(svg, /viewBox="0 0 24 24"/);
    assert.doesNotMatch(svg, /\bPi\b/);
  }
  assert.equal(light.replace("#424242", "#C5C5C5"), dark);
});

test("workflow commands are contributed, registered, documented and keep minimum stable workspace-host compatibility", () => {
  assert.equal(manifest.engines.vscode, "^1.146.0");
  assert.deepEqual(manifest.extensionKind, ["workspace"]);
  const vscodeTypesVersion = manifest.devDependencies["@types/vscode"];
  assert.match(vscodeTypesVersion, /^\d+\.\d+\.\d+$/);
  assert.equal(vscodeTypesVersion, manifest.engines.vscode.slice(1), "types must match the minimum VS Code version");
  const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
  assert.equal(lock.packages[""].engines.vscode, manifest.engines.vscode);
  assert.equal(lock.packages[""].devDependencies["@types/vscode"], vscodeTypesVersion);
  assert.equal(lock.packages["node_modules/@types/vscode"].version, vscodeTypesVersion);
  assert.equal(configurationProperties["omp.defaultMode"], undefined);
  assert.equal(existsSync("src/runtimeProfiles.ts"), false);
  assert.equal(existsSync("src/test/runtimeProfiles.test.ts"), false);
  const entry = readFileSync("src/extension.ts", "utf8");
  const readme = readFileSync("README.md", "utf8");
  assert.ok(!entry.includes("removeLegacyGlobalBridgeExtensions"));
  assert.ok(entry.includes('createOutputChannel("OMP", { log: true })'));
  assert.ok(entry.includes("registerOmpSettingsCommand(context)"));
  for (const command of [
    "reviewStagedChanges",
    "reviewChanges",
    "showReviewFindings",
    "askReviewFinding",
    "fixReviewFinding",
    "showStagedFindings",
    "fixWorkspaceDiagnostics",
    "repairFailedTest",
    "askDebugContext",
  ]) {
    const id = `omp.${command}`;
    assert.match(
      manifest.contributes.commands.find((item) => item.command === id)?.enablement ?? "",
      /isWorkspaceTrusted/,
    );
  }
  for (const label of [
    "Review Changes",
    "Show Review Findings",
    "Fix Workspace Diagnostics (Preview)",
    "Review Staged Changes",
    "Show Staged Findings",
    "Repair Failed Test (Preview)",
    "Ask Debug Context",
  ])
    assert.ok(readme.includes(`OMP: ${label}`));
});

test("new-window worktree creation is an OMP overflow and Command Palette action, not the session plus action", () => {
  const id = "omp.newWorktreeInNewWindow";
  const enablement = "isWorkspaceTrusted && workspaceFolderCount != 0 && !isWeb && !remoteName && !virtualWorkspace";
  const contributed = manifest.contributes.commands.find(({ command }) => command === id);
  assert.deepEqual(contributed, { command: id, title: "New Worktree in New Window", category: "OMP", enablement });
  const actions = manifest.contributes.menus["view/title"];
  const action = actions.find(({ command }) => command === id);
  assert.deepEqual(action, { command: id, group: "workspace@10", when: `view == omp.chatView && ${enablement}` });
  assert.equal(actions.find(({ command }) => command === "omp.newConcurrentSession")?.group, "navigation@1");
  assert.ok(!manifest.contributes.menus.commandPalette.some(({ command }) => command === id));
});

test("session navigation commands keep stable IDs and guarded, overridable chords", () => {
  const raw = JSON.parse(readFileSync("package.json", "utf8"));
  const sidebar = readFileSync("src/vscode/views/sidebar.ts", "utf8");
  for (const [command, title, key, mac] of [
    ["omp.switchSession", "Switch Session", "s", "s"],
    ["omp.previousSession", "Previous Session", "left", "left"],
    ["omp.nextSession", "Next Session", "right", "right"],
  ]) {
    assert.deepEqual(
      manifest.contributes.commands.find((item) => item.command === command),
      {
        command,
        title,
        category: "OMP",
        enablement: "isWorkspaceTrusted",
      },
    );
    assert.ok(sidebar.includes(`registerCommand("${command}"`));
    assert.deepEqual(
      raw.contributes.keybindings.find((item: { command: string }) => item.command === command),
      {
        command,
        key: `ctrl+k ctrl+alt+shift+${key}`,
        mac: `cmd+k cmd+alt+shift+${mac}`,
        when: "isWorkspaceTrusted && !terminalFocus && !inQuickOpen",
      },
    );
  }
  assert.ok(sidebar.includes('registerCommand("omp.openChat", () => provider.showSessions())'));
});

test("extension editor commands use matching IDs, guarded context and keyboard bindings", () => {
  const controller = readFileSync("src/vscode/views/extensionUiDialogs.ts", "utf8");
  assert.ok(readFileSync("src/extension.ts", "utf8").includes("registerExtensionUiDialogs(context, runtime)"));
  const raw = JSON.parse(readFileSync("package.json", "utf8"));
  for (const action of ["submit", "cancel"]) {
    const id = `omp.extensionEditor.${action}`;
    assert.ok(controller.includes(`"${id}"`));
    assert.equal(
      manifest.contributes.commands.find((item) => item.command === id)?.enablement,
      "isWorkspaceTrusted && omp.extensionEditorActive",
    );
    assert.equal(
      manifest.contributes.menus["editor/title"].find((item) => item.command === id)?.when,
      "omp.extensionEditorActive",
    );
    assert.match(
      raw.contributes.keybindings.find((item: { command: string }) => item.command === id).when,
      /editorTextFocus.*omp.extensionEditorActive/,
    );
  }
});

test("timed extension confirmations expose approval only for the active owned review", () => {
  const controller = readFileSync("src/vscode/views/extensionUiDialogs.ts", "utf8");
  for (const action of ["allow", "block"]) {
    const id = `omp.extensionDialog.${action}`;
    assert.ok(controller.includes(`"${id}"`));
    assert.equal(
      manifest.contributes.commands.find((item) => item.command === id)?.enablement,
      "isWorkspaceTrusted && omp.extensionConfirmationActive",
    );
    assert.equal(
      manifest.contributes.menus["editor/title"].find((item) => item.command === id)?.when,
      "omp.extensionConfirmationActive",
    );
  }
});

test("quick-fix menu contributions are hidden for read-only editors", () => {
  for (const menu of ["editor/title", "editor/context"]) {
    const contribution = manifest.contributes.menus[menu].find((item) => item.command === "omp.quickFix");

    assert.ok(contribution, `missing OMP quick fix contribution in ${menu}`);
    assert.match(contribution.when ?? "", /(?:^|&&)\s*!editorReadonly(?:\s*&&|$)/);
  }
});

test("development launchers target the intended extension mode", () => {
  const launch = JSON.parse(readFileSync(".vscode/launch.json", "utf8")) as {
    configurations: { type: string; args: string[] }[];
  };
  const hosts = launch.configurations.filter((configuration) => configuration.type === "extensionHost");
  assert.ok(hosts.length > 0, "missing Extension Development Host configuration");
  for (const host of hosts) {
    assert.deepEqual(host.args, ["--extensionDevelopmentPath=${workspaceFolder}"]);
  }

  assert.equal(manifest.scripts.dev, "npm run install:extension && node scripts/open-dev-window.mjs");
  assert.equal(manifest.scripts["dev:pi"], undefined);
});
