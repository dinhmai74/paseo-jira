import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { promisify } from "node:util";
import type { JiraSettings } from "../shared/settings";
import { renderTriagePrompt } from "./triage-prompt";

const execFileAsync = promisify(execFile);

interface SyncOptions {
  settings: JiraSettings;
  projectId: string;
  paseoPath?: string;
  exec?: typeof execFileAsync;
}

export async function syncTriageSchedules(options: SyncOptions): Promise<void> {
  const exec = options.exec ?? execFileAsync;
  const paseo = options.paseoPath ?? process.env.PASEO_CLI ?? "paseo";
  const prompt = renderTriagePrompt(options.settings, options.projectId, homedir());
  const schedules = [
    [options.settings.triageScheduleId, options.settings.triageProvider],
    [options.settings.triageFallbackScheduleId, options.settings.triageFallbackProvider],
  ] as const;
  for (const [id, provider] of schedules) {
    if (!id.trim()) continue;
    await exec(paseo, ["schedule", "update", id, "--prompt", prompt, "--provider", provider, "--cwd", options.settings.triageRepo, "--json"]);
    await exec(paseo, ["schedule", "pause", id, "--json"]);
  }
}
