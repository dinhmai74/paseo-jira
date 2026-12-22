import { JiraRequestError, formatJiraError, requestJira } from "./jira-client";
import type { CreateSprintOption } from "../shared/jira-create";
import type { JiraSettings } from "../shared/settings";

const AGILE_PAGE_SIZE = 50;
const AGILE_TIMEOUT_MS = 30_000;
const BOARD_CONCURRENCY = 5;
const SPRINT_ISSUE_BATCH_SIZE = 50;

interface AgilePage<T> {
  startAt?: number;
  isLast?: boolean;
  values?: T[];
}

interface JiraBoard {
  id: number;
  name: string;
}

interface JiraSprint {
  id: number;
  name: string;
  state: string;
}

async function collectAgilePages<T>(
  settings: JiraSettings,
  buildPath: (startAt: number, maxResults: number) => string,
): Promise<T[]> {
  const items: T[] = [];
  const seenStarts = new Set<number>();
  let startAt = 0;
  for (;;) {
    seenStarts.add(startAt);
    const path = buildPath(startAt, AGILE_PAGE_SIZE);
    const page = await requestJira<AgilePage<T>>({
      settings,
      path,
      timeoutMs: AGILE_TIMEOUT_MS,
    });
    const values = page.values ?? [];
    items.push(...values);
    if (page.isLast === true || values.length === 0) return items;
    const nextStart = (page.startAt ?? startAt) + values.length;
    if (!Number.isInteger(nextStart) || nextStart <= startAt || seenStarts.has(nextStart)) {
      throw new Error(`Jira pagination did not advance on ${path}.`);
    }
    startAt = nextStart;
  }
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let nextIndex = 0;
  async function runWorker() {
    for (;;) {
      const index = nextIndex;
      if (index >= items.length) return;
      nextIndex += 1;
      results[index] = await worker(items[index]);
    }
  }
  const workerCount = Math.min(limit, items.length);
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}

function sprintStateRank(state: string): number {
  if (state === "active") return 1;
  if (state === "future") return 2;
  return 99;
}

export async function listCreateSprints(
  settings: JiraSettings,
): Promise<{ projectKey: string; sprints: CreateSprintOption[]; warnings: string[] }> {
  const projectKey = settings.defaultProjectKey.trim();
  if (!projectKey) {
    throw new Error("Set the Default project key in Settings, Plugins, Jira.");
  }
  const boards = await collectAgilePages<JiraBoard>(
    settings,
    (startAt, maxResults) =>
      `/rest/agile/1.0/board?projectKeyOrId=${encodeURIComponent(projectKey)}&startAt=${startAt}&maxResults=${maxResults}`,
  );
  const boardResults = await mapWithConcurrency(boards, BOARD_CONCURRENCY, async (board) => {
    try {
      const sprints = await collectAgilePages<JiraSprint>(
        settings,
        (startAt, maxResults) =>
          `/rest/agile/1.0/board/${encodeURIComponent(String(board.id))}/sprint?state=active,future&startAt=${startAt}&maxResults=${maxResults}`,
      );
      return { board, sprints, warning: null as string | null };
    } catch (error) {
      if (error instanceof JiraRequestError && error.status === 400) {
        return { board, sprints: [] as JiraSprint[], warning: null as string | null };
      }
      return {
        board,
        sprints: [] as JiraSprint[],
        warning: `Could not read sprints from ${board.name || `board ${board.id}`}`,
      };
    }
  });
  const warnings: string[] = [];
  const seenIds = new Set<number>();
  const deduped: Omit<CreateSprintOption, "label">[] = [];
  for (const result of boardResults) {
    if (result.warning) warnings.push(result.warning);
    for (const sprint of result.sprints) {
      if (seenIds.has(sprint.id)) continue;
      seenIds.add(sprint.id);
      deduped.push({
        id: sprint.id,
        name: sprint.name,
        state: sprint.state,
        boardId: result.board.id,
        boardName: result.board.name,
      });
    }
  }
  const nameCounts = new Map<string, number>();
  for (const sprint of deduped) {
    nameCounts.set(sprint.name, (nameCounts.get(sprint.name) ?? 0) + 1);
  }
  const sprints: CreateSprintOption[] = [...deduped]
    .sort((a, b) => {
      const rankDiff = sprintStateRank(a.state) - sprintStateRank(b.state);
      if (rankDiff !== 0) return rankDiff;
      const nameDiff = a.name.localeCompare(b.name);
      if (nameDiff !== 0) return nameDiff;
      return String(a.id).localeCompare(String(b.id));
    })
    .map((sprint) => {
      const suffix = (nameCounts.get(sprint.name) ?? 0) > 1 ? ` - ${sprint.boardName}` : "";
      return { ...sprint, label: `[${sprint.state}] ${sprint.name}${suffix}` };
    });
  return { projectKey, sprints, warnings };
}

export async function addIssuesToSprint({
  settings,
  sprintId,
  issueKeys,
}: {
  settings: JiraSettings;
  sprintId: number;
  issueKeys: string[];
}): Promise<{ addedKeys: string[]; failedKeys: string[]; error: string | null }> {
  const addedKeys: string[] = [];
  const failedKeys: string[] = [];
  const errors: string[] = [];
  const path = `/rest/agile/1.0/sprint/${encodeURIComponent(String(sprintId))}/issue`;
  for (let index = 0; index < issueKeys.length; index += SPRINT_ISSUE_BATCH_SIZE) {
    const batch = issueKeys.slice(index, index + SPRINT_ISSUE_BATCH_SIZE);
    try {
      await requestJira<undefined>({
        settings,
        path,
        body: { issues: batch },
        timeoutMs: AGILE_TIMEOUT_MS,
      });
      addedKeys.push(...batch);
    } catch (error) {
      failedKeys.push(...batch);
      const message =
        error instanceof JiraRequestError
          ? formatJiraError(error.body, error.message)
          : error instanceof Error
            ? error.message
            : String(error);
      errors.push(message);
    }
  }
  return {
    addedKeys,
    failedKeys,
    error: errors.length > 0 ? errors.join("; ") : null,
  };
}
