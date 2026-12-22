import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import path from "node:path";
import { findSessionHeaderText } from "./sessionHeader";

export class MissingSessionFileError extends Error {
  public readonly code = "ENOENT";

  public constructor(cause: unknown) {
    super("ENOENT: The saved OMP session file is missing.", { cause });
    this.name = "MissingSessionFileError";
  }
}

/** Resolve an OMP-assigned file path without creating its not-yet-written leaf or parents. */
export async function canonicalAssignedSessionPath(sessionFile: string): Promise<string> {
  if (!path.isAbsolute(sessionFile) || sessionFile.length > 4_096 || sessionFile.includes("\0"))
    throw new Error("Invalid OMP session path.");
  let current = sessionFile;
  const missing: string[] = [];
  for (;;) {
    try {
      const canonical = await realpath(current);
      return missing.length ? path.join(canonical, ...missing.reverse()) : canonical;
    } catch (error) {
      if (!error || typeof error !== "object" || !("code" in error) || error.code !== "ENOENT") throw error;
      const parent = path.dirname(current);
      if (parent === current) return path.join(current, ...missing.reverse());
      missing.push(path.basename(current));
      current = parent;
    }
  }
}

/** Only controlled recovery may reopen a captured assigned path before its first save. */
export async function assertAssignedSessionWorkspace(sessionFile: string, cwd: string): Promise<void> {
  try {
    await assertSessionWorkspace(sessionFile, cwd);
  } catch (error) {
    if (!error || typeof error !== "object" || !("code" in error) || error.code !== "ENOENT") throw error;
    const missing = await lstat(sessionFile).then(
      () => false,
      (failure: NodeJS.ErrnoException) => {
        if (failure.code === "ENOENT") return true;
        throw failure;
      },
    );
    if (!missing) throw error; // An existing header with a missing cwd is not an unsaved session.
    await canonicalAssignedSessionPath(sessionFile);
    await realpath(cwd);
  }
}

/** Read only the bounded JSONL header; never load a full session to identify its workspace. */
export async function assertSessionWorkspace(sessionFile: string, cwd: string): Promise<void> {
  if (!path.isAbsolute(sessionFile) || sessionFile.includes("\0")) throw new Error("Invalid OMP session path.");
  const handle = await open(sessionFile, constants.O_RDONLY | constants.O_NOFOLLOW).catch(async (error) => {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      const missing = await lstat(sessionFile).then(
        () => false,
        (failure: NodeJS.ErrnoException) => {
          if (failure.code === "ENOENT") return true;
          throw failure;
        },
      );
      if (missing) throw new MissingSessionFileError(error);
    }
    throw error;
  });
  try {
    if (!(await handle.stat()).isFile()) throw new Error("OMP session is not a regular file.");
    const bytes = Buffer.alloc(16_384);
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
    const head = bytes.subarray(0, bytesRead);
    if (head.indexOf(10) < 0) throw new Error("OMP session header is missing or oversized.");
    const scan = findSessionHeaderText(head.toString("utf8"));
    if (!scan) throw new Error("Invalid OMP session header.");
    const source = scan.header.cwd;
    if (typeof source !== "string" || !path.isAbsolute(source) || (await realpath(source)) !== (await realpath(cwd)))
      throw new Error(
        "OMP session belongs to another working directory. Open that workspace explicitly before resuming.",
      );
  } finally {
    await handle.close();
  }
}
