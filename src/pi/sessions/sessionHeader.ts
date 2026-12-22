/** Bounded header parsing shared by session files written by OMP and OMP. */
export interface SessionHeaderScan {
  readonly header: Record<string, unknown>;
  readonly title?: string;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseLine(line: string): Record<string, unknown> | undefined {
  const trimmed = line.trim();
  if (!trimmed) return undefined;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return record(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function isTitleSlot(value: Record<string, unknown>): boolean {
  return (
    value.type === "title" &&
    value.v === 1 &&
    typeof value.title === "string" &&
    typeof value.updatedAt === "string" &&
    typeof value.pad === "string"
  );
}

/**
 * OMP writes a fixed-width title slot before the OMP-compatible session header.
 * Accept either a legacy header on the first record or one valid title slot followed by it.
 */
export function findSessionHeaderLines(lines: readonly string[]): SessionHeaderScan | undefined {
  let title: string | undefined;
  let sawTitle = false;
  for (const line of lines) {
    const value = parseLine(line);
    if (!value) {
      if (!line.trim()) continue;
      return undefined;
    }
    if (value.type === "session") {
      return title === undefined ? { header: value } : { header: value, title };
    }
    if (!sawTitle && isTitleSlot(value)) {
      sawTitle = true;
      title = value.title as string;
      continue;
    }
    return undefined;
  }
  return undefined;
}

export function findSessionHeaderText(text: string): SessionHeaderScan | undefined {
  return findSessionHeaderLines(text.split("\n"));
}
