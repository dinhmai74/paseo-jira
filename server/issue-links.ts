import { JiraRequestError, formatJiraError, requestJira } from "./jira-client";
import type { JiraSettings } from "../shared/settings";

const LINK_TIMEOUT_MS = 30_000;

export interface JiraLinkType {
  id: string;
  name: string;
  outward: string;
  inward: string;
}

export function buildIssueLinkBody({
  linkTypeId,
  targetKey,
  createdKey,
}: {
  linkTypeId: string;
  targetKey: string;
  createdKey: string;
}): {
  type: { id: string };
  inwardIssue: { key: string };
  outwardIssue: { key: string };
} {
  return {
    type: { id: linkTypeId },
    inwardIssue: { key: targetKey },
    outwardIssue: { key: createdKey },
  };
}

interface IssueLinkTypesResponse {
  issueLinkTypes?: {
    id?: unknown;
    name?: unknown;
    outward?: unknown;
    inward?: unknown;
  }[];
}

export async function listLinkTypes(settings: JiraSettings): Promise<JiraLinkType[]> {
  const response = await requestJira<IssueLinkTypesResponse>({
    settings,
    path: "/rest/api/3/issueLinkType",
    timeoutMs: LINK_TIMEOUT_MS,
  });
  return (response?.issueLinkTypes ?? []).map((item) => ({
    id: String(item.id),
    name: String(item.name),
    outward: String(item.outward || item.name),
    inward: String(item.inward || item.name),
  }));
}

export async function linkCreatedIssues({
  settings,
  targetKey,
  linkTypeId,
  createdKeys,
  alreadyLinkedKeys,
  onProgress,
}: {
  settings: JiraSettings;
  targetKey: string;
  linkTypeId: string;
  createdKeys: string[];
  alreadyLinkedKeys: ReadonlySet<string>;
  onProgress(progress: {
    linkedKeys: string[];
    skippedKeys: string[];
    failures: { key: string; error: string }[];
  }): void;
}): Promise<{
  linkedKeys: string[];
  skippedKeys: string[];
  failures: { key: string; error: string }[];
}> {
  const linkedKeys: string[] = [];
  const skippedKeys: string[] = [];
  const failures: { key: string; error: string }[] = [];

  for (const createdKey of createdKeys) {
    if (alreadyLinkedKeys.has(createdKey)) {
      skippedKeys.push(createdKey);
      onProgress({
        linkedKeys: [...linkedKeys],
        skippedKeys: [...skippedKeys],
        failures: failures.map((failure) => ({ ...failure })),
      });
      continue;
    }

    try {
      await requestJira<undefined>({
        settings,
        path: "/rest/api/3/issueLink",
        body: buildIssueLinkBody({ linkTypeId, targetKey, createdKey }),
        timeoutMs: LINK_TIMEOUT_MS,
      });
      linkedKeys.push(createdKey);
    } catch (error) {
      const message =
        error instanceof JiraRequestError
          ? formatJiraError(error.body, error.message)
          : error instanceof Error
            ? error.message
            : String(error);
      failures.push({ key: createdKey, error: message });
    }

    onProgress({
      linkedKeys: [...linkedKeys],
      skippedKeys: [...skippedKeys],
      failures: failures.map((failure) => ({ ...failure })),
    });
  }

  return { linkedKeys, skippedKeys, failures };
}
