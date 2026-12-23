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
import { jiraSettings } from "./shared/settings";
import { homedir } from "node:os";
import { join } from "node:path";
import { JiraTriage } from "./server/triage";
import { runTriageNowRpc, triageStatusRpc } from "./shared/triage";

export default function contribute(server: PluginServerContext) {
  const settings = server.registerSettings(jiraSettings);
  const triageRoot = join(homedir(), "workspace/jira-triage");
  const triage = new JiraTriage({
    root: triageRoot,
    repo: join(homedir(), "workspace/project/hubble/platform_web_review"),
  });
  triage.start();
  server.handle(triageStatusRpc, () => triage.status());
  server.handle(runTriageNowRpc, () => triage.runNow());

  async function readSettings() {
    const state = await settings.read();
    if (state.status !== "ready") throw new Error(`Jira settings are invalid: ${state.error}`);
    return withEnvironmentDefaults(state.values);
  }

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
  return () => triage.stop();
}
