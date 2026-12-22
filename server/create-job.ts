import { type ValidatedDraftImage, readDraftImage, uploadIssueImage } from "./draft-images";
import { type JiraLinkType, linkCreatedIssues, listLinkTypes } from "./issue-links";
import {
  JiraRequestError,
  formatJiraError,
  getSiteUrl,
  jiraAuthorization,
  requestJira,
  storyPointsField,
} from "./jira-client";
import { addIssuesToSprint } from "./jira-sprints";
import { type AdfNode, markdownToAdf } from "./markdown-to-adf";
import { parseIssueDraft } from "../shared/issue-draft";
import { ISSUE_KEY_PATTERN } from "../shared/jira";
import type { CreateIssueResult, CreateJob, CreateTarget, SelectedSprint } from "../shared/jira-create";
import type { JiraSettings } from "../shared/settings";

const JSON_TIMEOUT_MS = 30_000;

export interface PreparedCreateItem {
  line: number;
  summary: string;
  storyPoints: number | null;
  adf: AdfNode;
  images: ValidatedDraftImage[];
}

export interface PreparedDraft {
  target: CreateTarget;
  items: PreparedCreateItem[];
}

export function prepareDraft({
  settings,
  draft,
}: {
  settings: JiraSettings;
  draft: string;
}): PreparedDraft {
  jiraAuthorization(settings);
  const projectKey = settings.defaultProjectKey.trim();
  if (!projectKey) {
    throw new Error("Set the Default project key in Settings, Plugins, Jira.");
  }
  const issueType = settings.defaultIssueType.trim();
  if (!issueType) {
    throw new Error("Set the Default issue type in Settings, Plugins, Jira.");
  }
  const parsed = parseIssueDraft(draft);
  if (parsed.error) {
    throw new Error(parsed.error.message);
  }
  const items: PreparedCreateItem[] = parsed.issues.map((issue) => {
    const { adf, images: draftImages } = markdownToAdf(issue.descriptionLines);
    const images = draftImages.map((image) =>
      readDraftImage({ image, defaultProjectPath: settings.defaultProjectPath }),
    );
    return {
      line: issue.line,
      summary: issue.summary,
      storyPoints: issue.storyPoints,
      adf,
      images,
    };
  });
  return {
    target: {
      siteUrl: getSiteUrl(settings),
      projectKey,
      issueType,
    },
    items,
  };
}

export function buildNavigatorUrl(siteUrl: string, keys: string[]): string | null {
  if (keys.length === 0) return null;
  return `${siteUrl}/issues/?jql=${encodeURIComponent(`issueKey in (${keys.join(",")})`)}`;
}

function formatError(error: unknown): string {
  if (error instanceof JiraRequestError) {
    return formatJiraError(error.body, error.message);
  }
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

function cloneResult(result: CreateIssueResult): CreateIssueResult {
  if (result.outcome === "created") {
    return { ...result, notes: [...result.notes] };
  }
  return { ...result };
}

function cloneJob(job: CreateJob): CreateJob {
  return {
    ...job,
    target: { ...job.target },
    sprint: job.sprint ? { ...job.sprint } : null,
    results: job.results.map(cloneResult),
    sprintAssignment: job.sprintAssignment
      ? {
          ...job.sprintAssignment,
          addedKeys: [...job.sprintAssignment.addedKeys],
          failedKeys: [...job.sprintAssignment.failedKeys],
        }
      : null,
    link: job.link
      ? {
          ...job.link,
          linkedKeys: [...job.link.linkedKeys],
          skippedKeys: [...job.link.skippedKeys],
          failures: job.link.failures.map((failure) => ({ ...failure })),
        }
      : null,
  };
}

export function createJobRunner({
  readSettings,
}: {
  readSettings(): Promise<JiraSettings>;
}) {
  let job: CreateJob | null = null;
  let isRunning = false;
  let isLinking = false;
  let linkedKeysByScope = new Map<string, Set<string>>();

  async function runJob(
    currentJob: CreateJob,
    settings: JiraSettings,
    prepared: PreparedDraft,
  ): Promise<void> {
    try {
      let accountId: string;
      try {
        const user = await requestJira<{ accountId?: unknown }>({
          settings,
          path: "/rest/api/3/myself",
          timeoutMs: JSON_TIMEOUT_MS,
        });
        if (!user || typeof user.accountId !== "string" || !user.accountId.trim()) {
          currentJob.phase = "failed";
          currentJob.error = "Jira did not return an accountId for the current user.";
          return;
        }
        accountId = user.accountId.trim();
      } catch (error) {
        currentJob.phase = "failed";
        currentJob.error = formatError(error);
        return;
      }

      currentJob.phase = "creating";
      const createdKeys: string[] = [];
      const pointsField = storyPointsField(settings);

      for (let index = 0; index < prepared.items.length; index += 1) {
        const item = prepared.items[index];
        currentJob.currentIndex = index + 1;
        const fields: Record<string, unknown> = {
          project: { key: prepared.target.projectKey },
          issuetype: { name: prepared.target.issueType },
          summary: item.summary,
          description: item.adf,
          assignee: { accountId },
        };
        if (item.storyPoints !== null) {
          fields[pointsField] = item.storyPoints;
        }

        let key = "";
        let createError: { outcome: "failed" | "unknown"; message: string } | null = null;
        try {
          const response = await requestJira<{ key?: unknown }>({
            settings,
            path: "/rest/api/3/issue",
            body: { fields },
            timeoutMs: JSON_TIMEOUT_MS,
          });
          const rawKey = response && typeof response.key === "string" ? response.key.trim() : "";
          if (!rawKey) {
            createError = {
              outcome: "unknown",
              message: "Jira did not return an issue key.",
            };
          } else {
            key = rawKey;
          }
        } catch (error) {
          if (error instanceof JiraRequestError && error.status >= 400 && error.status < 500) {
            createError = {
              outcome: "failed",
              message: formatJiraError(error.body, error.message),
            };
          } else {
            createError = {
              outcome: "unknown",
              message: formatError(error),
            };
          }
        }

        if (createError) {
          currentJob.results.push({
            outcome: createError.outcome,
            line: item.line,
            summary: item.summary,
            storyPoints: item.storyPoints,
            error: createError.message,
          });
          continue;
        }

        const notes: string[] = [];
        for (const image of item.images) {
          try {
            const uploaded = await uploadIssueImage({ settings, issueKey: key, image });
            notes.push(`Attached ${uploaded.filename}`);
          } catch (error) {
            notes.push(
              `Image ${image.path}: ${error instanceof Error ? error.message : String(error)}`,
            );
          }
        }

        createdKeys.push(key);
        currentJob.results.push({
          outcome: "created",
          line: item.line,
          summary: item.summary,
          storyPoints: item.storyPoints,
          key,
          url: `${prepared.target.siteUrl}/browse/${encodeURIComponent(key)}`,
          notes,
        });
        currentJob.navigatorUrl = buildNavigatorUrl(prepared.target.siteUrl, createdKeys);
      }

      if (!currentJob.sprint) {
        currentJob.sprintAssignment = {
          status: "skipped",
          reason: "none",
          addedKeys: [],
          failedKeys: [],
          error: null,
        };
      } else if (createdKeys.length === 0) {
        currentJob.sprintAssignment = {
          status: "skipped",
          reason: "no-created-issues",
          addedKeys: [],
          failedKeys: [],
          error: null,
        };
      } else {
        currentJob.phase = "adding-to-sprint";
        const assignment = await addIssuesToSprint({
          settings,
          sprintId: currentJob.sprint.id,
          issueKeys: createdKeys,
        });
        currentJob.sprintAssignment = {
          status: "finished",
          addedKeys: assignment.addedKeys,
          failedKeys: assignment.failedKeys,
          error: assignment.error,
        };
      }

      currentJob.phase = "done";
    } catch (error) {
      currentJob.phase = "failed";
      currentJob.error = formatError(error);
    }
  }

  async function start({
    submissionId,
    draft,
    sprint,
    target,
  }: {
    submissionId: string;
    draft: string;
    sprint: SelectedSprint | null;
    target: CreateTarget;
  }): Promise<void> {
    if (job && job.submissionId === submissionId) return;
    if (isRunning || isLinking) {
      throw new Error(
        "A bulk create or link job is already running. Wait for it to finish before starting another.",
      );
    }
    isRunning = true;
    let settings: JiraSettings;
    let prepared: PreparedDraft;
    try {
      settings = await readSettings();
      prepared = prepareDraft({ settings, draft });
      if (
        prepared.target.siteUrl !== target.siteUrl ||
        prepared.target.projectKey !== target.projectKey ||
        prepared.target.issueType !== target.issueType
      ) {
        throw new Error(
          "Jira settings changed since the review. Review the draft again before creating.",
        );
      }
    } catch (error) {
      isRunning = false;
      throw error;
    }
    const nextJob: CreateJob = {
      submissionId,
      phase: "authenticating",
      target: { ...prepared.target },
      sprint: sprint ? { ...sprint } : null,
      total: prepared.items.length,
      currentIndex: 0,
      error: null,
      results: [],
      sprintAssignment: null,
      navigatorUrl: null,
      link: null,
    };
    job = nextJob;
    linkedKeysByScope = new Map<string, Set<string>>();
    void runJob(nextJob, settings, prepared).finally(() => {
      isRunning = false;
    });
  }

  async function startLink({
    submissionId,
    targetKey,
    linkTypeId,
  }: {
    submissionId: string;
    targetKey: string;
    linkTypeId: string;
  }): Promise<void> {
    const normalizedTarget = targetKey.trim().toUpperCase();
    if (!ISSUE_KEY_PATTERN.test(normalizedTarget)) {
      throw new Error(`Invalid issue key format: ${normalizedTarget || targetKey}`);
    }
    if (!job || job.submissionId !== submissionId) {
      throw new Error("No matching create job found to link.");
    }
    if (job.phase !== "done") {
      throw new Error("Wait for issue creation to finish before linking.");
    }
    const createdKeys: string[] = [];
    for (const result of job.results) {
      if (result.outcome === "created") {
        createdKeys.push(result.key);
      }
    }
    if (createdKeys.length === 0) {
      throw new Error("No created issues to link.");
    }
    if (isRunning || isLinking) {
      throw new Error(
        "A bulk create or link job is already running. Wait for it to finish before starting another.",
      );
    }
    isLinking = true;
    const currentJob = job;
    const currentLinkedKeysByScope = linkedKeysByScope;
    let settings: JiraSettings;
    let linkType: JiraLinkType;
    try {
      settings = await readSettings();
      if (getSiteUrl(settings) !== currentJob.target.siteUrl) {
        throw new Error(
          "Jira site URL changed since issues were created. Refusing to link against a different site.",
        );
      }
      const linkTypes = await listLinkTypes(settings);
      const matched = linkTypes.find((item) => item.id === linkTypeId);
      if (!matched) {
        throw new Error("Selected link relationship was not found in Jira.");
      }
      if (job !== currentJob) {
        throw new Error("No matching create job found to link.");
      }
      linkType = matched;
    } catch (error) {
      isLinking = false;
      throw error;
    }

    const label = `${normalizedTarget} ${linkType.outward} created issue (${linkType.name})`;
    const scopeKey = `${normalizedTarget}\n${linkType.id}`;
    let linkedSet = currentLinkedKeysByScope.get(scopeKey);
    if (!linkedSet) {
      linkedSet = new Set<string>();
      currentLinkedKeysByScope.set(scopeKey, linkedSet);
    }
    const activeLinkedSet = linkedSet;

    currentJob.link = {
      status: "running",
      targetKey: normalizedTarget,
      linkTypeId: linkType.id,
      label,
      total: createdKeys.length,
      linkedKeys: [],
      skippedKeys: [],
      failures: [],
    };

    void linkCreatedIssues({
      settings,
      targetKey: normalizedTarget,
      linkTypeId: linkType.id,
      createdKeys,
      alreadyLinkedKeys: new Set(activeLinkedSet),
      onProgress(progress) {
        for (const key of progress.linkedKeys) {
          activeLinkedSet.add(key);
        }
        currentJob.link = {
          status: "running",
          targetKey: normalizedTarget,
          linkTypeId: linkType.id,
          label,
          total: createdKeys.length,
          linkedKeys: progress.linkedKeys,
          skippedKeys: progress.skippedKeys,
          failures: progress.failures,
        };
      },
    })
      .then((result) => {
        for (const key of result.linkedKeys) {
          activeLinkedSet.add(key);
        }
        currentJob.link = {
          status: "done",
          targetKey: normalizedTarget,
          linkTypeId: linkType.id,
          label,
          total: createdKeys.length,
          linkedKeys: result.linkedKeys,
          skippedKeys: result.skippedKeys,
          failures: result.failures,
        };
      })
      .catch((error) => {
        const previous = currentJob.link;
        currentJob.link = {
          status: "done",
          targetKey: normalizedTarget,
          linkTypeId: linkType.id,
          label,
          total: createdKeys.length,
          linkedKeys: previous ? [...previous.linkedKeys] : [],
          skippedKeys: previous ? [...previous.skippedKeys] : [],
          failures: [
            ...(previous ? previous.failures : []),
            { key: normalizedTarget, error: formatError(error) },
          ],
        };
      })
      .finally(() => {
        isLinking = false;
      });
  }

  function getJob(): CreateJob | null {
    return job ? cloneJob(job) : null;
  }

  return { start, getJob, startLink };
}
