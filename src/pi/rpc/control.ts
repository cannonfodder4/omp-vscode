export const controlCommand = "vscode-omp-control";
export const controlResultPrefix = "PI_VSCODE_CONTROL_RESULT:";
export const packagedCommands = [
  [controlCommand, "pi-control.ts"],
  ["vscode-omp-bridge-ready", "pi-bridge.ts"],
  ["vscode-omp-read-only-ready", "pi-read-only-gate.ts"],
] as const;

/** OMP's extension command catalog omits sourceInfo; use its unique packaged description markers. */
const ompCommandDescriptions: Readonly<Record<string, string>> = {
  [controlCommand]: "Internal VS Code resource reload and session navigation",
  "vscode-omp-bridge-ready": "Internal VS Code context bridge readiness marker",
};
const ompReadOnlyPolicyDescription = /^VS Code read-only direct-shell policy v1; OMP \d+\.\d+\.\d+$/;

export function matchesOmpPackagedCommand(name: string, description: unknown): boolean {
  if (typeof description !== "string") return false;
  if (name === "vscode-omp-read-only-ready") return ompReadOnlyPolicyDescription.test(description);
  return ompCommandDescriptions[name] === description;
}

/** Discovery is read-only. Never dispatch an absent or shadowed command as a prompt. */
export async function verifyPackagedCommands(commands: readonly unknown[]): Promise<void> {
  for (const [name] of packagedCommands) {
    const matches = commands.filter((value) => isRecord(value) && value.name === name);
    const command = matches[0];
    if (matches.length !== 1 || !isRecord(command) || command.source !== "extension")
      throw new Error(
        `Unsupported OMP control route: missing or conflicting ${name}. Packaged command metadata is required.`,
      );
    if (!matchesOmpPackagedCommand(name, command.description))
      throw new Error(`Unsupported OMP control route: ${name} is not owned by the packaged resource.`);
  }
}

export interface PiTreeEntry {
  readonly id: string;
  readonly parentId: string | null;
  readonly type: string;
  readonly role?: string;
  readonly text: string;
  readonly label?: string;
  readonly depth: number;
}
export interface PiSessionTree {
  readonly entries: readonly PiTreeEntry[];
  readonly leafId: string | null;
}

/** Iterative, bounded validation; never recurse through extension-supplied trees. */
export function parseSessionTree(data: unknown): PiSessionTree {
  if (!isRecord(data) || !Array.isArray(data.tree) || !validLeaf(data.leafId))
    throw new Error("Invalid OMP session tree.");
  const entries: PiTreeEntry[] = [];
  const ids = new Set<string>();
  const objects = new Set<unknown>();
  const stack = data.tree
    .map((node: unknown) => ({ node, depth: 0, parent: undefined as string | undefined }))
    .reverse();
  while (stack.length) {
    const { node, depth, parent } = stack.pop()!;
    if (entries.length >= 2_000 || depth > 100 || objects.has(node))
      throw new Error("OMP session tree exceeds 2,000 entries / 100 levels or contains a cycle.");
    objects.add(node);
    if (!isRecord(node) || !isRecord(node.entry) || !Array.isArray(node.children))
      throw new Error("Invalid OMP session tree node.");
    const entry = node.entry;
    if (!validId(entry.id) || !validLeaf(entry.parentId) || typeof entry.type !== "string" || ids.has(entry.id))
      throw new Error("Invalid or duplicate OMP entry identity.");
    if (parent !== undefined && entry.parentId !== parent) throw new Error("OMP tree parent mismatch.");
    ids.add(entry.id);
    const message = isRecord(entry.message) ? entry.message : undefined;
    entries.push({
      id: entry.id,
      parentId: entry.parentId,
      type: entry.type.slice(0, 100),
      role: typeof message?.role === "string" ? message.role.slice(0, 100) : undefined,
      text: contentText(
        message?.content ?? entry.content ?? entry.summary,
        message?.role === "user" || entry.type === "custom_message",
      ),
      label: typeof node.label === "string" ? node.label.slice(0, 200) : undefined,
      depth,
    });
    if (stack.length + node.children.length + entries.length > 2_000)
      throw new Error("OMP session tree exceeds 2,000 entries.");
    for (let index = node.children.length - 1; index >= 0; index--)
      stack.push({ node: node.children[index], depth: depth + 1, parent: entry.id });
  }
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  for (const entry of entries) {
    const parent = entry.parentId === null ? undefined : byId.get(entry.parentId);
    if (parent && entry.depth !== parent.depth + 1) throw new Error("OMP tree parent chain is cyclic or inconsistent.");
  }
  if (data.leafId !== null && !ids.has(data.leafId)) throw new Error("OMP tree leaf is missing.");
  return { entries, leafId: data.leafId };
}
export function validId(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9._-]{1,200}$/.test(value);
}
function validLeaf(value: unknown): value is string | null {
  return value === null || validId(value);
}
function contentText(content: unknown, complete: boolean): string {
  const limit = complete ? 50_000 : 10_000;
  let text = "";
  if (typeof content === "string") text = content;
  else if (Array.isArray(content)) {
    for (const part of content) {
      if (isRecord(part) && part.type === "text" && typeof part.text === "string") text += part.text;
      if (text.length > limit) break;
    }
  }
  if (complete && text.length > limit) throw new Error("OMP branch draft exceeds 50,000 characters.");
  return text.slice(0, limit);
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
