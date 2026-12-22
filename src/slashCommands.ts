const commands = [
  { name: "new", description: "Start a new OMP session" },
  { name: "rewind", description: "Rewind to an earlier user message" },
  { name: "model", description: "Choose the current session model" },
  { name: "thinking", description: "Choose the model thinking level" },
  { name: "settings", description: "Open OMP Settings in VS Code" },
  { name: "skills", description: "Discover and insert a loaded OMP skill" },
  { name: "commands", description: "Discover and insert an OMP command, prompt template, or skill" },
  { name: "resume", description: "Search saved sessions in this workspace" },
  { name: "session", description: "Show conversation details and context usage" },
  { name: "reconnect", description: "Connect to OMP and refresh conversation history" },
  { name: "compact", description: "Manually compact the session context; accepts optional instructions" },
  { name: "reload", description: "Reload OMP resources without a model request" },
] as const;

export const sidebarSlashCommands = commands.map((command) => ({ ...command, source: "sidebar" as const }));

export function parseSidebarSlashCommand(
  text: string,
): { readonly name: (typeof commands)[number]["name"]; readonly arguments: string } | undefined {
  const match = /^\/([^\s]+)(?:\s+([\s\S]*))?$/.exec(text.trim());
  const command = commands.find((candidate) => candidate.name === match?.[1]);
  return command ? { name: command.name, arguments: match?.[2]?.trim() ?? "" } : undefined;
}

export function discoverSlashCommands(commands: readonly Record<string, unknown>[], skillsOnly = false) {
  const names = new Set(sidebarSlashCommands.map((command) => command.name as string));
  return commands.flatMap((command) => {
    if (
      typeof command.name !== "string" ||
      command.name.length > 200 ||
      !/^[^\s/]+$/.test(command.name) ||
      /^vscode-omp-/i.test(command.name) ||
      names.has(command.name) ||
      (skillsOnly && command.source !== "skill")
    )
      return [];
    names.add(command.name);
    return [
      {
        name: command.name,
        description: typeof command.description === "string" ? command.description.slice(0, 1_000) : undefined,
        source: typeof command.source === "string" ? command.source : undefined,
      },
    ];
  });
}
