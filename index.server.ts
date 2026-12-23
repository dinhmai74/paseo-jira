import type { PluginServerContext } from "@getpaseo/plugin/server";
import { withEnvironmentDefaults } from "./server/env";
import { estimateIssue } from "./server/estimate";
import {
  fetchAttachmentImage,
  fetchCurrentUserName,
  fetchIssueByKey,
  fetchIssueDetail,
  fetchIssueStatus,
  listChildIssues,
  resolveStoryTasks,
  searchIssues,
  transitionIssue,
} from "./server/jira-client";
import {
  type EstimateEntry,
  getAttachmentImageRpc,
  getIssueDetailRpc,
  getIssueRpc,
  getIssueStatusRpc,
  listChildIssuesRpc,
  listEstimatesRpc,
  resolveStoryTasksRpc,
  searchIssuesRpc,
  startEstimateRpc,
  testConnectionRpc,
  transitionIssueRpc,
} from "./shared/jira";
import { createJobRunner, prepareDraft } from "./server/create-job";
import { listLinkTypes } from "./server/issue-links";
import { listCreateSprints } from "./server/jira-sprints";
import {
  getCreateJobRpc,
  listCreateSprintsRpc,
  listLinkTypesRpc,
  prepareCreateRpc,
  startCreateIssuesRpc,
  startLinkCreatedRpc,
} from "./shared/jira-create";
import { jiraSettings, type JiraSettings } from "./shared/settings";
import { homedir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
import { TriageRunner } from "./server/triage-runner";
import { TriageStore } from "./server/triage-store";
import { discoverTriageIssues } from "./server/triage-discovery";
import { recordTriageDecision } from "./server/triage-decisions";
import { createTriageAgentTools } from "./server/triage-agent-tools";
import { syncTriageSchedules } from "./server/triage-schedules";
import { runTriageNowRpc, syncTriageSchedulesRpc, triageStatusRpc } from "./shared/triage";
import { listTriageIssuesRpc, recordTriageDecisionRpc } from "./shared/triage-agent";

export default function contribute(server: PluginServerContext) {
  const settings = server.registerSettings(jiraSettings);
  const defaultDatabasePath = join(homedir(), ".paseo", "plugin-data", "paseo-jira-dev", "triage.sqlite");
  let store: TriageStore | null = null;
  let runner: TriageRunner | null = null;

  async function readSettings(): Promise<JiraSettings> {
    const state = await settings.read();
    if (state.status !== "ready") throw new Error(`Jira settings are invalid: ${state.error}`);
    return withEnvironmentDefaults(state.values);
  }

  async function getStore(): Promise<TriageStore> {
    if (!store) {
      const current = await readSettings();
      store = new TriageStore(current.triageDatabasePath.trim() || defaultDatabasePath);
    }
    return store;
  }

  async function getRunner(): Promise<TriageRunner> {
    if (!runner) runner = new TriageRunner({ store: await getStore(), readSettings });
    return runner;
  }

  void getRunner().then((current) => current.start());
  server.handle(triageStatusRpc, async () => (await getRunner()).status());
  server.handle(runTriageNowRpc, async () => (await getRunner()).runNow());
  server.handle(listTriageIssuesRpc, async (input) => {
    const current = await readSettings();
    return discoverTriageIssues({
      store: await getStore(),
      repo: current.triageRepo,
      extraRepos: current.triageExtraRepos.split(":").map((repo) => repo.trim()).filter(Boolean),
      allReasons: input.allReasons,
      all: input.all,
    });
  });
  server.handle(recordTriageDecisionRpc, async (input) => recordTriageDecision(await getStore(), input));
  server.handle(syncTriageSchedulesRpc, async () => {
    const current = await readSettings();
    if (!current.triageRepo.trim()) throw new Error("Set Triage repository before synchronizing schedules.");
    const projects = await execFileAsync(process.env.PASEO_CLI ?? "paseo", ["project", "ls", "--json"]);
    const projectList = JSON.parse(projects.stdout) as { projectId?: string; rootPath?: string }[];
    const projectId = projectList.find((project) => project.rootPath === current.triageRepo)?.projectId ?? "";
    await syncTriageSchedules({ settings: current, projectId });
    return { synced: true };
  });
  server.addHook("agent.open.before", async ({ request }) => {
    const current = await readSettings();
    const scheduleId = request.labels["paseo.schedule-id"];
    const enabled = request.labels["jira-triage-tools"] === "true" || scheduleId === current.triageScheduleId || scheduleId === current.triageFallbackScheduleId;
    if (!enabled) return;
    const tools = createTriageAgentTools(await getStore(), readSettings);
    return { ...request, tools: [...request.tools, ...tools] };
  });

  server.handle(searchIssuesRpc, async ({ scope, query }) => ({
    issues: await searchIssues({ settings: await readSettings(), scope, query }),
  }));
  server.handle(getIssueStatusRpc, async ({ key }) => fetchIssueStatus({ settings: await readSettings(), key }));
  server.handle(getIssueDetailRpc, async ({ key }) => fetchIssueDetail({ settings: await readSettings(), key }));
  server.handle(getIssueRpc, async ({ key }) => fetchIssueByKey({ settings: await readSettings(), key }));
  server.handle(listChildIssuesRpc, async ({ key, onlyMine }) => ({
    issues: await listChildIssues({ settings: await readSettings(), key, onlyMine }),
  }));
  server.handle(resolveStoryTasksRpc, async ({ key, onlyMine }) =>
    resolveStoryTasks({ settings: await readSettings(), key, onlyMine }),
  );
  server.handle(getAttachmentImageRpc, async ({ contentPath }) =>
    fetchAttachmentImage({ settings: await readSettings(), contentPath }),
  );
  server.handle(transitionIssueRpc, async ({ key, transitionId }) => {
    await transitionIssue({ settings: await readSettings(), key, transitionId });
    return {};
  });
  const estimatesByKey = new Map<string, EstimateEntry>();
  server.handle(startEstimateRpc, async ({ key, cwd }, { paseo }) => {
    const settings = await readSettings();
    estimatesByKey.set(key, { status: "running" });
    estimateIssue({ paseo, settings, key, cwd })
      .then((estimate) => estimatesByKey.set(key, { status: "done", estimate }))
      .catch((error: unknown) =>
        estimatesByKey.set(key, { status: "failed", error: error instanceof Error ? error.message : String(error) }),
      );
    return {};
  });
  server.handle(listEstimatesRpc, () => ({ estimatesByKey: Object.fromEntries(estimatesByKey) }));
  server.handle(testConnectionRpc, async () => ({
    displayName: await fetchCurrentUserName(await readSettings()),
  }));
  const createJob = createJobRunner({ readSettings });
  server.handle(listCreateSprintsRpc, async () => listCreateSprints(await readSettings()));
  server.handle(prepareCreateRpc, async ({ draft }) => {
    const prepared = prepareDraft({ settings: await readSettings(), draft });
    return {
      target: prepared.target,
      issues: prepared.items.map(({ line, summary, storyPoints, images }) => ({
        line,
        summary,
        storyPoints,
        imagePaths: images.map((image) => image.resolvedPath),
      })),
    };
  });
  server.handle(startCreateIssuesRpc, async (input) => {
    await createJob.start(input);
    return {};
  });
  server.handle(getCreateJobRpc, () => ({ job: createJob.getJob() }));
  server.handle(listLinkTypesRpc, async () => {
    const types = await listLinkTypes(await readSettings());
    return {
      linkTypes: types.map(({ id, name, outward }) => ({ id, name, outward })),
    };
  });
  server.handle(startLinkCreatedRpc, async (input) => {
    await createJob.startLink(input);
    return {};
  });
  return () => {
    runner?.stop();
    store?.close();
  };
}
