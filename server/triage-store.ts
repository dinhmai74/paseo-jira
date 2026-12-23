import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { TriageAttempt, TriageRun } from "../shared/triage";

export interface TriageDecision {
  key: string;
  decision: string;
  status: string | null;
  branch: string | null;
  worktree: string | null;
  note: string | null;
  recordedAt: string;
}

interface LegacyDecision {
  decision: string;
  status?: string | null;
  branch?: string | null;
  worktree?: string | null;
  note?: string | null;
  recorded_at: string;
}

export class TriageStore {
  private readonly db: DatabaseSync;

  constructor(path: string, legacyRoot?: string) {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA journal_mode = WAL");
    this.db.exec("PRAGMA busy_timeout = 5000");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS decisions (
        key TEXT PRIMARY KEY,
        decision TEXT NOT NULL,
        status TEXT,
        branch TEXT,
        worktree TEXT,
        note TEXT,
        recorded_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS retry_markers (
        event TEXT PRIMARY KEY,
        launched_at REAL NOT NULL
      );
      CREATE TABLE IF NOT EXISTS attempt (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        label TEXT NOT NULL,
        keys TEXT NOT NULL,
        started_at REAL NOT NULL,
        before TEXT,
        run_id TEXT,
        trigger_status TEXT,
        trigger_message TEXT
      );
      CREATE TABLE IF NOT EXISTS runs (
        id TEXT PRIMARY KEY,
        started_at TEXT NOT NULL,
        finished_at TEXT NOT NULL,
        outcome TEXT NOT NULL,
        result TEXT NOT NULL,
        trigger TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS metadata (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);
    if (legacyRoot && this.getMetadata("legacy_migrated") === null) this.migrateLegacy(legacyRoot);
  }

  close(): void {
    this.db.close();
  }

  listDecisions(): TriageDecision[] {
    return this.db.prepare("SELECT * FROM decisions").all().map((row) => ({
      key: String(row.key),
      decision: String(row.decision),
      status: row.status === null ? null : String(row.status),
      branch: row.branch === null ? null : String(row.branch),
      worktree: row.worktree === null ? null : String(row.worktree),
      note: row.note === null ? null : String(row.note),
      recordedAt: String(row.recorded_at),
    }));
  }

  recordDecision(decision: TriageDecision): void {
    this.db.prepare(`
      INSERT INTO decisions (key, decision, status, branch, worktree, note, recorded_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET
        decision = excluded.decision,
        status = excluded.status,
        branch = excluded.branch,
        worktree = excluded.worktree,
        note = excluded.note,
        recorded_at = excluded.recorded_at
    `).run(decision.key, decision.decision, decision.status, decision.branch, decision.worktree, decision.note, decision.recordedAt);
  }

  listRetryMarkers(): Record<string, number> {
    return Object.fromEntries(this.db.prepare("SELECT event, launched_at FROM retry_markers").all().map((row) => [String(row.event), Number(row.launched_at)]));
  }

  markLaunched(events: string[], launchedAt: number): void {
    const statement = this.db.prepare("INSERT INTO retry_markers (event, launched_at) VALUES (?, ?) ON CONFLICT(event) DO UPDATE SET launched_at = excluded.launched_at");
    this.db.exec("BEGIN");
    try {
      for (const event of events) statement.run(event, launchedAt);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  getAttempt(): TriageAttempt | null {
    const row = this.db.prepare("SELECT * FROM attempt WHERE id = 1").get();
    if (!row) return null;
    return {
      label: row.label === "fallback" ? "fallback" : "primary",
      keys: JSON.parse(String(row.keys)) as string[],
      startedAt: Number(row.started_at),
      before: row.before === null ? null : JSON.parse(String(row.before)) as string[],
      runId: row.run_id === null ? null : String(row.run_id),
      triggerStatus: row.trigger_status === null ? null : String(row.trigger_status),
      triggerMessage: row.trigger_message === null ? undefined : String(row.trigger_message),
    };
  }

  setAttempt(attempt: TriageAttempt | null): void {
    if (!attempt) {
      this.db.prepare("DELETE FROM attempt WHERE id = 1").run();
      return;
    }
    this.db.prepare(`
      INSERT INTO attempt (id, label, keys, started_at, before, run_id, trigger_status, trigger_message)
      VALUES (1, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        label = excluded.label,
        keys = excluded.keys,
        started_at = excluded.started_at,
        before = excluded.before,
        run_id = excluded.run_id,
        trigger_status = excluded.trigger_status,
        trigger_message = excluded.trigger_message
    `).run(
      attempt.label,
      JSON.stringify(attempt.keys),
      attempt.startedAt,
      attempt.before == null ? null : JSON.stringify(attempt.before),
      attempt.runId ?? null,
      attempt.triggerStatus ?? null,
      attempt.triggerMessage ?? null,
    );
  }

  addRun(run: TriageRun & { trigger: "scheduled" | "manual" }): void {
    this.db.prepare("INSERT INTO runs (id, started_at, finished_at, outcome, result, trigger) VALUES (?, ?, ?, ?, ?, ?)")
      .run(run.id, run.startedAt, run.finishedAt, run.outcome, run.result, run.trigger);
    this.db.prepare("DELETE FROM runs WHERE id NOT IN (SELECT id FROM runs ORDER BY started_at DESC LIMIT 100)").run();
  }

  listRuns(limit = 20): TriageRun[] {
    return this.db.prepare("SELECT * FROM runs ORDER BY started_at DESC LIMIT ?").all(limit).map((row) => ({
      id: String(row.id),
      startedAt: String(row.started_at),
      finishedAt: String(row.finished_at),
      outcome: row.outcome === "failed" ? "failed" : "succeeded",
      result: String(row.result),
    }));
  }

  getMetadata(key: string): string | null {
    const row = this.db.prepare("SELECT value FROM metadata WHERE key = ?").get(key);
    return row ? String(row.value) : null;
  }

  setMetadata(key: string, value: string): void {
    this.db.prepare("INSERT INTO metadata (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
  }

  private migrateLegacy(root: string): void {
    this.db.exec("BEGIN");
    try {
      const state = readJson(root, "state.json") as { issues?: Record<string, LegacyDecision> };
      for (const [key, value] of Object.entries(state.issues ?? {})) {
        this.recordDecision({
          key,
          decision: value.decision,
          status: value.status ?? null,
          branch: value.branch ?? null,
          worktree: value.worktree ?? null,
          note: value.note ?? null,
          recordedAt: value.recorded_at,
        });
      }
      const poll = readJson(root, "poll-state.json") as { launched?: Record<string, number> };
      for (const [event, launchedAt] of Object.entries(poll.launched ?? {})) {
        this.db.prepare("INSERT OR REPLACE INTO retry_markers (event, launched_at) VALUES (?, ?)").run(event, launchedAt);
      }
      const run = readJson(root, "run-state.json") as { attempt?: {
        label: "primary" | "fallback";
        keys: string[];
        started_at: number;
        before?: string[] | null;
        run_id?: string | null;
        trigger_status?: string | null;
        trigger_message?: string;
      } | null };
      if (run.attempt) {
        this.setAttempt({
          label: run.attempt.label,
          keys: run.attempt.keys,
          startedAt: run.attempt.started_at * 1000,
          before: run.attempt.before ?? null,
          runId: run.attempt.run_id ?? null,
          triggerStatus: run.attempt.trigger_status ?? null,
          triggerMessage: run.attempt.trigger_message,
        });
      }
      this.setMetadata("legacy_migrated", new Date().toISOString());
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
}

function readJson(root: string, name: string): unknown {
  try {
    return JSON.parse(readFileSync(`${root}/${name}`, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }
}
