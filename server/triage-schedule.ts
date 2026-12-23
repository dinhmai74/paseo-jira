import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { z } from "zod";
import type { TriageAttempt } from "../shared/triage";
import type { TriageStore } from "./triage-store";

const execFileAsync = promisify(execFile);
const scheduleSchema = z.object({ runs: z.array(z.object({ id: z.string(), status: z.string(), error: z.string().nullable().optional() })) });

export type ScheduleResult =
  | { kind: "succeeded" }
  | { kind: "failed"; message: string }
  | { kind: "pending"; message: string }
  | { kind: "manual"; message: string };

interface ScheduleOptions {
  store: TriageStore;
  paseoPath?: string;
  runTimeoutMs?: number;
  now?: () => number;
  exec?: typeof execFileAsync;
}

export class TriageSchedule {
  private readonly exec: typeof execFileAsync;
  private readonly paseoPath: string;
  private readonly runTimeoutMs: number;
  private readonly now: () => number;

  constructor(private readonly options: ScheduleOptions) {
    this.exec = options.exec ?? execFileAsync;
    this.paseoPath = options.paseoPath ?? process.env.PASEO_CLI ?? "paseo";
    this.runTimeoutMs = options.runTimeoutMs ?? 60 * 60_000;
    this.now = options.now ?? Date.now;
  }

  async run(scheduleId: string, attempt: TriageAttempt): Promise<ScheduleResult> {
    if (!scheduleId) return { kind: "manual", message: `No ${attempt.label} schedule is configured` };
    let current = attempt;
    let schedule = await this.inspect(scheduleId);
    if (schedule instanceof Error) return { kind: "manual", message: schedule.message };
    let inspected = false;
    if (!current.runId) {
      if (!current.before) {
        current = { ...current, before: schedule.runs.map((run) => run.id), triggerStatus: "waiting" };
        this.options.store.setAttempt(current);
      }
      if (!current.triggerStatus || current.triggerStatus === "waiting") {
        if (schedule.runs.some((run) => run.status === "running")) {
          this.options.store.setAttempt(null);
          return { kind: "pending", message: `${attempt.label} is already running; will list Jira again after it finishes` };
        }
        current = { ...current, triggerStatus: "triggering", triggerMessage: "" };
        this.options.store.setAttempt(current);
        const trigger = await this.trigger(scheduleId);
        current = { ...current, triggerStatus: trigger.status, triggerMessage: trigger.message };
        this.options.store.setAttempt(current);
        schedule = await this.inspect(scheduleId);
        if (schedule instanceof Error) return { kind: "manual", message: schedule.message };
        inspected = true;
      }
      if (current.triggerStatus === "rejected") {
        if (attempt.label !== "primary") this.options.store.markLaunched(current.keys, this.now() / 1000);
        this.options.store.setAttempt(null);
        return { kind: "manual", message: `${attempt.label} could not start: ${current.triggerMessage ?? "unknown error"}` };
      }
      if (current.triggerStatus === "already_running") {
        if (schedule.runs.some((run) => run.status === "running")) return this.pending(attempt.label, `${attempt.label} is already running; will list Jira again`, current);
        this.options.store.setAttempt(null);
        return { kind: "pending", message: `The earlier ${attempt.label} run finished; will list Jira again` };
      }
      const before = new Set(current.before ?? []);
      const newRuns = schedule.runs.filter((run) => !before.has(run.id));
      if (newRuns.length > 1) return { kind: "manual", message: `Multiple new ${attempt.label} runs are visible; manual check needed` };
      const runId = newRuns.length === 1 && (current.triggerStatus === "returned" || newRuns[0].status === "running") ? newRuns[0].id : null;
      if (runId) {
        current = { ...current, runId };
        this.options.store.setAttempt(current);
        const tracked = schedule.runs.find((run) => run.id === runId);
        if (tracked?.status === "succeeded") return { kind: "succeeded" };
        if (tracked?.status === "failed") return { kind: "failed", message: `${attempt.label} triage failed: ${tracked.error ?? "unknown error"}` };
        if (tracked?.status === "running") return this.pending(attempt.label, `${attempt.label} run ${runId} is running`, current);
      } else if (current.triggerStatus === "returned") {
        return { kind: "manual", message: `${attempt.label} returned successfully but no new run is visible; manual check needed` };
      } else if (newRuns.length === 1) {
        return { kind: "manual", message: `A new ${attempt.label} run finished after an unconfirmed trigger; manual check needed` };
      } else {
        return this.pending(attempt.label, `${attempt.label} trigger is unconfirmed: ${current.triggerMessage ?? "unknown error"}`, current);
      }
    }
    if (!inspected) {
      schedule = await this.inspect(scheduleId);
      if (schedule instanceof Error) return { kind: "manual", message: schedule.message };
    }
    const run = schedule.runs.find((candidate) => candidate.id === current.runId);
    if (!run) return { kind: "manual", message: `${attempt.label} run ${current.runId} has no readable status; manual check needed` };
    if (run.status === "succeeded") return { kind: "succeeded" };
    if (run.status === "failed") return { kind: "failed", message: `${attempt.label} triage failed: ${run.error ?? "unknown error"}` };
    if (run.status === "running") return this.pending(attempt.label, `${attempt.label} run ${run.id} is running`, current);
    return { kind: "manual", message: `${attempt.label} run ${run.id} has no readable status; manual check needed` };
  }

  private pending(label: string, message: string, attempt: TriageAttempt): ScheduleResult {
    return this.now() - attempt.startedAt >= this.runTimeoutMs
      ? { kind: "manual", message: `${message}; manual check needed` }
      : { kind: "pending", message };
  }

  private async inspect(scheduleId: string) {
    try {
      const { stdout } = await this.exec(this.paseoPath, ["schedule", "inspect", scheduleId, "--json"], { maxBuffer: 16 * 1024 * 1024 });
      return scheduleSchema.parse(JSON.parse(stdout));
    } catch (error) {
      return new Error(`Could not inspect schedule ${scheduleId}: ${errorMessage(error)}`);
    }
  }

  private async trigger(scheduleId: string): Promise<{ status: string; message: string }> {
    try {
      await this.exec(this.paseoPath, ["schedule", "run-once", scheduleId, "--json"], { maxBuffer: 16 * 1024 * 1024 });
      return { status: "returned", message: "" };
    } catch (error) {
      const message = errorMessage(error);
      if (/already running/i.test(message)) return { status: "already_running", message };
      if (/timed? ?out/i.test(message)) return { status: "timeout", message };
      if (/Schedule service stopped before dispatch|already completed|Schedule not found:/i.test(message)) return { status: "rejected", message };
      return { status: "error", message };
    }
  }
}

function errorMessage(error: unknown): string {
  if (error && typeof error === "object" && "stderr" in error && String(error.stderr).trim()) return String(error.stderr).trim();
  return error instanceof Error ? error.message : String(error);
}
