import { lstat, readdir, rm, unlink } from "node:fs/promises";
import path from "node:path";

const sessionSuffixes = [".jsonl.gz", ".jsonl"] as const;

export interface SessionSidecarCleanupResult {
  readonly removedArtifacts: boolean;
  readonly errorCount: number;
}

/**
 * Best-effort cleanup after a session's `.jsonl` has already been deleted: remove its sibling artifacts
 * directory (`foo.jsonl` -> sibling `foo/`) and `<base>.<...>.bak` backup leftovers, mirroring OMP's
 * `deleteSessionWithArtifacts` filesystem side effects.
 *
 * Deliberately does NOT touch SQLite stores (`history.db`, `stats.db`): OMP uses `bun:sqlite` and its table
 * schemas are internal moving targets. Leftover index rows cannot resurrect a missing transcript and are
 * reconciled by OMP's own gc pass. Never throws: the transcript deletion itself has already succeeded.
 */
export async function removeSessionSidecars(sessionFile: string): Promise<SessionSidecarCleanupResult> {
  let removedArtifacts = false;
  let errorCount = 0;
  const noteError = (error: unknown) => {
    if ((error as NodeJS.ErrnoException | undefined)?.code !== "ENOENT") errorCount += 1;
  };

  const suffix = sessionSuffixes.find((item) => sessionFile.endsWith(item));
  if (!suffix) return { removedArtifacts, errorCount };

  const dir = path.dirname(sessionFile);
  const base = path.basename(sessionFile);
  const artifactsDir = sessionFile.slice(0, -suffix.length);
  if (
    artifactsDir &&
    artifactsDir !== dir &&
    path.dirname(artifactsDir) === dir &&
    path.basename(artifactsDir).length > 0
  ) {
    try {
      const stats = await lstat(artifactsDir);
      if (stats.isSymbolicLink()) {
        // Unlink the link itself, never follow a symlink into another directory.
        await unlink(artifactsDir);
        removedArtifacts = true;
      } else if (stats.isDirectory()) {
        await rm(artifactsDir, { recursive: true, force: true });
        removedArtifacts = true;
      }
    } catch (error) {
      noteError(error);
    }
  }

  try {
    const names = await readdir(dir);
    const prefix = `${base}.`;
    await Promise.all(
      names.map(async (name) => {
        if (!name.startsWith(prefix) || !name.endsWith(".bak")) return;
        try {
          await unlink(path.join(dir, name));
        } catch (error) {
          noteError(error);
        }
      }),
    );
  } catch (error) {
    noteError(error);
  }

  return { removedArtifacts, errorCount };
}
