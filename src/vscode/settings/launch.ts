import * as vscode from "vscode";
import type { PiInvocationOptions } from "../../piLaunch";
import { type PiConfiguration, piConfiguration } from "./configuration";

export function readPiInvocationSettings(resource?: vscode.Uri): PiInvocationOptions {
  const configuration = piConfiguration(undefined, resource);
  const resourceFolder = resource ? vscode.workspace.getWorkspaceFolder(resource) : undefined;
  const fallbackFolder = vscode.workspace.workspaceFolders?.[0];
  const cwd = resourceFolder?.uri.fsPath ?? fallbackFolder?.uri.fsPath ?? process.cwd();
  const thinkingLevel = configuration.get<string>("thinkingLevel", "default");

  const executablePath = configuration.get<string>("executablePath", "omp").trim() || "omp";
  const executableArgs = readExecutableArgs(configuration);
  return {
    executablePath,
    executableArgs,
    cwd,
    provider: optionalSetting(configuration, "provider"),
    model: optionalSetting(configuration, "model"),
    thinkingLevel: thinkingLevel === "default" ? undefined : thinkingLevel,
  };
}

export function readPiInvocationOptions(resource?: vscode.Uri): PiInvocationOptions {
  const settings = readPiInvocationSettings(resource);
  // The Runtime entry also loads interactive RPC and bridge code. Passive settings reads need none of it.
  const { resolvePiRuntime } = require("../../pi/runtime") as typeof import("../../pi/runtime");
  const resolved = resolvePiRuntime(settings.executablePath);
  const executableArgs = resolved.executableArgs ?? settings.executableArgs;
  return {
    ...settings,
    ...resolved,
    executableArgs,
  };
}

function readExecutableArgs(configuration: PiConfiguration): string[] {
  const value = configuration.get<unknown>("executableArgs", []);
  if (!Array.isArray(value)) return [];
  return value
    .filter((arg): arg is string => typeof arg === "string")
    .map((arg) => arg.trim())
    .filter(Boolean)
    .slice(0, 32);
}

function optionalSetting(configuration: PiConfiguration, key: string): string | undefined {
  const value = configuration.get<string>(key, "").trim();
  return value || undefined;
}
