import type { JiraIssue } from "./jira";

/** The list tabs of the Jira plugin, mirroring `jira.nvim`'s workflow tabs. */
export const WORKFLOW_TABS = [
  { id: "general", label: "General" },
  { id: "backlog", label: "Backlog" },
  { id: "in_development", label: "In development" },
  { id: "ready_for_review", label: "Ready for review" },
  { id: "other", label: "Other" },
] as const;

export type WorkflowTab = (typeof WORKFLOW_TABS)[number]["id"];

/** Issue type order inside a workflow tab: bugs first, then stories, then tasks. */
const ISSUE_TYPE_WEIGHT: Record<string, number> = { bug: 1, story: 2, task: 3 };
const UNKNOWN_TYPE_WEIGHT = 4;

/** A status name containing one of these belongs to the tab on the right. */
const BACKLOG_STATUS_HINTS = ["blocked", "on hold", "waiting"];
const IN_DEVELOPMENT_STATUS_HINTS = ["in review", "under review"];
const READY_FOR_REVIEW_STATUS_HINTS = ["ready for review", "code review", "peer review", "review"];
const IN_PROGRESS_STATUS_HINTS = ["development", "progress"];
const BACKLOG_CATEGORY_STATUS_HINTS = ["backlog", "support", "todo", "to do"];

function matchesAny(status: string, hints: string[]): boolean {
  return hints.some((hint) => status.includes(hint));
}

/**
 * Places an issue in one of the workflow tabs. The order of the checks matters and follows
 * `jira.nvim`: a blocked or waiting ticket is backlog even when its status category says otherwise.
 */
export function getIssueWorkflowTab(issue: JiraIssue): WorkflowTab {
  const status = issue.status.toLowerCase();
  if (issue.statusCategory === "done") return "other";
  if (matchesAny(status, BACKLOG_STATUS_HINTS)) return "backlog";
  if (matchesAny(status, IN_DEVELOPMENT_STATUS_HINTS)) return "in_development";
  if (matchesAny(status, READY_FOR_REVIEW_STATUS_HINTS)) return "ready_for_review";
  if (matchesAny(status, IN_PROGRESS_STATUS_HINTS) || issue.statusCategory === "indeterminate") return "in_development";
  if (issue.statusCategory === "new" || matchesAny(status, BACKLOG_CATEGORY_STATUS_HINTS)) return "backlog";
  return "other";
}

export function countIssuesByWorkflowTab(issues: JiraIssue[]): Record<WorkflowTab, number> {
  const counts: Record<WorkflowTab, number> = {
    general: issues.length,
    backlog: 0,
    in_development: 0,
    ready_for_review: 0,
    other: 0,
  };
  for (const issue of issues) counts[getIssueWorkflowTab(issue)] += 1;
  return counts;
}

/** Matches the trimmed query against the key, summary and context, ignoring case. */
export function filterIssuesByQuery(issues: JiraIssue[], query: string): JiraIssue[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return issues;
  return issues.filter(
    (issue) =>
      issue.key.toLowerCase().includes(needle) ||
      issue.summary.toLowerCase().includes(needle) ||
      issue.context.toLowerCase().includes(needle),
  );
}

export function filterIssuesByWorkflowTab(issues: JiraIssue[], tab: WorkflowTab): JiraIssue[] {
  if (tab === "general") return issues;
  return issues.filter((issue) => getIssueWorkflowTab(issue) === tab);
}

function issueTypeWeight(issue: JiraIssue): number {
  return ISSUE_TYPE_WEIGHT[issue.issueType.toLowerCase()] ?? UNKNOWN_TYPE_WEIGHT;
}

/** Bugs are ordered by their own status stages, everything else by category with backlog below progress. */
function statusWeight(issue: JiraIssue): number {
  const status = issue.status.toLowerCase();
  if (issue.issueType.toLowerCase() === "bug") {
    if (status.includes("backlog")) return 1;
    if (status.includes("development")) return 2;
    if (status.includes("ready for review") || status.includes("review")) return 3;
    return 4;
  }
  if (matchesAny(status, IN_PROGRESS_STATUS_HINTS) || issue.statusCategory === "indeterminate") return 1;
  if (issue.statusCategory === "new" || matchesAny(status, BACKLOG_CATEGORY_STATUS_HINTS)) return 2;
  if (issue.statusCategory === "done") return 3;
  return 4;
}

/** Bugs first, then stories and tasks, each ordered by how far along its status is. */
export function sortSprintIssues(issues: JiraIssue[]): JiraIssue[] {
  return [...issues].sort((a, b) => {
    const typeDifference = issueTypeWeight(a) - issueTypeWeight(b);
    if (typeDifference !== 0) return typeDifference;
    const statusDifference = statusWeight(a) - statusWeight(b);
    if (statusDifference !== 0) return statusDifference;
    return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
  });
}

/** Newest update first, which is the order the My tasks tab reads best in. */
export function sortIssuesByUpdated(issues: JiraIssue[]): JiraIssue[] {
  return [...issues].sort((a, b) => {
    if (a.updatedAt !== b.updatedAt) return a.updatedAt < b.updatedAt ? 1 : -1;
    return a.key < b.key ? 1 : a.key > b.key ? -1 : 0;
  });
}
