/// <reference types="node" />
import { ENV_NAMES, missingConnectionFields } from "./env";
import {
  ISSUE_KEY_PATTERN,
  type IssueScope,
  type JiraComment,
  type JiraIssue,
  type JiraIssueDetail,
  type JiraTransition,
  type StatusCategory,
} from "../shared/jira";
import type { JiraSettings } from "../shared/settings";

const ISSUE_FIELDS = ["summary", "issuetype", "status", "updated", "priority", "assignee", "parent", "project"];
const DEFAULT_STORY_POINTS_FIELD = "customfield_10206";
/** Read after the configured field, because other sites keep story points in a different custom field. */
const STORY_POINT_FALLBACK_FIELDS = ["customfield_10016", "customfield_10026", "storyPointEstimate"];
const SEARCH_PAGE_SIZE = 100;
const SEARCH_MAX_RESULTS = 50;
/** Which issues each scope lists when neither the settings nor the environment say otherwise. */
export const DEFAULT_SCOPE_JQL = {
  sprint: "assignee = currentUser() AND sprint in openSprints()",
  mine: "assignee = currentUser() AND statusCategory != Done",
  /** Newest first, so the cut keeps the most recently updated tickets. */
  all: "updated >= -20d",
} as const;
const ORDER_BY_WORD = /^ORDER\s+BY\s+/i;
const DEFAULT_ORDER_BY = "ORDER BY updated DESC";
const ERROR_BODY_PREVIEW_CHARS = 300;
/** Jira inlines a bounded slice of comments on the issue itself, so more may need their own call. */
const INLINE_COMMENT_LIMIT = 20;
const MAX_COMMENTS = 50;

interface JiraSearchResponse {
  issues: {
    key: string;
    fields: {
      summary: string;
      issuetype: { name: string };
      status: { name: string; statusCategory: { key: string } };
      updated: string;
      priority: { name: string } | null;
      assignee: { displayName: string; avatarUrls: Record<string, string> } | null;
      parent?: { fields: { summary: string } };
      project: { name: string };
      [field: string]: unknown;
    };
  }[];
  nextPageToken?: string;
  isLast?: boolean;
}

interface JiraIssueBriefResponse {
  fields: {
    summary: string;
    issuetype: { name: string };
    parent?: { fields: { summary: string } };
    description: string | null;
  };
}

interface JiraStorySourceResponse {
  fields: {
    issuetype: { name: string };
    parent?: { key: string };
  };
}

interface JiraIssueDetailResponse {
  fields: {
    /** Wiki markup, not ADF: v2 renders the document to text for us. */
    description: string | null;
    reporter: { displayName: string } | null;
    comment?: {
      comments: { id: string; author?: { displayName: string }; created?: string; body?: string }[];
      total?: number;
    };
    attachment?: { id: string; filename: string; mimeType: string; size: number; content?: string }[];
  };
}

export interface IssueBrief {
  key: string;
  summary: string;
  issueType: string;
  parentSummary: string | null;
  description: string;
}

interface JiraStatus {
  name: string;
  statusCategory: { key: string };
}

interface JiraIssueStatusResponse {
  fields: { status: JiraStatus };
  transitions: { id: string; name: string; to: JiraStatus }[];
}

interface IssueStatus {
  url: string;
  status: string;
  statusCategory: StatusCategory;
  transitions: JiraTransition[];
}

interface JiraRequest {
  settings: JiraSettings;
  path: string;
  body?: unknown;
  timeoutMs?: number;
}

export class JiraRequestError extends Error {
  readonly status: number;
  readonly path: string;
  readonly body: string;

  constructor(status: number, path: string, body: string) {
    super(`Jira ${status} on ${path}: ${body.slice(0, ERROR_BODY_PREVIEW_CHARS)}`);
    this.name = "JiraRequestError";
    this.status = status;
    this.path = path;
    this.body = body;
  }
}

export function formatJiraError(body: string, fallback: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return fallback;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return fallback;
  const record = parsed as Record<string, unknown>;
  const parts: string[] = [];
  if (Array.isArray(record.errorMessages)) {
    for (const message of record.errorMessages) {
      if (typeof message === "string") {
        const trimmed = message.trim();
        if (trimmed) parts.push(trimmed);
      }
    }
  }
  if (record.errors && typeof record.errors === "object" && !Array.isArray(record.errors)) {
    for (const [field, message] of Object.entries(record.errors)) {
      if (typeof message === "string") {
        const trimmed = message.trim();
        if (trimmed) parts.push(`${field}: ${trimmed}`);
      }
    }
  }
  return parts.length > 0 ? parts.join("; ") : fallback;
}

export function jiraAuthorization(settings: JiraSettings): string {
  const missing = missingConnectionFields(settings);
  if (missing.length > 0) {
    const names = missing.map((field) => ENV_NAMES[field]).join(", ");
    throw new Error(
      `Set the Jira site URL, email and API token in Settings → Plugins → Jira, or set ${names} in the environment or a .env file.`,
    );
  }
  return `Basic ${Buffer.from(`${settings.email}:${settings.apiToken}`).toString("base64")}`;
}

interface SearchIssuesParams {
  settings: JiraSettings;
  scope: IssueScope;
  query: string;
}

/** A stored URL may be the bare host, which `fetch` cannot use without a scheme. */
export function getSiteUrl(settings: JiraSettings): string {
  const trimmed = settings.siteUrl.trim().replace(/\/+$/, "");
  if (!trimmed || /^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

export async function requestJira<T>({ settings, path, body, timeoutMs }: JiraRequest): Promise<T> {
  const response = await fetch(`${getSiteUrl(settings)}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      Authorization: jiraAuthorization(settings),
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    ...(timeoutMs === undefined
      ? {}
      : { signal: AbortSignal.timeout(timeoutMs) as unknown as RequestInit["signal"] }),
  });
  if (!response.ok) {
    throw new JiraRequestError(response.status, path, await response.text());
  }
  const text = await response.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

function toStatusCategory(key: string): StatusCategory {
  if (key === "done" || key === "indeterminate") return key;
  return "new";
}

/**
 * Splits the trailing `ORDER BY` off a JQL filter so the filter can still be wrapped in parentheses.
 * The scan ignores quoted text, because `text ~ "order by"` is a value rather than a sort clause.
 */
export function splitTrailingOrderBy(jql: string): { filter: string; orderBy: string } {
  const trimmed = jql.trim();
  let orderByIndex = -1;
  let quote: string | null = null;
  for (let index = 0; index < trimmed.length; index += 1) {
    const char = trimmed[index];
    if (quote) {
      if (char === "\\") index += 1;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") quote = char;
    else if (index > 0 && /\s/.test(trimmed[index - 1]) && ORDER_BY_WORD.test(trimmed.slice(index))) orderByIndex = index;
  }
  if (orderByIndex < 0) return { filter: trimmed, orderBy: DEFAULT_ORDER_BY };
  return { filter: trimmed.slice(0, orderByIndex).trim(), orderBy: trimmed.slice(orderByIndex).trim() };
}

/** Reads story points from the configured field, then the usual fallbacks, keeping `0` as a real value. */
function extractStoryPoints(fields: Record<string, unknown>, configuredField: string): number | null {
  for (const field of new Set([configuredField, ...STORY_POINT_FALLBACK_FIELDS])) {
    const value = fields[field];
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  return null;
}

export function storyPointsField(settings: JiraSettings): string {
  return settings.storyPointsField.trim() || DEFAULT_STORY_POINTS_FIELD;
}

function searchFields(settings: JiraSettings): string[] {
  return [...new Set([...ISSUE_FIELDS, storyPointsField(settings), ...STORY_POINT_FALLBACK_FIELDS])];
}

export function buildSearchJql({ settings, scope, query }: SearchIssuesParams): string {
  const trimmedQuery = query.trim();
  if (ISSUE_KEY_PATTERN.test(trimmedQuery)) return `key = ${trimmedQuery.toUpperCase()}`;
  const scopeJql =
    scope === "sprint" ? settings.sprintJql : scope === "mine" ? settings.myIssuesJql : settings.searchScopeJql;
  const { filter, orderBy } = splitTrailingOrderBy(scopeJql.trim() || DEFAULT_SCOPE_JQL[scope]);
  const clauses = [`(${filter})`];
  if (trimmedQuery) clauses.push(`text ~ "${trimmedQuery.replace(/["\\]/g, "\\$&")}"`);
  return `${clauses.join(" AND ")} ${orderBy}`;
}

function toJiraIssue(settings: JiraSettings, { key, fields }: JiraSearchResponse["issues"][number]): JiraIssue {
  return {
    key,
    summary: fields.summary,
    issueType: fields.issuetype.name,
    status: fields.status.name,
    statusCategory: toStatusCategory(fields.status.statusCategory.key),
    priority: fields.priority?.name ?? null,
    assigneeName: fields.assignee?.displayName ?? null,
    assigneeAvatarUrl: fields.assignee?.avatarUrls["24x24"] ?? null,
    context: fields.parent?.fields.summary ?? fields.project.name,
    url: `${getSiteUrl(settings)}/browse/${key}`,
    updatedAt: fields.updated,
    storyPoints: extractStoryPoints(fields, storyPointsField(settings)),
  };
}

interface SearchPagesParams {
  settings: JiraSettings;
  jql: string;
  maxResults: number;
}

/**
 * Follows `nextPageToken` until Jira stops handing one out.
 *
 * Jira caps a single response without saying so, so callers that need every match have to page. A
 * repeated token ends the loop so a misbehaving server cannot spin forever.
 */
async function collectAllPages({ settings, jql, maxResults }: SearchPagesParams): Promise<JiraSearchResponse["issues"]> {
  const pages: JiraSearchResponse["issues"] = [];
  const seenTokens = new Set<string>();
  let nextPageToken: string | null = null;
  for (;;) {
    const response: JiraSearchResponse = await requestJira<JiraSearchResponse>({
      settings,
      path: "/rest/api/3/search/jql",
      body: {
        jql,
        fields: searchFields(settings),
        maxResults,
        ...(nextPageToken ? { nextPageToken } : {}),
      },
    });
    pages.push(...response.issues);
    const token: string | undefined = response.nextPageToken;
    if (!token || response.isLast === true || seenTokens.has(token)) return pages;
    seenTokens.add(token);
    nextPageToken = token;
  }
}

/** One page. A single page is enough for an exact key and for the open-ended search scope. */
async function collectSearchPages({ settings, scope, query }: SearchIssuesParams): Promise<JiraSearchResponse["issues"]> {
  const jql = buildSearchJql({ settings, scope, query });
  if (scope === "all" || ISSUE_KEY_PATTERN.test(query.trim())) {
    const response = await requestJira<JiraSearchResponse>({
      settings,
      path: "/rest/api/3/search/jql",
      body: { jql, fields: searchFields(settings), maxResults: SEARCH_MAX_RESULTS },
    });
    return response.issues;
  }
  return collectAllPages({ settings, jql, maxResults: SEARCH_PAGE_SIZE });
}

function toUniqueIssues(settings: JiraSettings, issues: JiraSearchResponse["issues"]): JiraIssue[] {
  const seenKeys = new Set<string>();
  return issues
    .filter(({ key }) => {
      if (seenKeys.has(key)) return false;
      seenKeys.add(key);
      return true;
    })
    .map((issue) => toJiraIssue(settings, issue));
}

export async function searchIssues(params: SearchIssuesParams): Promise<JiraIssue[]> {
  return toUniqueIssues(params.settings, await collectSearchPages(params));
}

export async function fetchCurrentUserName(settings: JiraSettings): Promise<string> {
  const user = await requestJira<{ displayName: string }>({ settings, path: "/rest/api/3/myself" });
  return user.displayName;
}

export async function fetchIssueStatus({ settings, key }: { settings: JiraSettings; key: string }): Promise<IssueStatus> {
  const response = await requestJira<JiraIssueStatusResponse>({
    settings,
    path: `/rest/api/3/issue/${encodeURIComponent(key)}?fields=status&expand=transitions`,
  });
  return {
    url: `${getSiteUrl(settings)}/browse/${key}`,
    status: response.fields.status.name,
    statusCategory: toStatusCategory(response.fields.status.statusCategory.key),
    transitions: response.transitions.map(({ id, name, to }) => ({
      id,
      name,
      toStatus: to.name,
      toStatusCategory: toStatusCategory(to.statusCategory.key),
    })),
  };
}

export async function transitionIssue({
  settings,
  key,
  transitionId,
}: {
  settings: JiraSettings;
  key: string;
  transitionId: string;
}): Promise<void> {
  await requestJira<undefined>({
    settings,
    path: `/rest/api/3/issue/${encodeURIComponent(key)}/transitions`,
    body: { transition: { id: transitionId } },
  });
}

/** API v2, because v3 returns the description as an Atlassian Document Format tree instead of text. */
export async function fetchIssueBrief({ settings, key }: { settings: JiraSettings; key: string }): Promise<IssueBrief> {
  const { fields } = await requestJira<JiraIssueBriefResponse>({
    settings,
    path: `/rest/api/2/issue/${encodeURIComponent(key)}?fields=summary,issuetype,parent,description`,
  });
  return {
    key,
    summary: fields.summary,
    issueType: fields.issuetype.name,
    parentSummary: fields.parent?.fields.summary ?? null,
    description: fields.description ?? "",
  };
}

/**
 * The content path of an attachment URL, or empty when it is not a Jira content endpoint.
 *
 * Dropping the host here means the image call can only ever reach the configured site, because it
 * re-validates the path before sending credentials.
 */
function attachmentContentPath(content: string | undefined): string {
  if (!content) return "";
  const match = content.match(/\/rest\/api\/(?:2|3)\/attachment\/content\/[A-Za-z0-9_-]+/);
  return match ? match[0] : "";
}

interface JiraCommentPage {
  comments: { id: string; author?: { displayName: string }; created?: string; body?: string }[];
  total?: number;
}

function toComment(comment: JiraCommentPage["comments"][number]): JiraComment {
  return {
    id: comment.id,
    authorName: comment.author?.displayName ?? "Unknown",
    createdAt: comment.created ?? "",
    body: comment.body ?? "",
  };
}

/**
 * The description, reporter, comments and attachments of one ticket.
 *
 * API v2 is used because it returns the description and comment bodies as Jira wiki markup rather
 * than an ADF tree, which keeps rendering in `shared/wiki-text.ts` instead of a full ADF walker.
 */
export async function fetchIssueDetail({
  settings,
  key,
}: {
  settings: JiraSettings;
  key: string;
}): Promise<JiraIssueDetail> {
  const { fields } = await requestJira<JiraIssueDetailResponse>({
    settings,
    path: `/rest/api/2/issue/${encodeURIComponent(key)}?fields=description,reporter,comment,attachment`,
  });
  const inlineComments = fields.comment?.comments ?? [];
  const totalComments = fields.comment?.total ?? inlineComments.length;
  // Fetch the rest only when Jira's inline slice was capped, so the common ticket costs one call.
  const olderComments =
    totalComments > inlineComments.length && inlineComments.length >= INLINE_COMMENT_LIMIT
      ? await requestJira<JiraCommentPage>({
          settings,
          path: `/rest/api/2/issue/${encodeURIComponent(key)}/comment?startAt=${inlineComments.length}&maxResults=${
            MAX_COMMENTS - inlineComments.length
          }`,
        }).catch(() => null)
      : null;
  const comments = [...inlineComments, ...(olderComments?.comments ?? [])]
    .slice(0, MAX_COMMENTS)
    .map(toComment);
  return {
    key,
    description: fields.description ?? "",
    reporterName: fields.reporter?.displayName ?? null,
    comments,
    attachments: (fields.attachment ?? []).map(({ id, filename, mimeType, size, content }) => ({
      id,
      filename,
      mimeType,
      sizeBytes: size,
      contentPath: attachmentContentPath(content),
    })),
  };
}

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
/** Only what an attachment row can point at: Jira's own content path, no scheme and no host. */
const ATTACHMENT_CONTENT_PATH = /^\/rest\/api\/(?:2|3)\/attachment\/content\/[A-Za-z0-9_-]+$/;

export interface AttachmentImage {
  /** Standard base64, ready for a data URL. */
  base64: string;
  mimeType: string;
}

/**
 * Reads one attachment's bytes from Jira.
 *
 * Jira serves attachment content only to an authenticated request, so the browser or app cannot load
 * `content` URLs directly and the daemon has to stream them. `contentPath` comes from a caller, so it
 * is matched against Jira's own content path first: that keeps the API token from being sent to any
 * other host.
 */
export async function fetchAttachmentImage({
  settings,
  contentPath,
}: {
  settings: JiraSettings;
  contentPath: string;
}): Promise<AttachmentImage> {
  const path = contentPath.trim();
  if (!ATTACHMENT_CONTENT_PATH.test(path)) throw new Error("That attachment path is not a Jira attachment content path.");
  const missing = missingConnectionFields(settings);
  if (missing.length > 0) throw new Error("Set the Jira site URL, email and API token before opening attachments.");
  const response = await fetch(`${getSiteUrl(settings)}${path}`, {
    headers: { Authorization: jiraAuthorization(settings) },
    redirect: "follow",
  });
  if (!response.ok) throw new Error(`Jira ${response.status} on ${path}`);
  const mimeType = (response.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (!mimeType.startsWith("image/")) throw new Error(`That attachment is ${mimeType || "not an image"}, not an image.`);
  const declaredLength = Number(response.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > MAX_IMAGE_BYTES) {
    throw new Error("That image is larger than 5 MB.");
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  // The declared length can lie or be absent, so the real size is checked as well.
  if (bytes.byteLength > MAX_IMAGE_BYTES) throw new Error("That image is larger than 5 MB.");
  return { base64: Buffer.from(bytes).toString("base64"), mimeType };
}

/** One issue by key, so a branch ticket can be opened without being in the active list. */
export async function fetchIssueByKey({ settings, key }: { settings: JiraSettings; key: string }): Promise<JiraIssue> {
  const issue = await requestJira<JiraSearchResponse["issues"][number]>({
    settings,
    path: `/rest/api/3/issue/${encodeURIComponent(key)}?fields=${searchFields(settings).join(",")}`,
  });
  return toJiraIssue(settings, issue);
}

/**
 * The children of one issue, paged to the end.
 *
 * An Epic on a real site can hold close to a hundred children, which is Jira's silent per-response
 * cap, so a single page would truncate the list without any error. `key` is validated against
 * `ISSUE_KEY_PATTERN` by the RPC contract before it reaches this JQL.
 */
export async function listChildIssues({
  settings,
  key,
  onlyMine,
}: {
  settings: JiraSettings;
  key: string;
  onlyMine: boolean;
}): Promise<JiraIssue[]> {
  const clauses = [`parent = "${key}"`];
  if (onlyMine) clauses.push("assignee = currentUser()");
  const issues = await collectAllPages({
    settings,
    jql: `${clauses.join(" AND ")} ORDER BY updated DESC`,
    maxResults: SEARCH_PAGE_SIZE,
  });
  return toUniqueIssues(settings, issues);
}

function requireIssueKey(key: string): string {
  const normalized = key.toUpperCase();
  if (!ISSUE_KEY_PATTERN.test(normalized)) throw new Error(`Jira returned an invalid issue key: ${key}`);
  return normalized;
}

function buildStoryDiscoveryJql(key: string, parentKey: string | null): string {
  const related = [`issue in linkedIssues("${key}")`];
  if (parentKey) related.push(`key = "${parentKey}"`);
  return `issuetype = "Story" AND (${related.join(" OR ")})`;
}

function buildStoryTasksJql(sourceKey: string, storyKeys: string[], onlyMine: boolean): string {
  const parents = storyKeys.map((key) => `parent = "${key}"`);
  const links = storyKeys.map((key) => `issue in linkedIssues("${key}")`);
  const excluded = [...storyKeys.filter((key) => key !== sourceKey), sourceKey].map((key) => `"${key}"`);
  const jql = `((${parents.join(" OR ")}) OR (${links.join(" OR ")})) AND key not in (${excluded.join(", ")})`;
  return onlyMine ? `${jql} AND assignee = currentUser()` : jql;
}

async function resolveStoryKeys({
  settings,
  key,
}: {
  settings: JiraSettings;
  key: string;
}): Promise<string[]> {
  const source = await requestJira<JiraStorySourceResponse>({
    settings,
    path: `/rest/api/3/issue/${encodeURIComponent(key)}?fields=issuetype,parent`,
  });
  if (source.fields.issuetype.name.toLowerCase() === "story") return [key];
  const parentKey = source.fields.parent?.key ? requireIssueKey(source.fields.parent.key) : null;
  const stories = await collectAllPages({
    settings,
    jql: buildStoryDiscoveryJql(key, parentKey),
    maxResults: SEARCH_PAGE_SIZE,
  });
  return [...new Set(stories.map((issue) => requireIssueKey(issue.key)))].sort();
}

export async function resolveStoryTasks({
  settings,
  key,
  onlyMine,
}: {
  settings: JiraSettings;
  key: string;
  onlyMine: boolean;
}): Promise<{ storyKeys: string[]; issues: JiraIssue[] }> {
  const sourceKey = requireIssueKey(key);
  const storyKeys = await resolveStoryKeys({ settings, key: sourceKey });
  if (storyKeys.length === 0) return { storyKeys, issues: [] };
  const excluded = new Set([sourceKey, ...storyKeys]);
  const issues = await collectAllPages({
    settings,
    jql: buildStoryTasksJql(sourceKey, storyKeys, onlyMine),
    maxResults: SEARCH_PAGE_SIZE,
  });
  return {
    storyKeys,
    issues: toUniqueIssues(
      settings,
      issues.filter((issue) => !excluded.has(requireIssueKey(issue.key))),
    ),
  };
}
