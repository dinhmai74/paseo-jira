/// <reference types="node" />
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import type { TriageRun, TriageStatus } from "../shared/triage";

const execFileAsync = promisify(execFile);
const POLL_INTERVAL_MS = 5 * 60_000;
const HISTORY_LIMIT = 20;
const ENV_PATH = `${homedir()}/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin`;
const storedAttemptSchema = z.object({
  label: z.enum(["primary", "fallback"]),
  keys: z.array(z.string()),
  started_at: z.number(),
  before: z.array(z.string()).nullable().optional(),
  run_id: z.string().nullable().optional(),
  trigger_status: z.string().nullable().optional(),
});
const runStateSchema = z.object({ attempt: storedAttemptSchema.nullable() });

interface TriageOptions {
  root: string;
  repo: string;
  exec?: typeof execFileAsync;
  intervalMs?: number;
  now?: () => number;
}

export class JiraTriage {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private tickPromise: Promise<void> | null = null;
  private manualRunPromise: Promise<void> | null = null;
  private stopped = false;
  private nextCheckAt: number | null = null;
  private lastCheckAt: string | null = null;
  private lastResult = "Not checked yet";
  private recentRuns: TriageRun[] = [];
  private readonly exec: typeof execFileAsync;
  private readonly intervalMs: number;
  private readonly now: () => number;

  constructor(private readonly options: TriageOptions) {
    this.exec = options.exec ?? execFileAsync;
    this.intervalMs = options.intervalMs ?? POLL_INTERVAL_MS;
    this.now = options.now ?? Date.now;
  }

  start(): void {
    if (this.timer || this.stopped) return;
    this.schedule(0);
  }

  async tick(): Promise<void> {
    if (this.tickPromise) return this.tickPromise;
    this.tickPromise = this.runTick().finally(() => {
      this.tickPromise = null;
    });
    return this.tickPromise;
  }

  async runNow(): Promise<TriageStatus> {
    if (!this.manualRunPromise) {
      this.manualRunPromise = this.runManualTick().finally(() => {
        this.manualRunPromise = null;
      });
    }
    await this.manualRunPromise;
    return this.status();
  }

  private async runManualTick(): Promise<void> {
    if (this.tickPromise) throw new Error("A triage poll is already running. Wait for it to finish.");
    if (await this.readAttempt()) throw new Error("A triage attempt is already active. Wait for it to finish.");
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.nextCheckAt = null;
    await this.tick();
  }

  async status(): Promise<TriageStatus> {
    return {
      running: this.tickPromise !== null || this.manualRunPromise !== null,
      intervalSeconds: Math.round(this.intervalMs / 1000),
      lastCheckAt: this.lastCheckAt,
      nextCheckAt: this.nextCheckAt === null ? null : new Date(this.nextCheckAt).toISOString(),
      lastResult: this.lastResult,
      attempt: await this.readAttempt(),
      recentRuns: this.recentRuns,
    };
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.nextCheckAt = null;
  }

  private schedule(delayMs: number): void {
    this.nextCheckAt = this.now() + delayMs;
    this.timer = setTimeout(() => void this.tick(), delayMs);
  }

  private async runTick(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.nextCheckAt = null;
    const id = `${this.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const startedAt = new Date(this.now()).toISOString();
    let outcome: TriageRun["outcome"] = "succeeded";
    try {
      const { stdout, stderr } = await this.exec(join(this.options.root, "poll.sh"), [], {
        cwd: this.options.root,
        env: {
          ...process.env,
          PATH: ENV_PATH,
          JIRA_TRIAGE_REPO: this.options.repo,
          JIRA_TRIAGE_QUIET: "1",
        },
        maxBuffer: 1024 * 1024,
      });
      this.lastResult = (stdout || stderr).trim().split(/\r?\n/).at(-1) || "Poll finished";
    } catch (error) {
      outcome = "failed";
      this.lastResult = this.errorMessage(error);
      console.error("Jira triage:", this.lastResult);
    } finally {
      this.lastCheckAt = new Date(this.now()).toISOString();
      this.recentRuns = [
        { id, startedAt, finishedAt: this.lastCheckAt, outcome, result: this.lastResult },
        ...this.recentRuns,
      ].slice(0, HISTORY_LIMIT);
      if (!this.stopped) this.schedule(this.intervalMs);
    }
  }

  private async readAttempt() {
    try {
      const state = runStateSchema.parse(JSON.parse(await readFile(join(this.options.root, "run-state.json"), "utf8")));
      if (!state.attempt) return null;
      const { started_at, run_id, trigger_status, ...attempt } = state.attempt;
      return { ...attempt, startedAt: started_at, runId: run_id, triggerStatus: trigger_status };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  private errorMessage(error: unknown): string {
    if (error && typeof error === "object") {
      const output = "stderr" in error ? String(error.stderr).trim() : "";
      if (output) return output.split(/\r?\n/).at(-1) || output;
    }
    return error instanceof Error ? error.message : String(error);
  }
}

