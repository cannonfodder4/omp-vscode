import * as vscode from "vscode";

export const ompSettingsExtensionId = "liyang.omp-vscode";

export function registerOmpSettingsCommand(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand("omp.openSettings", async () => {
      await vscode.commands.executeCommand("workbench.action.openSettings", `@ext:${ompSettingsExtensionId}`);
    }),
  );
}
