import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { TriageStore } from "./triage-store";

const execFileAsync = promisify(execFile);

export interface DecisionInput {
  key: string;
  decision: "FIX" | "SKIP" | "NEEDS-INFO" | "DONE";
  branch: string;
  worktree: string;
  note: string;
}

export async function recordTriageDecision(store: TriageStore, input: DecisionInput, exec: typeof execFileAsync = execFileAsync) {
  const key = input.key.toUpperCase();
  let status: string | null = null;
  try {
    const { stdout } = await exec("twg", ["jira", "workitem", "query", "--jql", `key = ${key}`, "--fields", "status", "--limit", "1", "--output", "json"]);
    const parsed = JSON.parse(stdout) as { data?: { issues?: { status?: { name?: string } }[] } };
    status = parsed.data?.issues?.[0]?.status?.name ?? null;
  } catch {}
  store.recordDecision({
    key,
    decision: input.decision,
    status,
    branch: input.branch || null,
    worktree: input.worktree || null,
    note: input.note || null,
    recordedAt: new Date().toISOString(),
  });
  return { recorded: true, status };
}
