import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import type { JiraSettings } from "../shared/settings";
import type { TriageRun, TriageStatus } from "../shared/triage";
import { discoverTriageIssues } from "./triage-discovery";
import type { DiscoveryResult } from "./triage-discovery";
import { TriageSchedule, type ScheduleResult } from "./triage-schedule";
import type { TriageStore } from "./triage-store";

const POLL_INTERVAL_MS = 5 * 60_000;
const RETRY_SECONDS = 21_600;
const HISTORY_LIMIT = 20;

interface RunnerOptions {
  store: TriageStore;
  readSettings(): Promise<JiraSettings>;
  schedule?: TriageSchedule;
  discover?: (options: Parameters<typeof discoverTriageIssues>[0]) => Promise<DiscoveryResult>;
  intervalMs?: number;
  now?: () => number;
}

export class TriageRunner {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private tickPromise: Promise<void> | null = null;
  private manualRunPromise: Promise<void> | null = null;
  private stopped = false;
  private nextCheckAt: number | null = null;
  private lastResult: string | null = null;
  private readonly schedule: TriageSchedule;
  private readonly discover: (options: Parameters<typeof discoverTriageIssues>[0]) => Promise<DiscoveryResult>;
  private readonly intervalMs: number;
  private readonly now: () => number;

  constructor(private readonly options: RunnerOptions) {
    this.schedule = options.schedule ?? new TriageSchedule({ store: options.store });
    this.discover = options.discover ?? discoverTriageIssues;
    this.intervalMs = options.intervalMs ?? POLL_INTERVAL_MS;
    this.now = options.now ?? Date.now;
  }

  async start(): Promise<void> {
    if (this.timer || this.stopped) return;
    const settings = await this.options.readSettings();
    if (!settings.triageEnabled) return;
    this.scheduleNext(0);
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.nextCheckAt = null;
  }

  async tick(trigger: "scheduled" | "manual" = "scheduled"): Promise<void> {
    if (this.tickPromise) return this.tickPromise;
    this.tickPromise = this.runTick(trigger).finally(() => {
      this.tickPromise = null;
    });
    return this.tickPromise;
  }

  async runNow(): Promise<TriageStatus> {
    if (!this.manualRunPromise) {
      this.manualRunPromise = this.runManual().finally(() => {
        this.manualRunPromise = null;
      });
    }
    await this.manualRunPromise;
    return this.status();
  }

  async status(): Promise<TriageStatus> {
    const runs = this.options.store.listRuns(HISTORY_LIMIT);
    return {
      running: this.tickPromise !== null || this.manualRunPromise !== null,
      intervalSeconds: Math.round(this.intervalMs / 1000),
      lastCheckAt: runs[0]?.finishedAt ?? null,
      nextCheckAt: this.nextCheckAt === null ? null : new Date(this.nextCheckAt).toISOString(),
      lastResult: runs[0]?.result ?? this.lastResult ?? "Not checked yet",
      attempt: this.options.store.getAttempt(),
      recentRuns: runs,
    };
  }

  private async runManual(): Promise<void> {
    if (this.tickPromise) throw new Error("A triage poll is already running. Wait for it to finish.");
    if (this.options.store.getAttempt()) throw new Error("A triage attempt is already active. Wait for it to finish.");
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.nextCheckAt = null;
    await this.tick("manual");
  }

  private scheduleNext(delay: number): void {
    this.nextCheckAt = this.now() + delay;
    this.timer = setTimeout(() => void this.tick(), delay);
  }

  private async runTick(trigger: "scheduled" | "manual"): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.nextCheckAt = null;
    const id = randomUUID();
    const startedAt = new Date(this.now()).toISOString();
    let outcome: TriageRun["outcome"] = "succeeded";
    try {
      const settings = await this.options.readSettings();
      if (!settings.triageEnabled && trigger === "scheduled") {
        this.lastResult = null;
        return;
      }
      this.lastResult = await this.runAttempt(settings);
    } catch (error) {
      outcome = "failed";
      this.lastResult = errorMessage(error);
    } finally {
      if (this.lastResult) {
        this.options.store.addRun({ id, startedAt, finishedAt: new Date(this.now()).toISOString(), outcome, result: this.lastResult, trigger });
      }
      if (!this.stopped) {
        const settings = await this.options.readSettings();
        if (settings.triageEnabled) this.scheduleNext(this.intervalMs);
      }
    }
  }

  private async runAttempt(settings: JiraSettings): Promise<string> {
    let attempt = this.options.store.getAttempt();
    if (!attempt) {
      if (!settings.triageRepo.trim()) throw new Error("Set Triage repository in Jira settings before running triage.");
      const discovered = await this.discover({
        store: this.options.store,
        repo: resolve(settings.triageRepo),
        extraRepos: settings.triageExtraRepos.split(":").map((repo: string) => repo.trim()).filter(Boolean).map((repo: string) => resolve(repo)),
      });
      if (discovered.truncated) throw new Error("Jira returned a full page; refusing to triage truncated results");
      const markers = this.options.store.listRetryMarkers();
      const due = discovered.issues.filter((issue) => this.now() / 1000 - (markers[issue.event] ?? 0) > RETRY_SECONDS);
      if (!due.length) return "checked: nothing to triage";
      attempt = {
        label: "primary",
        keys: due.map((issue) => issue.event),
        startedAt: this.now(),
        before: null,
        runId: null,
        triggerStatus: null,
        triggerMessage: "",
      };
      this.options.store.setAttempt(attempt);
    }
    const result = await this.runSchedule(settings, attempt.label);
    if (result.kind === "pending") return result.message;
    if (result.kind === "manual") throw new Error(result.message);
    if (result.kind === "failed" && attempt.label === "primary" && settings.triageFallbackScheduleId.trim()) {
      attempt = { ...attempt, label: "fallback", before: null, runId: null, triggerStatus: null, triggerMessage: "", startedAt: this.now() };
      this.options.store.setAttempt(attempt);
      const fallback = await this.runSchedule(settings, attempt.label);
      return this.finishAttempt(attempt, fallback);
    }
    return this.finishAttempt(attempt, result);
  }

  private async runSchedule(settings: JiraSettings, label: "primary" | "fallback"): Promise<ScheduleResult> {
    const id = label === "primary" ? settings.triageScheduleId : settings.triageFallbackScheduleId;
    const attempt = this.options.store.getAttempt();
    if (!attempt) throw new Error("Triage attempt disappeared while running");
    return this.schedule.run(id.trim(), attempt);
  }

  private finishAttempt(attempt: { keys: string[]; label: string }, result: ScheduleResult): string {
    if (result.kind === "pending") return result.message;
    if (result.kind === "manual") throw new Error(result.message);
    this.options.store.markLaunched(attempt.keys, this.now() / 1000);
    this.options.store.setAttempt(null);
    if (result.kind === "failed") throw new Error(result.message);
    return `${attempt.label} triage finished`;
  }
}

function errorMessage(error: unknown): string {
  if (error && typeof error === "object" && "stderr" in error && String(error.stderr).trim()) return String(error.stderr).trim();
  return error instanceof Error ? error.message : String(error);
}
