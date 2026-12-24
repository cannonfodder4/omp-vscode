import { createHash } from "node:crypto";
import { constants, type Dirent } from "node:fs";
import { type FileHandle, lstat, open, readdir, realpath } from "node:fs/promises";
import path from "node:path";
import { parseAgentPrompt } from "../../prompts";
import { findSessionHeaderText } from "./sessionHeader";

const maxHeaderBytes = 16_385;
const maxHeadBytes = 256 * 1024;
const metadataChunkBytes = 64 * 1024;
const maxMetadataLineBytes = 256 * 1024;
const maxMetadataScanBytes = 512 * 1024;
const maxDiscoveryReadBytes = 64 * 1024 * 1024;
const minCandidateBudgetBytes = metadataChunkBytes;
const maxTitleCharacters = 160;
const defaultLimit = 100;
const statBatchSize = 50;

interface ReadBudget {
  remaining: number;
}

export interface PiSessionSummary {
  readonly key: string;
  readonly path: string;
  readonly sessionId: string;
  readonly title: string;
  readonly updatedAt: number;
}

interface ScannedSessionSummary extends PiSessionSummary {
  readonly continuationOf?: string;
}

export function piSessionKey(sessionPath: string): string {
  return createHash("sha256").update(sessionPath).digest("hex").slice(0, 24);
}

/** List bounded metadata for recent sessions, or return undefined when root discovery is unavailable. */
export async function listRecentPiSessions(
  activeSessionFile: string,
  cwd: string,
  limit = defaultLimit,
): Promise<PiSessionSummary[] | undefined> {
  if (!path.isAbsolute(activeSessionFile) || activeSessionFile.includes("\0")) return [];
  const requestedLimit = Number.isSafeInteger(limit) ? Math.max(0, Math.min(limit, defaultLimit)) : defaultLimit;
  if (requestedLimit === 0) return [];

  let canonicalCwd: string;
  try {
    canonicalCwd = await realpath(cwd);
  } catch {
    return undefined;
  }

  const directory = path.dirname(activeSessionFile);
  let entries: Dirent[];
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch {
    return undefined;
  }

  const sessionEntries = entries.filter((entry) => entry.name.endsWith(".jsonl"));
  const candidates: { readonly path: string; readonly updatedAt: number }[] = [];
  for (let offset = 0; offset < sessionEntries.length; offset += statBatchSize) {
    const batch = await Promise.all(
      sessionEntries.slice(offset, offset + statBatchSize).map(async (entry) => {
        const filePath = path.join(directory, entry.name);
        try {
          const stats = await lstat(filePath);
          return stats.isFile() ? { path: filePath, updatedAt: stats.mtimeMs } : undefined;
        } catch {
          return undefined;
        }
      }),
    );
    candidates.push(
      ...batch.filter((candidate): candidate is { path: string; updatedAt: number } => Boolean(candidate)),
    );
  }
  candidates.sort((left, right) => right.updatedAt - left.updatedAt);

  const budget: ReadBudget = { remaining: maxDiscoveryReadBytes };
  const summaries: ScannedSessionSummary[] = [];
  for (const candidate of candidates) {
    if (summaries.length >= requestedLimit || budget.remaining === 0) break;
    const budgetBefore = budget.remaining;
    const summary = await readSessionSummary(candidate.path, canonicalCwd, candidate.updatedAt, budget);
    const consumed = budgetBefore - budget.remaining;
    budget.remaining = Math.max(0, budget.remaining - Math.max(0, minCandidateBudgetBytes - consumed));
    if (summary) summaries.push(summary);
  }
  return foldContinuationSummaries(summaries, activeSessionFile);
}

/**
 * Fold OMP continuation copies along a `continuationOf` chain only while their title matches the parent
 * copy (sibling files made when another process holds the file). Renamed branches and deliberate forks
 * without `continuationOf` keep their own row. Files on disk are never touched.
 */
function foldContinuationSummaries(
  summaries: readonly ScannedSessionSummary[],
  activeSessionFile: string,
): PiSessionSummary[] {
  const byId = new Map<string, ScannedSessionSummary>();
  for (const summary of summaries) {
    if (!byId.has(summary.sessionId)) byId.set(summary.sessionId, summary);
  }
  const groups = new Map<string, ScannedSessionSummary[]>();
  for (const summary of summaries) {
    const groupKey = continuationRootKey(summary, byId);
    const group = groups.get(groupKey);
    if (group) group.push(summary);
    else groups.set(groupKey, [summary]);
  }
  const folded: PiSessionSummary[] = [];
  for (const group of groups.values()) {
    const active = group.find((member) => member.path === activeSessionFile);
    const shown = active ?? group[0];
    if (!shown) continue;
    const fallbackTitle = group.find((member) => member.title !== "New conversation")?.title ?? shown.title;
    folded.push({
      key: shown.key,
      path: shown.path,
      sessionId: shown.sessionId,
      title: shown.title === "New conversation" ? fallbackTitle : shown.title,
      updatedAt: shown.updatedAt,
    });
  }
  return folded.sort((left, right) => right.updatedAt - left.updatedAt);
}

function continuationRootKey(summary: ScannedSessionSummary, byId: ReadonlyMap<string, ScannedSessionSummary>): string {
  let cursor = summary;
  const seen = new Set<string>([cursor.sessionId]);
  while (cursor.continuationOf && !seen.has(cursor.continuationOf)) {
    const parent = byId.get(cursor.continuationOf);
    if (!parent || parent.title !== cursor.title) return cursor.sessionId;
    seen.add(parent.sessionId);
    cursor = parent;
  }
  return cursor.sessionId;
}

async function readSessionSummary(
  sessionPath: string,
  canonicalCwd: string,
  fallbackUpdatedAt: number,
  budget: ReadBudget,
): Promise<ScannedSessionSummary | undefined> {
  let handle: FileHandle | undefined;
  try {
    handle = await open(sessionPath, constants.O_RDONLY | constants.O_NOFOLLOW);
    const stats = await handle.stat();
    if (!stats.isFile()) return undefined;

    const headLength = Math.min(stats.size, maxHeadBytes);
    const headBuffer = Buffer.alloc(headLength);
    const headerLength = Math.min(headLength, maxHeaderBytes);
    let headBytesRead = await readBounded(handle, headBuffer, 0, headerLength, 0, budget);
    const initialHead = headBuffer.subarray(0, headBytesRead).toString("utf8");
    const initialScan = findSessionHeaderText(initialHead);
    if (!initialScan) return undefined;
    const header = initialScan.header;
    if (typeof header.id !== "string" || typeof header.cwd !== "string" || !path.isAbsolute(header.cwd))
      return undefined;
    if (!(await sameWorkspace(header.cwd, canonicalCwd))) return undefined;

    if (headBytesRead < headLength) {
      headBytesRead += await readBounded(
        handle,
        headBuffer,
        headBytesRead,
        headLength - headBytesRead,
        headBytesRead,
        budget,
      );
    }
    const head = headBuffer.subarray(0, headBytesRead).toString("utf8");
    const parsedHeadLines = completeLines(head);
    const firstPrompt = firstUserPrompt(parsedHeadLines) ?? extractUserTextPrefix(head);
    const hasHeadPrompt = Boolean(firstPrompt?.trim());
    const tail = await readTailMetadata(handle, stats.size, budget, hasHeadPrompt);
    const titleSlot = typeof initialScan.title === "string" && initialScan.title.trim() ? initialScan.title : undefined;
    const headerTitle = typeof header.title === "string" && header.title.trim() ? header.title : undefined;
    const explicitTitle = titleSlot ?? tail.sessionName ?? headerTitle;
    const promptTitle = firstPrompt?.trim() ? titleFromPrompt(firstPrompt).trim() : "";
    const hasAssistant = head.includes('"role":"assistant"') || tail.hasAssistant;

    let gapPrompt = "";
    if (!explicitTitle && !promptTitle && !hasAssistant) {
      const coveredEnd = Math.min(stats.size, tail.scannedFromOffset);
      if (coveredEnd <= headBytesRead) return undefined;
      const gap = await scanGapForConversation(handle, headBytesRead, coveredEnd, budget);
      if (!gap.found && gap.completed) return undefined;
      gapPrompt = gap.prompt ?? "";
    }
    return {
      key: piSessionKey(sessionPath),
      path: sessionPath,
      sessionId: header.id.slice(0, 200),
      title: normalizeTitle(explicitTitle ?? (promptTitle || gapPrompt)),
      updatedAt: Number.isFinite(stats.mtimeMs) ? stats.mtimeMs : fallbackUpdatedAt,
      ...(typeof header.continuationOf === "string" && header.continuationOf.trim()
        ? { continuationOf: header.continuationOf.slice(0, 200) }
        : {}),
    };
  } catch {
    return undefined;
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

async function sameWorkspace(source: string, canonicalCwd: string): Promise<boolean> {
  try {
    return (await realpath(source)) === canonicalCwd;
  } catch {
    return false;
  }
}

async function readBounded(
  handle: FileHandle,
  buffer: Buffer,
  bufferOffset: number,
  length: number,
  position: number,
  budget: ReadBudget,
): Promise<number> {
  let total = 0;
  while (total < length && budget.remaining > 0) {
    const requested = Math.min(length - total, budget.remaining);
    const { bytesRead } = await handle.read(buffer, bufferOffset + total, requested, position + total);
    if (bytesRead === 0) break;
    total += bytesRead;
    budget.remaining -= bytesRead;
  }
  return total;
}

interface TailMetadata {
  readonly sessionName?: string;
  readonly hasAssistant: boolean;
  readonly scannedFromOffset: number;
}

async function readTailMetadata(
  handle: FileHandle,
  size: number,
  budget: ReadBudget,
  hasHeadPrompt: boolean,
): Promise<TailMetadata> {
  const scanStart = Math.max(0, size - maxMetadataScanBytes);
  let offset = size;
  let suffix = Buffer.alloc(0);
  let overlong = false;
  let sessionName: string | undefined;
  let hasAssistant = false;
  let scannedFromOffset = size;

  const inspectLine = (lineText: string): void => {
    if (!hasAssistant && lineText.includes('"role":"assistant"')) hasAssistant = true;
    if (sessionName !== undefined) return;
    const parsed = parseRecord(lineText);
    if (parsed?.type === "session_info") {
      if (typeof parsed.name === "string" && parsed.name.trim()) sessionName = parsed.name;
    } else if (parsed?.type === "title_change") {
      if (typeof parsed.title === "string" && parsed.title.trim()) sessionName = parsed.title;
    }
  };

  while (offset > scanStart && budget.remaining > 0) {
    const length = Math.min(metadataChunkBytes, offset - scanStart, budget.remaining);
    offset -= length;
    const buffer = Buffer.alloc(length);
    const bytesRead = await readBounded(handle, buffer, 0, length, offset, budget);
    if (bytesRead > 0) scannedFromOffset = offset;
    const chunk = buffer.subarray(0, bytesRead);
    let lineEnd = chunk.length;

    for (let index = chunk.length - 1; index >= 0; index -= 1) {
      if (chunk[index] !== 0x0a) continue;
      const segment = chunk.subarray(index + 1, lineEnd);
      if (!overlong && segment.length + suffix.length <= maxMetadataLineBytes) {
        inspectLine(Buffer.concat([segment, suffix]).toString("utf8"));
      }
      suffix = Buffer.alloc(0);
      overlong = false;
      lineEnd = index;
      if (sessionName !== undefined && (hasAssistant || hasHeadPrompt)) break;
    }
    if (sessionName !== undefined && (hasAssistant || hasHeadPrompt)) break;

    const prefix = chunk.subarray(0, lineEnd);
    if (!overlong && prefix.length + suffix.length <= maxMetadataLineBytes) {
      suffix = Buffer.concat([prefix, suffix]);
    } else {
      suffix = Buffer.alloc(0);
      overlong = true;
    }
  }

  if (!overlong && suffix.length > 0) {
    inspectLine(suffix.toString("utf8"));
  }
  return { sessionName, hasAssistant, scannedFromOffset };
}

async function scanGapForConversation(
  handle: FileHandle,
  startOffset: number,
  endOffset: number,
  budget: ReadBudget,
): Promise<{ found: boolean; completed: boolean; prompt?: string }> {
  let position = startOffset;
  let carry = Buffer.alloc(0);
  let overlong = false;
  const buffer = Buffer.alloc(metadataChunkBytes);

  while (position < endOffset && budget.remaining > 0) {
    const length = Math.min(metadataChunkBytes, endOffset - position, budget.remaining);
    const bytesRead = await readBounded(handle, buffer, 0, length, position, budget);
    if (bytesRead === 0) break;
    const chunk = buffer.subarray(0, bytesRead);
    let lineStart = 0;

    for (let index = 0; index < chunk.length; index += 1) {
      if (chunk[index] !== 0x0a) continue;
      const segment = chunk.subarray(lineStart, index);
      if (!overlong) {
        const combined = carry.length > 0 ? Buffer.concat([carry, segment]) : segment;
        if (combined.length <= maxMetadataLineBytes) {
          const lineText = combined.toString("utf8");
          if (lineText.includes('"role":"assistant"')) return { found: true, completed: true };
          if (lineText.includes('"role":"user"')) {
            const parsed = parseRecord(lineText);
            const text = firstUserPrompt(parsed ? [parsed] : []);
            if (text?.trim()) return { found: true, completed: true, prompt: text };
          }
        } else {
          overlong = true;
        }
      }
      carry = Buffer.alloc(0);
      overlong = false;
      lineStart = index + 1;
    }

    const remainder = chunk.subarray(lineStart);
    if (!overlong && carry.length + remainder.length <= maxMetadataLineBytes) {
      carry = carry.length > 0 ? Buffer.concat([carry, remainder]) : Buffer.from(remainder);
    } else {
      carry = Buffer.alloc(0);
      overlong = true;
    }
    position += bytesRead;
  }

  return { found: false, completed: position >= endOffset };
}

function completeLines(value: string): Record<string, unknown>[] {
  const lines = value.split("\n");
  if (!value.endsWith("\n")) lines.pop();
  return lines.flatMap((line) => {
    const parsed = parseRecord(line);
    return parsed ? [parsed] : [];
  });
}

function parseRecord(value: string): Record<string, unknown> | undefined {
  if (!value || value.length > maxHeadBytes) return undefined;
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

function firstUserPrompt(entries: readonly Record<string, unknown>[]): string | undefined {
  for (const entry of entries) {
    if (entry.type !== "message" || !isRecord(entry.message) || entry.message.role !== "user") continue;
    const text = contentText(entry.message.content);
    if (text) return text;
  }
  return undefined;
}

function contentText(content: unknown): string | undefined {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return undefined;
  for (const block of content) {
    if (isRecord(block) && block.type === "text" && typeof block.text === "string" && block.text.trim())
      return block.text;
  }
  return undefined;
}

/** Recover an early user text block even when a following base64 image makes the JSONL record too large to parse. */
function extractUserTextPrefix(value: string): string | undefined {
  const roleIndex = value.indexOf('"role":"user"');
  if (roleIndex < 0) return undefined;
  for (const field of ['"text":', '"content":']) {
    const fieldIndex = value.indexOf(field, roleIndex);
    if (fieldIndex < 0) continue;
    const quoteIndex = value.indexOf('"', fieldIndex + field.length);
    if (quoteIndex < 0) continue;
    const encoded = scanJsonString(value, quoteIndex);
    if (!encoded) continue;
    try {
      const decoded: unknown = JSON.parse(encoded);
      if (typeof decoded === "string" && decoded.trim()) return decoded;
    } catch {
      /* Ignore malformed or truncated metadata. */
    }
  }
  return undefined;
}

function scanJsonString(value: string, start: number): string | undefined {
  let escaped = false;
  for (let index = start + 1; index < value.length; index += 1) {
    const character = value[index];
    if (escaped) {
      escaped = false;
    } else if (character === "\\") {
      escaped = true;
    } else if (character === '"') {
      return value.slice(start, index + 1);
    }
  }
  return undefined;
}

function titleFromPrompt(prompt: string): string {
  // OMP stores expanded /skill: commands as a leading block followed by optional user arguments.
  const skill = /^<skill name="([^"]+)" location="[^"]+">\n[\s\S]*?\n<\/skill>(?:\n\n([\s\S]+))?$/.exec(prompt);
  if (!skill) return parseAgentPrompt(prompt).request;
  const [, name, args] = skill;
  return args ? `/skill:${name} ${args}` : `/skill:${name}`;
}

function normalizeTitle(value: string): string {
  const compact = value.replace(/\s+/g, " ").trim();
  if (!compact) return "New conversation";
  return compact.length > maxTitleCharacters ? `${compact.slice(0, maxTitleCharacters - 1).trimEnd()}…` : compact;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
