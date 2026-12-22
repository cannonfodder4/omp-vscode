import type { PiLaunchDescription } from "../../piLaunch";

/** Resolve the configured OMP runtime only at process creation. */
export function resolvePiRuntime(configured: string): PiLaunchDescription {
  return { executablePath: configured.trim() || "omp" };
}
