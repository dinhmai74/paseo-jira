import type { CreateJob, SelectedSprint } from "../shared/jira-create";

export interface CreateSession {
  sprint: SelectedSprint | null | undefined;
  draft: string;
  submissionId: string | null;
  lastJob: CreateJob | null;
  createdSummaries: string[];
}

const sessions = new Map<string, CreateSession>();

function emptySession(): CreateSession {
  return {
    sprint: undefined,
    draft: "",
    submissionId: null,
    lastJob: null,
    createdSummaries: [],
  };
}

function cloneSession(session: CreateSession): CreateSession {
  return {
    ...session,
    createdSummaries: [...session.createdSummaries],
  };
}

export function getCreateSession(hostId: string): CreateSession {
  const existing = sessions.get(hostId);
  if (!existing) return emptySession();
  return cloneSession(existing);
}

export function updateCreateSession(hostId: string, patch: Partial<CreateSession>): CreateSession {
  const base = sessions.get(hostId) ?? emptySession();
  const next: CreateSession = {
    ...base,
    ...patch,
    createdSummaries: patch.createdSummaries ? [...patch.createdSummaries] : [...base.createdSummaries],
  };
  sessions.set(hostId, next);
  return cloneSession(next);
}

export function clearCreateSession(hostId: string, options?: { keepJob?: boolean }): CreateSession {
  const keepJob = options?.keepJob ?? true;
  const existing = sessions.get(hostId);
  const next: CreateSession = {
    sprint: undefined,
    draft: "",
    submissionId: null,
    lastJob: keepJob ? (existing?.lastJob ?? null) : null,
    createdSummaries: keepJob ? [...(existing?.createdSummaries ?? [])] : [],
  };
  sessions.set(hostId, next);
  return cloneSession(next);
}

export function generateSubmissionId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}
