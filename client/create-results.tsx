import type { PluginTheme } from "@getpaseo/plugin";
import { openExternalUrl, useRpc } from "@getpaseo/plugin/client";
import { ExternalLink, Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useMemo, useRef } from "react";
import { Pressable, Text, View } from "react-native";
import { type CreateIssueResult, type CreateJob, getCreateJobRpc } from "../shared/jira-create";
import { getCreateSession, updateCreateSession } from "./create-session";
import { LinkCreatedIssues } from "./link-created-issues";

function isCreatePhaseRunning(job: CreateJob | null | undefined): boolean {
  return job?.phase === "authenticating" || job?.phase === "creating" || job?.phase === "adding-to-sprint";
}

export function isJobRunning(job: CreateJob | null | undefined): boolean {
  return isCreatePhaseRunning(job) || job?.link?.status === "running";
}

export function useCreateJob({ hostId }: { hostId: string }) {
  const getCreateJob = useRpc(getCreateJobRpc);
  const queryClient = useQueryClient();
  const wasCreateRunningRef = useRef(false);
  const prevHostIdRef = useRef(hostId);
  const query = useQuery({
    queryKey: ["create-job", hostId],
    queryFn: () => getCreateJob({}),
    refetchInterval: (currentQuery) => (isJobRunning(currentQuery.state.data?.job) ? 1000 : false),
  });
  const daemonJob = query.data?.job ?? null;
  const fallbackJob = getCreateSession(hostId).lastJob;

  useEffect(() => {
    if (prevHostIdRef.current !== hostId) {
      prevHostIdRef.current = hostId;
      wasCreateRunningRef.current = false;
    }
    const isCreateRunning = isCreatePhaseRunning(daemonJob);
    if (wasCreateRunningRef.current && daemonJob && (daemonJob.phase === "done" || daemonJob.phase === "failed")) {
      void queryClient.invalidateQueries({ queryKey: ["issues"] });
    }
    wasCreateRunningRef.current = isCreateRunning;
  }, [daemonJob, hostId, queryClient]);

  useEffect(() => {
    if (!daemonJob) return;
    const existing = getCreateSession(hostId);
    const merged = [...existing.createdSummaries];
    let changed = existing.lastJob !== daemonJob;
    for (const result of daemonJob.results) {
      if (result.outcome !== "created") continue;
      const summary = result.summary.trim();
      if (summary && !merged.includes(summary)) {
        merged.push(summary);
        changed = true;
      }
    }
    if (changed) {
      updateCreateSession(hostId, { lastJob: daemonJob, createdSummaries: merged });
    }
  }, [daemonJob, hostId]);

  const job = daemonJob ?? fallbackJob;
  const isLost = query.isSuccess && query.data.job === null && fallbackJob !== null;

  return {
    job,
    isLost,
    isLoading: query.isPending,
    error: query.error,
    refetch: query.refetch,
    isRunning: !isLost && isJobRunning(job),
  };
}

function getPhaseText(job: CreateJob): string {
  if (job.phase === "authenticating") return "Checking Jira authentication...";
  if (job.phase === "creating") {
    return `Creating issue ${Math.min(job.currentIndex, job.total)} of ${job.total}...`;
  }
  if (job.phase === "adding-to-sprint") {
    return `Adding created issues to ${job.sprint?.name ?? "sprint"}...`;
  }
  if (job.phase === "failed") {
    return job.results.length === 0 ? "Authentication failed. Nothing was created." : "Job failed.";
  }
  const createdCount = job.results.filter((result) => result.outcome === "created").length;
  const failedCount = job.results.filter((result) => result.outcome === "failed").length;
  const unknownCount = job.results.filter((result) => result.outcome === "unknown").length;
  return `${createdCount} created, ${failedCount} failed, ${unknownCount} unknown`;
}

function getResultRowKey(result: CreateIssueResult): string {
  if (result.outcome === "created") return `${result.line}-created-${result.key}`;
  return `${result.line}-${result.outcome}-${result.summary}`;
}

export function CreateResults({
  theme,
  hostId,
  job,
  isLost,
  error,
  fill = false,
  onLinkStarted,
  children,
}: {
  theme: PluginTheme;
  hostId: string;
  job: CreateJob | null;
  isLost: boolean;
  error: Error | null;
  fill?: boolean;
  onLinkStarted?(): void;
  children?: ReactNode;
}) {
  const queryClient = useQueryClient();
  const styles = useMemo(
    () => ({
      card: {
        ...(fill ? { flex: 1, minHeight: 0 } : {}),
        borderRadius: 10,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface1,
        padding: 14,
        gap: 12,
      },
      heading: { color: theme.colors.foreground, fontSize: 14, fontWeight: "600" as const },
      muted: { color: theme.colors.foregroundMuted, fontSize: 12 },
      body: { color: theme.colors.foreground, fontSize: 13 },
      danger: { color: theme.colors.statusDanger, fontSize: 12 },
      warning: { color: theme.colors.statusWarning, fontSize: 12 },
      success: { color: theme.colors.statusSuccess, fontSize: 12 },
      bannerWarning: {
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.statusWarning,
        backgroundColor: theme.colors.surface2,
        padding: 10,
        gap: 4,
      },
      bannerDanger: {
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.statusDanger,
        backgroundColor: theme.colors.surface2,
        padding: 10,
        gap: 4,
      },
      resultRow: {
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface0,
        padding: 10,
        gap: 4,
      },
      rowHeader: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        flexWrap: "wrap" as const,
        gap: 8,
      },
      linkText: { color: theme.colors.accent, fontSize: 13, fontWeight: "600" as const },
      button: {
        alignSelf: "flex-start" as const,
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 6,
        paddingVertical: 6,
        paddingHorizontal: 12,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface0,
      },
      buttonText: { color: theme.colors.foreground, fontSize: 12, fontWeight: "600" as const },
      sprintBox: {
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface0,
        padding: 10,
        gap: 4,
      },
    }),
    [theme, fill],
  );

  if (!job && !error) {
    return (
      <View style={styles.card}>
        <Text style={styles.heading}>Results</Text>
        <Text style={styles.muted}>Results will appear here after you create issues.</Text>
      </View>
    );
  }

  function renderResult(result: CreateIssueResult) {
    if (result.outcome === "created") {
      return (
        <View key={getResultRowKey(result)} style={styles.resultRow}>
          <View style={styles.rowHeader}>
            <ExternalLink href={result.url} accessibilityLabel={`Open ${result.key} in Jira`}>
              <Text style={styles.linkText}>{result.key}</Text>
            </ExternalLink>
            <Text style={styles.muted}>Line {result.line}</Text>
            {result.storyPoints !== null ? <Text style={styles.muted}>{result.storyPoints} SP</Text> : null}
          </View>
          <Text style={styles.body}>{result.summary}</Text>
          {result.notes.map((note, index) => (
            <Text
              key={`${result.key}-note-${index}`}
              style={note.startsWith("Image ") ? styles.warning : styles.muted}
            >
              {note}
            </Text>
          ))}
        </View>
      );
    }

    if (result.outcome === "failed") {
      return (
        <View key={getResultRowKey(result)} style={styles.resultRow}>
          <View style={styles.rowHeader}>
            <Text style={[styles.danger, { fontWeight: "600" }]}>Failed</Text>
            <Text style={styles.muted}>Line {result.line}</Text>
            {result.storyPoints !== null ? <Text style={styles.muted}>{result.storyPoints} SP</Text> : null}
          </View>
          <Text style={styles.body}>{result.summary}</Text>
          <Text style={styles.danger}>{result.error}</Text>
        </View>
      );
    }

    return (
      <View key={getResultRowKey(result)} style={styles.resultRow}>
        <View style={styles.rowHeader}>
          <Text style={[styles.warning, { fontWeight: "600" }]}>Unknown</Text>
          <Text style={styles.muted}>Line {result.line}</Text>
          {result.storyPoints !== null ? <Text style={styles.muted}>{result.storyPoints} SP</Text> : null}
        </View>
        <Text style={styles.body}>{result.summary}</Text>
        <Text style={styles.warning}>{result.error}</Text>
        <Text style={[styles.warning, { fontWeight: "600" }]}>May exist in Jira. Check before retrying.</Text>
      </View>
    );
  }

  function renderSprintAssignment(currentJob: CreateJob) {
    const assignment = currentJob.sprintAssignment;
    if (!assignment) return null;
    if (assignment.status === "skipped") {
      return (
        <View style={styles.sprintBox}>
          <Text style={styles.muted}>
            {assignment.reason === "none"
              ? "Backlog selected (not added to a sprint)."
              : "Skipped sprint assignment because no issues were created."}
          </Text>
        </View>
      );
    }
    const hasFailure = assignment.error !== null || assignment.failedKeys.length > 0;
    if (!hasFailure) {
      return (
        <View style={styles.sprintBox}>
          <Text style={styles.success}>
            Added {assignment.addedKeys.length} issue(s) to {currentJob.sprint?.name ?? "the sprint"}.
          </Text>
        </View>
      );
    }
    return (
      <View style={styles.bannerWarning}>
        <Text style={[styles.warning, { fontWeight: "600" }]}>Sprint assignment did not finish cleanly.</Text>
        {assignment.addedKeys.length > 0 ? (
          <Text style={styles.body}>Added to sprint: {assignment.addedKeys.join(", ")}.</Text>
        ) : null}
        {assignment.failedKeys.length > 0 ? (
          <Text style={styles.warning}>
            Created in Jira outside the sprint: {assignment.failedKeys.join(", ")}.
          </Text>
        ) : null}
        {assignment.error ? <Text style={styles.danger}>{assignment.error}</Text> : null}
        <Text style={[styles.warning, { fontWeight: "600" }]}>
          Do not resubmit the whole draft, or you will create duplicates.
        </Text>
      </View>
    );
  }

  const navigatorUrl = job?.navigatorUrl ?? null;
  const createdCount = job ? job.results.filter((result) => result.outcome === "created").length : 0;
  const jobContent = job ? (
    <>
      <View style={{ gap: 4 }}>
        <Text
          style={
            job.phase === "failed"
              ? [styles.danger, { fontSize: 13, fontWeight: "600" }]
              : styles.body
          }
        >
          {getPhaseText(job)}
        </Text>
        {job.phase === "failed" && job.error ? <Text style={styles.danger}>{job.error}</Text> : null}
      </View>
      {job.results.length > 0 ? (
        <View style={{ gap: 8 }}>{job.results.map(renderResult)}</View>
      ) : null}
      {renderSprintAssignment(job)}
      {navigatorUrl ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open all created issues in Jira"
          onPress={() => void openExternalUrl(navigatorUrl)}
          style={({ pressed }) => [styles.button, pressed && { backgroundColor: theme.colors.surface2 }]}
        >
          <Icon name="ExternalLink" size={14} color={theme.colors.foreground} />
          <Text style={styles.buttonText}>Open all in Jira</Text>
        </Pressable>
      ) : null}
      {job.phase === "done" && createdCount > 0 && !isLost ? (
        <LinkCreatedIssues
          theme={theme}
          hostId={hostId}
          submissionId={job.submissionId}
          createdCount={createdCount}
          link={job.link}
          isJobRunning={isJobRunning(job)}
          onStarted={() => {
            if (onLinkStarted) {
              onLinkStarted();
            } else {
              void queryClient.invalidateQueries({ queryKey: ["create-job", hostId] });
            }
          }}
        />
      ) : null}
      {children}
    </>
  ) : null;

  return (
    <View style={styles.card}>
      <Text style={styles.heading}>Results</Text>
      {error ? (
        <View style={styles.bannerDanger}>
          <Text style={styles.danger}>{error.message}</Text>
        </View>
      ) : null}
      {isLost ? (
        <View style={styles.bannerWarning}>
          <Text style={styles.warning}>
            The daemon no longer has this job (it may have restarted). Showing the last results seen; check Jira before resubmitting.
          </Text>
        </View>
      ) : null}
      {job ? (
        fill ? (
          <ScrollView style={{ flex: 1, minHeight: 0 }} nestedScrollEnabled contentContainerStyle={{ gap: 10 }}>
            {jobContent}
          </ScrollView>
        ) : (
          <View style={{ gap: 10 }}>{jobContent}</View>
        )
      ) : (
        children
      )}
    </View>
  );
}
