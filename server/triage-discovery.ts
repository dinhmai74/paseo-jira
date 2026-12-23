import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { z } from "zod";
import type { TriageStore } from "./triage-store";

const execFileAsync = promisify(execFile);
const DAY_MS = 86_400_000;
const LIMIT = 100;

const issueSchema = z.object({
  key: z.string(),
  summary: z.string(),
  status: z.object({ name: z.string(), statusCategory: z.object({ key: z.string(), name: z.string() }) }),
  priority: z.object({ name: z.string() }).nullable().optional(),
  issuetype: z.object({ name: z.string() }),
  created: z.string(),
  updated: z.string(),
  project: z.object({ key: z.string() }),
  labels: z.array(z.string()).default([]),
  components: z.array(z.object({ name: z.string() })).default([]),
  assignee: z.object({ accountId: z.string() }),
  comment: z.object({ comments: z.array(z.unknown()).default([]) }).optional(),
  url: z.string().optional(),
}).passthrough();
const querySchema = z.object({ data: z.object({ issues: z.array(issueSchema) }) });
const keyQuerySchema = z.object({ data: z.object({ issues: z.array(z.object({ key: z.string() })) }) });

export interface DiscoveryIssue {
  key: string;
  summary: string;
  reasons: string[];
  event: string;
  type: string;
  status: string;
  statusCategory: string;
  priority: string | null;
  project: string;
  created: string;
  updated: string;
  ageDays: number;
  staleHint: boolean;
  labels: string[];
  components: string[];
  existingBranches: string[];
  existingWorktrees: { path: string; branch: string }[];
  newComments: { author: string; created: string; mentionsMe: boolean }[];
  alreadyTriaged: unknown;
  url?: string;
}

export interface DiscoveryResult {
  repo: string;
  windowDays: number;
  generatedAt: string;
  truncated: boolean;
  issues: DiscoveryIssue[];
  count: number;
}

interface DiscoveryOptions {
  store: TriageStore;
  repo: string;
  extraRepos: string[];
  days?: number;
  staleDays?: number;
  settleMinutes?: number;
  allReasons?: boolean;
  all?: boolean;
  now?: () => number;
  exec?: typeof execFileAsync;
}

export async function discoverTriageIssues(options: DiscoveryOptions): Promise<DiscoveryResult> {
  const exec = options.exec ?? execFileAsync;
  const now = options.now?.() ?? Date.now();
  const days = options.days ?? 3;
  const staleDays = options.staleDays ?? 45;
  const settleMinutes = options.settleMinutes ?? 5;
  const base = "assignee = currentUser() AND statusCategory != Done";
  const fields = "key,summary,status,priority,issuetype,created,updated,project,labels,components,assignee,comment";
  const query = async (jql: string, selectedFields: string) => {
    const { stdout } = await exec("twg", ["jira", "workitem", "query", "--jql", jql, "--fields", selectedFields, "--limit", String(LIMIT), "--output", "json"], { maxBuffer: 16 * 1024 * 1024 });
    return querySchema.parse(JSON.parse(stdout));
  };
  const queryKeys = async (jql: string) => {
    const { stdout } = await exec("twg", ["jira", "workitem", "query", "--jql", jql, "--fields", "key", "--limit", String(LIMIT), "--output", "json"], { maxBuffer: 16 * 1024 * 1024 });
    return keyQuerySchema.parse(JSON.parse(stdout));
  };
  const [assigned, updated, statusChanged] = await Promise.all([
    queryKeys(`${base} AND (assignee CHANGED TO currentUser() AFTER -${days}d OR created >= -${days}d) ORDER BY updated DESC`),
    query(`${base} AND updated >= -${days}d ORDER BY updated DESC`, fields),
    queryKeys(`${base} AND status CHANGED AFTER -${days}d AND NOT status CHANGED BY currentUser() AFTER -${days}d`),
  ]);
  const decisions = new Map(options.store.listDecisions().map((decision) => [decision.key, decision]));
  const minutesSince = (key: string, fallback: number) => {
    const recordedAt = decisions.get(key)?.recordedAt;
    return recordedAt ? Math.max(1, Math.floor((now - Date.parse(recordedAt)) / 60_000)) : fallback;
  };
  const qaClauses = updated.data.issues.filter((issue) => issue.status.name === "QA Failed")
    .map((issue) => `(key = ${issue.key} AND status CHANGED TO "QA Failed" AFTER -${minutesSince(issue.key, days * 1440)}m)`);
  const reassignmentClauses = updated.data.issues.flatMap((issue) => {
    if (!decisions.has(issue.key)) return [];
    const minutes = minutesSince(issue.key, days * 1440);
    return [`(key = ${issue.key} AND assignee CHANGED TO currentUser() AFTER -${minutes}m AND NOT assignee CHANGED TO currentUser() BY currentUser() AFTER -${minutes}m)`];
  });
  const [qaFailed, reassigned] = await Promise.all([
    qaClauses.length ? queryKeys(`(${qaClauses.join(" OR ")}) AND NOT status CHANGED AFTER -${settleMinutes}m`) : Promise.resolve({ data: { issues: [] } }),
    reassignmentClauses.length ? queryKeys(`(${reassignmentClauses.join(" OR ")}) AND NOT assignee CHANGED AFTER -${settleMinutes}m`) : Promise.resolve({ data: { issues: [] } }),
  ]);
  const repositories = [options.repo, ...options.extraRepos].filter(Boolean);
  const [branches, worktrees] = await Promise.all([listBranches(exec, repositories), listWorktrees(exec, repositories)]);
  const assignedKeys = new Set(assigned.data.issues.map((issue) => issue.key));
  const statusChangedKeys = new Set(statusChanged.data.issues.map((issue) => issue.key));
  const qaKeys = new Set(qaFailed.data.issues.map((issue) => issue.key));
  const reassignedKeys = new Set(reassigned.data.issues.map((issue) => issue.key));
  const windowStart = now - days * DAY_MS;
  const issues = updated.data.issues.flatMap((issue): DiscoveryIssue[] => {
    const key = issue.key;
    const decision = decisions.get(key);
    const since = decision ? Date.parse(decision.recordedAt) : windowStart;
    const comments = (issue.comment?.comments ?? []).flatMap((raw) => {
      const comment = raw as { author?: { accountId?: string; accountType?: string; displayName?: string }; created?: string; body?: unknown };
      if (!comment.author?.accountId || comment.author.accountId === issue.assignee.accountId || comment.author.accountType !== "atlassian" || !comment.created || jiraEpoch(comment.created) <= since) return [];
      return [{ author: comment.author.displayName ?? "Unknown", created: comment.created.slice(0, 16), mentionsMe: containsMention(comment.body, issue.assignee.accountId) }];
    });
    const inTesting = issue.status.name === "In Testing";
    const reasons = [
      ...(!decision && !inTesting && assignedKeys.has(key) ? ["new_assignment"] : []),
      ...(qaKeys.has(key) ? ["qa_failed"] : []),
      ...(!inTesting && reassignedKeys.has(key) ? ["reassigned"] : []),
      ...(decision ? (decision.status !== null && decision.status !== issue.status.name ? ["status_changed"] : []) : (statusChangedKeys.has(key) ? ["status_changed"] : [])),
      ...(decision ? (comments.length ? ["new_comment"] : []) : (comments.some((comment) => comment.mentionsMe) ? ["new_comment"] : [])),
    ];
    if (!options.all && !(options.allReasons ? reasons.length : reasons.some((reason) => reason !== "status_changed" && reason !== "new_comment"))) return [];
    const ageDays = Math.floor((now - jiraEpoch(issue.created)) / DAY_MS);
    return [{
      key,
      summary: issue.summary,
      reasons,
      event: `${key}@${decision?.recordedAt ?? "new"}`,
      type: issue.issuetype.name,
      status: issue.status.name,
      statusCategory: issue.status.statusCategory.name,
      priority: issue.priority?.name ?? null,
      project: issue.project.key,
      created: issue.created.slice(0, 10),
      updated: issue.updated.slice(0, 10),
      ageDays,
      staleHint: ageDays > staleDays && issue.status.statusCategory.key === "new",
      labels: issue.labels,
      components: issue.components.map((component) => component.name),
      existingBranches: branches.filter((branch) => containsKey(branch, key)),
      existingWorktrees: worktrees.filter((worktree) => containsKey(`${worktree.path} ${worktree.branch}`, key)),
      newComments: comments,
      alreadyTriaged: decision ?? null,
      ...(issue.url ? { url: issue.url } : {}),
    }];
  });
  return {
    repo: options.repo,
    windowDays: days,
    generatedAt: new Date(now).toISOString(),
    truncated: [assigned, updated, statusChanged].some((result) => result.data.issues.length >= LIMIT),
    issues,
    count: issues.length,
  };
}

async function listBranches(exec: typeof execFileAsync, repositories: string[]): Promise<string[]> {
  const branches = new Set<string>();
  await Promise.all(repositories.map(async (repo) => {
    try {
      const { stdout } = await exec("git", ["-C", repo, "for-each-ref", "--format=%(refname:short)", "refs/heads"]);
      for (const branch of stdout.split(/\r?\n/).filter(Boolean)) branches.add(branch);
    } catch {}
  }));
  if (repositories[0]) {
    try {
      const { stdout } = await exec("git", ["-C", repositories[0], "ls-remote", "--heads", "origin"]);
      for (const line of stdout.split(/\r?\n/)) {
        const match = line.match(/refs\/heads\/(.+)$/);
        if (match) branches.add(`origin/${match[1]}`);
      }
    } catch {}
  }
  return [...branches].sort();
}

async function listWorktrees(exec: typeof execFileAsync, repositories: string[]): Promise<{ path: string; branch: string }[]> {
  const worktrees: { path: string; branch: string }[] = [];
  await Promise.all(repositories.map(async (repo) => {
    try {
      const { stdout } = await exec("git", ["-C", repo, "worktree", "list", "--porcelain"]);
      for (const block of stdout.split(/\n\s*\n/)) {
        const path = block.match(/^worktree (.+)$/m)?.[1];
        if (!path) continue;
        const branch = block.match(/^branch (.+)$/m)?.[1]?.replace(/^refs\/heads\//, "") ?? "";
        worktrees.push({ path, branch });
      }
    } catch {}
  }));
  return worktrees;
}

function jiraEpoch(value: string): number {
  const match = value.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.\d+)?([+-])(\d{2})(\d{2})$/);
  if (!match) return Date.parse(value);
  const offset = (Number(match[3]) * 60 + Number(match[4])) * 60_000;
  return Date.parse(`${match[1]}Z`) + (match[2] === "+" ? -offset : offset);
}

function containsKey(value: string, key: string): boolean {
  return new RegExp(`${escapeRegExp(key)}($|[^0-9])`).test(value);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function containsMention(body: unknown, accountId: string): boolean {
  if (!body || typeof body !== "object") return false;
  if (Array.isArray(body)) return body.some((item) => containsMention(item, accountId));
  const record = body as Record<string, unknown>;
  if (record.type === "mention" && (record.attrs as Record<string, unknown> | undefined)?.id === accountId) return true;
  return Object.values(record).some((value) => containsMention(value, accountId));
}
