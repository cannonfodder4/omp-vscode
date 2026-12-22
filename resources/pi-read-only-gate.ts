import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import * as piPackage from "@earendil-works/pi-coding-agent";

const readOnlyPolicyMarker = "<<<PI_VSCODE_POLICY: read-only>>>";
const readOnlyTools = new Set([
  "read",
  "grep",
  "find",
  "ls",
  "glob",
  "vscode_context",
  "vscode_code_context",
  "vscode_annotate",
]);

export default function (pi: ExtensionAPI) {
  pi.registerCommand("vscode-omp-read-only-ready", {
    description: `VS Code read-only direct-shell policy v1; OMP ${piPackage.VERSION}`,
    handler: async () => {
      throw new Error("This capability marker is discovery-only.");
    },
  });
  // OMP input handlers run before extension-command dispatch. Pass an available control
  // command through; block only when it is absent (catalog/dispatch race or replacement)
  // so the reserved namespace never becomes model input.
  pi.on("input", (event, ctx) => {
    if (/^\/vscode-omp-control(?:\s|$)/.test(event.text)) {
      const available =
        typeof pi.getCommands === "function" &&
        pi.getCommands().some((command) => command.name === "vscode-omp-control" && command.source === "extension");
      if (available) return undefined;
      ctx.ui.notify("The packaged VS Code control command is unavailable. Input was blocked.", "error");
      return { handled: true };
    }
  });
  let policyActive = false;
  let previousTools: string[] | undefined;

  const restoreTools = () => {
    if (previousTools) {
      pi.setActiveTools(previousTools);
    }
    previousTools = undefined;
    policyActive = false;
  };

  pi.on("before_agent_start", (event) => {
    if (event.messageType === "custom" || !event.prompt.startsWith(`${readOnlyPolicyMarker}\n`)) {
      return;
    }
    if (!policyActive) {
      previousTools = pi.getActiveTools();
    }
    policyActive = true;
    pi.setActiveTools(pi.getActiveTools().filter((tool) => readOnlyTools.has(tool)));
  });

  pi.on("tool_call", (event) => {
    if (policyActive && !readOnlyTools.has(event.toolName)) {
      return {
        block: true,
        reason: `Blocked ${event.toolName}: this VS Code editor action is preview-only.`,
      };
    }
  });

  pi.on("user_bash", () => {
    if (policyActive) throw new Error("Direct shell blocked: this VS Code editor action is preview-only.");
  });

  pi.on("agent_settled", restoreTools);
  pi.on("session_shutdown", restoreTools);
}
