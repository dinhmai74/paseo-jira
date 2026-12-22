import type { PluginTheme } from "@getpaseo/plugin";
import { type PluginScreenProps, useRpc } from "@getpaseo/plugin/client";
import { Icon, Modal, ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { parseIssueDraft } from "../shared/issue-draft";
import {
  type CreateJob,
  type CreateTarget,
  listCreateSprintsRpc,
  type PreparedIssue,
  prepareCreateRpc,
  type SelectedSprint,
  startCreateIssuesRpc,
} from "../shared/jira-create";
import { CreateResults, isJobRunning, useCreateJob } from "./create-results";
import {
  clearCreateSession,
  type CreateSession,
  generateSubmissionId,
  getCreateSession,
  updateCreateSession,
} from "./create-session";

export interface PreparedReview {
  draft: string;
  target: CreateTarget;
  issues: PreparedIssue[];
  sprint: SelectedSprint | null;
  duplicateSummaries: string[];
  submissionId: string;
}

export interface SprintPickerProps {
  theme: PluginTheme;
  hostId: string;
  onPick(sprint: SelectedSprint | null): void;
  onCancel(): void;
  openSettings(): void;
}

export function SprintPicker({ theme, hostId, onPick, onCancel, openSettings }: SprintPickerProps) {
  const listCreateSprints = useRpc(listCreateSprintsRpc);
  const sprintsQuery = useQuery({
    queryKey: ["create-sprints", hostId],
    queryFn: () => listCreateSprints({}),
  });

  const styles = useMemo(
    () => ({
      card: {
        borderRadius: 10,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface1,
        padding: 16,
        gap: 12,
      },
      title: { color: theme.colors.foreground, fontSize: 15, fontWeight: "600" as const },
      muted: { color: theme.colors.foregroundMuted, fontSize: 12 },
      danger: { color: theme.colors.statusDanger, fontSize: 13 },
      warning: { color: theme.colors.statusWarning, fontSize: 12 },
      link: { color: theme.colors.accent, fontSize: 13, fontWeight: "500" as const },
      option: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        justifyContent: "space-between" as const,
        paddingVertical: 10,
        paddingHorizontal: 12,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface0,
      },
      optionText: { color: theme.colors.foreground, fontSize: 13, fontWeight: "500" as const },
      actions: { flexDirection: "row" as const, alignItems: "center" as const, flexWrap: "wrap" as const, gap: 8 },
      button: {
        paddingVertical: 7,
        paddingHorizontal: 12,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface0,
      },
      buttonText: { color: theme.colors.foreground, fontSize: 13, fontWeight: "600" as const },
    }),
    [theme],
  );

  if (sprintsQuery.isPending) {
    return (
      <View style={styles.card}>
        <Text style={styles.title}>Select target sprint</Text>
        <Text style={styles.muted}>Loading sprints...</Text>
        <View style={styles.actions}>
          <Pressable
            accessibilityRole="button"
            onPress={onCancel}
            style={({ pressed }) => [styles.button, pressed && { backgroundColor: theme.colors.surface2 }]}
          >
            <Text style={styles.buttonText}>Cancel</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  if (sprintsQuery.error) {
    return (
      <View style={styles.card}>
        <Text style={styles.title}>Select target sprint</Text>
        <Text style={styles.danger}>{sprintsQuery.error.message}</Text>
        <Pressable accessibilityRole="link" onPress={openSettings}>
          <Text style={styles.link}>Open Jira settings</Text>
        </Pressable>
        <View style={styles.actions}>
          <Pressable
            accessibilityRole="button"
            onPress={() => void sprintsQuery.refetch()}
            style={({ pressed }) => [styles.button, pressed && { backgroundColor: theme.colors.surface2 }]}
          >
            <Text style={styles.buttonText}>Retry</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={onCancel}
            style={({ pressed }) => [styles.button, pressed && { backgroundColor: theme.colors.surface2 }]}
          >
            <Text style={styles.buttonText}>Back</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  const data = sprintsQuery.data;

  return (
    <View style={styles.card}>
      <Text style={styles.title}>Select target sprint ({data.projectKey})</Text>
      {data.warnings.map((warning, index) => (
        <Text key={`sprint-warning-${index}`} style={styles.warning}>
          {warning}
        </Text>
      ))}
      <View style={{ gap: 8 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="None (Backlog)"
          onPress={() => onPick(null)}
          style={({ pressed }) => [styles.option, pressed && { backgroundColor: theme.colors.surface2 }]}
        >
          <Text style={styles.optionText}>None (Backlog)</Text>
          <Icon name="ChevronRight" size={14} color={theme.colors.foregroundMuted} />
        </Pressable>
        {data.sprints.map((sprint) => (
          <Pressable
            key={sprint.id}
            accessibilityRole="button"
            accessibilityLabel={sprint.label}
            onPress={() => onPick({ id: sprint.id, name: sprint.name, state: sprint.state })}
            style={({ pressed }) => [styles.option, pressed && { backgroundColor: theme.colors.surface2 }]}
          >
            <Text style={styles.optionText}>{sprint.label}</Text>
            <Icon name="ChevronRight" size={14} color={theme.colors.foregroundMuted} />
          </Pressable>
        ))}
        {data.sprints.length === 0 ? (
          <Text style={styles.muted}>
            No active or future sprints found. You can still create issues in the backlog.
          </Text>
        ) : null}
      </View>
      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          onPress={onCancel}
          style={({ pressed }) => [styles.button, pressed && { backgroundColor: theme.colors.surface2 }]}
        >
          <Text style={styles.buttonText}>Cancel</Text>
        </Pressable>
      </View>
    </View>
  );
}

export interface DraftEditorProps {
  theme: PluginTheme;
  sprint: SelectedSprint | null;
  draft: string;
  isRunning: boolean;
  isReviewOpen: boolean;
  fill?: boolean;
  createdSummaries: string[];
  onChangeDraft(draft: string): void;
  onChangeSprint(): void;
  onDiscard(): void;
  onOpenReview(review: PreparedReview): void;
}

export function DraftEditor({
  theme,
  sprint,
  draft,
  isRunning,
  isReviewOpen,
  fill = false,
  createdSummaries,
  onChangeDraft,
  onChangeSprint,
  onDiscard,
  onOpenReview,
}: DraftEditorProps) {
  const prepareCreate = useRpc(prepareCreateRpc);
  const [isPreparing, setIsPreparing] = useState(false);
  const [prepareError, setPrepareError] = useState<string | null>(null);
  const [showDiscardModal, setShowDiscardModal] = useState(false);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const parsed = useMemo(() => parseIssueDraft(draft), [draft]);
  const isEmpty = draft.trim() === "";
  const canReview = !isEmpty && !parsed.error && !isRunning && !isPreparing;

  useEffect(() => {
    if (isReviewOpen && showDiscardModal) {
      setShowDiscardModal(false);
    }
  }, [isReviewOpen, showDiscardModal]);

  const styles = useMemo(
    () => ({
      container: {
        ...(fill ? { flex: 1, minHeight: 0 } : {}),
        borderRadius: 10,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface1,
        padding: 14,
        gap: 12,
      },
      sprintBanner: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        justifyContent: "space-between" as const,
        flexWrap: "wrap" as const,
        gap: 8,
        paddingVertical: 8,
        paddingHorizontal: 10,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface0,
      },
      sprintLabel: { color: theme.colors.foreground, fontSize: 13, fontWeight: "600" as const },
      actions: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        flexWrap: "wrap" as const,
        gap: 8,
      },
      button: {
        paddingVertical: 6,
        paddingHorizontal: 12,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface0,
      },
      buttonText: { color: theme.colors.foreground, fontSize: 12, fontWeight: "600" as const },
      primaryButton: {
        paddingVertical: 8,
        paddingHorizontal: 14,
        borderRadius: 6,
        backgroundColor: theme.colors.accent,
      },
      primaryButtonText: { color: theme.colors.accentForeground, fontSize: 13, fontWeight: "600" as const },
      dangerButton: {
        paddingVertical: 8,
        paddingHorizontal: 14,
        borderRadius: 6,
        backgroundColor: theme.colors.statusDanger,
      },
      dangerButtonText: { color: theme.colors.surface0, fontSize: 13, fontWeight: "600" as const },
      input: {
        ...(fill ? { flex: 1 } : {}),
        minHeight: 280,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface0,
        color: theme.colors.foreground,
        fontSize: 13,
        padding: 12,
      },
      statusMuted: { color: theme.colors.foregroundMuted, fontSize: 12 },
      statusOk: { color: theme.colors.statusSuccess, fontSize: 12, fontWeight: "600" as const },
      statusError: { color: theme.colors.statusDanger, fontSize: 12 },
      footer: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        justifyContent: "space-between" as const,
        flexWrap: "wrap" as const,
        gap: 8,
      },
    }),
    [theme, fill],
  );

  async function handleReview() {
    setPrepareError(null);
    setIsPreparing(true);
    try {
      const prepared = await prepareCreate({ draft });
      if (!isMountedRef.current) return;
      const createdSet = new Set(createdSummaries.map((item) => item.trim()).filter(Boolean));
      const duplicateSummaries: string[] = [];
      for (const issue of prepared.issues) {
        const trimmed = issue.summary.trim();
        if (createdSet.has(trimmed) && !duplicateSummaries.includes(trimmed)) {
          duplicateSummaries.push(trimmed);
        }
      }
      onOpenReview({
        draft,
        target: prepared.target,
        issues: prepared.issues,
        sprint,
        duplicateSummaries,
        submissionId: generateSubmissionId(),
      });
    } catch (error) {
      if (!isMountedRef.current) return;
      setPrepareError(error instanceof Error ? error.message : String(error));
    } finally {
      if (isMountedRef.current) {
        setIsPreparing(false);
      }
    }
  }

  function handleDiscardPress() {
    if (isEmpty) {
      onDiscard();
      return;
    }
    if (!isReviewOpen) {
      setShowDiscardModal(true);
    }
  }

  return (
    <View style={styles.container}>
      <View style={styles.sprintBanner}>
        <Text style={styles.sprintLabel}>
          Target sprint: {sprint ? sprint.name : "None (Backlog)"}
        </Text>
        <View style={styles.actions}>
          <Pressable
            accessibilityRole="button"
            onPress={onChangeSprint}
            style={({ pressed }) => [styles.button, pressed && { backgroundColor: theme.colors.surface2 }]}
          >
            <Text style={styles.buttonText}>Change sprint</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={handleDiscardPress}
            style={({ pressed }) => [styles.button, pressed && { backgroundColor: theme.colors.surface2 }]}
          >
            <Text style={styles.buttonText}>Discard draft</Text>
          </Pressable>
        </View>
      </View>

      <TextInput
        style={styles.input}
        value={draft}
        onChangeText={(text) => {
          setPrepareError(null);
          onChangeDraft(text);
        }}
        multiline
        textAlignVertical="top"
        placeholder={"## First issue\nStory points: 3\nDescription..."}
        placeholderTextColor={theme.colors.foregroundMuted}
        autoCapitalize="none"
        autoCorrect={false}
      />

      <View style={styles.footer}>
        {isEmpty ? (
          <Text style={styles.statusMuted}>Add ## Summary headings to start.</Text>
        ) : parsed.error ? (
          <Text style={styles.statusError}>{parsed.error.message}</Text>
        ) : (
          <Text style={styles.statusOk}>
            {parsed.issues.length} {parsed.issues.length === 1 ? "issue" : "issues"}
          </Text>
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Review & create"
          disabled={!canReview}
          onPress={() => void handleReview()}
          style={({ pressed }) => [
            styles.primaryButton,
            (!canReview || pressed) && { opacity: canReview ? 0.85 : 0.5 },
          ]}
        >
          <Text style={styles.primaryButtonText}>{isPreparing ? "Checking..." : "Review & create"}</Text>
        </Pressable>
      </View>

      {prepareError ? <Text style={styles.statusError}>{prepareError}</Text> : null}

      <Modal
        title="Discard draft?"
        open={showDiscardModal && !isReviewOpen}
        onOpenChange={(open) => {
          if (!open) setShowDiscardModal(false);
        }}
      >
        <Modal.Content>
          <View style={{ gap: 14 }}>
            <Text style={{ color: theme.colors.foreground, fontSize: 13 }}>
              Your draft text and sprint choice will be cleared. Previously created results stay visible.
            </Text>
            <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
              <Pressable
                accessibilityRole="button"
                onPress={() => setShowDiscardModal(false)}
                style={({ pressed }) => [styles.button, pressed && { backgroundColor: theme.colors.surface2 }]}
              >
                <Text style={styles.buttonText}>Keep editing</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  setShowDiscardModal(false);
                  onDiscard();
                }}
                style={({ pressed }) => [styles.dangerButton, pressed && { opacity: 0.85 }]}
              >
                <Text style={styles.dangerButtonText}>Discard draft</Text>
              </Pressable>
            </View>
          </View>
        </Modal.Content>
      </Modal>
    </View>
  );
}

export interface CreateReviewProps {
  theme: PluginTheme;
  review: PreparedReview | null;
  isJobRunning: boolean;
  onClose(): void;
  onStarted(submissionId: string): void;
  onCheckJob(): Promise<CreateJob | null>;
}

export function CreateReview({
  theme,
  review,
  isJobRunning: jobRunning,
  onClose,
  onStarted,
  onCheckJob,
}: CreateReviewProps) {
  const startCreateIssues = useRpc(startCreateIssuesRpc);
  const [isStarting, setIsStarting] = useState(false);
  const [isCheckingStatus, setIsCheckingStatus] = useState(false);
  const [needsStatusCheck, setNeedsStatusCheck] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const isMountedRef = useRef(true);
  const activeReviewRef = useRef(review);
  activeReviewRef.current = review;

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    setStartError(null);
    setStatusNote(null);
    setNeedsStatusCheck(false);
    setIsStarting(false);
    setIsCheckingStatus(false);
  }, [review]);

  const styles = useMemo(
    () => ({
      section: {
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface1,
        padding: 12,
        gap: 6,
      },
      metaRow: { flexDirection: "row" as const, gap: 10 },
      metaLabel: { width: 100, color: theme.colors.foregroundMuted, fontSize: 12 },
      metaValue: { flex: 1, color: theme.colors.foreground, fontSize: 12, fontWeight: "500" as const },
      warningBox: {
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.statusWarning,
        backgroundColor: theme.colors.surface2,
        padding: 10,
        gap: 4,
      },
      warningText: { color: theme.colors.statusWarning, fontSize: 12 },
      issueCard: {
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface0,
        padding: 10,
        gap: 4,
      },
      issueHeader: { flexDirection: "row" as const, alignItems: "center" as const, gap: 8, flexWrap: "wrap" as const },
      issueSummary: { color: theme.colors.foreground, fontSize: 13, fontWeight: "600" as const },
      muted: { color: theme.colors.foregroundMuted, fontSize: 12 },
      danger: { color: theme.colors.statusDanger, fontSize: 12 },
      imagePath: { color: theme.colors.foreground, fontSize: 12 },
      footer: { flexDirection: "row" as const, justifyContent: "flex-end" as const, flexWrap: "wrap" as const, gap: 8 },
      button: {
        paddingVertical: 8,
        paddingHorizontal: 14,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface0,
      },
      buttonText: { color: theme.colors.foreground, fontSize: 13, fontWeight: "600" as const },
      primaryButton: {
        paddingVertical: 8,
        paddingHorizontal: 14,
        borderRadius: 6,
        backgroundColor: theme.colors.accent,
      },
      primaryButtonText: { color: theme.colors.accentForeground, fontSize: 13, fontWeight: "600" as const },
    }),
    [theme],
  );

  async function verifyJobStatus(activeReview: PreparedReview): Promise<boolean> {
    setIsCheckingStatus(true);
    try {
      const daemonJob = await onCheckJob();
      if (!isMountedRef.current || activeReviewRef.current !== activeReview) return false;
      if (daemonJob && (daemonJob.submissionId === activeReview.submissionId || isJobRunning(daemonJob))) {
        onStarted(daemonJob.submissionId);
        return true;
      }
      setNeedsStatusCheck(false);
      setStatusNote("Checked daemon: no active job matches this submission.");
      return false;
    } catch {
      if (!isMountedRef.current || activeReviewRef.current !== activeReview) return false;
      setNeedsStatusCheck(true);
      setStatusNote("Could not reach the daemon to check job status. Check status before retrying.");
      return false;
    } finally {
      if (isMountedRef.current && activeReviewRef.current === activeReview) {
        setIsCheckingStatus(false);
      }
    }
  }

  async function handleConfirm() {
    if (!review) return;
    const activeReview = review;
    setStartError(null);
    setStatusNote(null);
    setIsStarting(true);
    try {
      await startCreateIssues({
        submissionId: activeReview.submissionId,
        draft: activeReview.draft,
        sprint: activeReview.sprint,
        target: activeReview.target,
      });
      if (!isMountedRef.current || activeReviewRef.current !== activeReview) return;
      onStarted(activeReview.submissionId);
    } catch (error) {
      if (!isMountedRef.current || activeReviewRef.current !== activeReview) return;
      setStartError(error instanceof Error ? error.message : String(error));
      setNeedsStatusCheck(true);
      await verifyJobStatus(activeReview);
    } finally {
      if (isMountedRef.current && activeReviewRef.current === activeReview) {
        setIsStarting(false);
      }
    }
  }

  const issueCount = review?.issues.length ?? 0;
  const canConfirm = Boolean(review) && !isStarting && !isCheckingStatus && !needsStatusCheck && !jobRunning;

  return (
    <Modal
      title="Review Jira issues"
      open={Boolean(review)}
      onOpenChange={(open) => {
        if (!open && !isStarting) onClose();
      }}
    >
      <Modal.Content scrollable={true}>
        {review ? (
          <View style={{ gap: 12 }}>
            <View style={styles.section}>
              <View style={styles.metaRow}>
                <Text style={styles.metaLabel}>Site URL</Text>
                <Text style={styles.metaValue}>{review.target.siteUrl}</Text>
              </View>
              <View style={styles.metaRow}>
                <Text style={styles.metaLabel}>Project key</Text>
                <Text style={styles.metaValue}>{review.target.projectKey}</Text>
              </View>
              <View style={styles.metaRow}>
                <Text style={styles.metaLabel}>Issue type</Text>
                <Text style={styles.metaValue}>{review.target.issueType}</Text>
              </View>
              <View style={styles.metaRow}>
                <Text style={styles.metaLabel}>Assignee</Text>
                <Text style={styles.metaValue}>Current user</Text>
              </View>
              <View style={styles.metaRow}>
                <Text style={styles.metaLabel}>Target sprint</Text>
                <Text style={styles.metaValue}>
                  {review.sprint ? review.sprint.name : "None (Backlog)"}
                </Text>
              </View>
              <View style={styles.metaRow}>
                <Text style={styles.metaLabel}>Issues</Text>
                <Text style={styles.metaValue}>{issueCount}</Text>
              </View>
            </View>

            {review.duplicateSummaries.length > 0 ? (
              <View style={styles.warningBox}>
                <Text style={[styles.warningText, { fontWeight: "600" }]}>
                  Already created in this session:
                </Text>
                {review.duplicateSummaries.map((summary) => (
                  <Text key={summary} style={styles.warningText}>
                    - {summary}
                  </Text>
                ))}
              </View>
            ) : null}

            <View style={{ gap: 8 }}>
              {review.issues.map((issue) => (
                <View key={`${issue.line}-${issue.summary}`} style={styles.issueCard}>
                  <View style={styles.issueHeader}>
                    <Text style={styles.issueSummary}>{issue.summary}</Text>
                    <Text style={styles.muted}>Line {issue.line}</Text>
                    {issue.storyPoints !== null ? (
                      <Text style={styles.muted}>{issue.storyPoints} SP</Text>
                    ) : null}
                  </View>
                  {issue.imagePaths.length > 0 ? (
                    <View style={{ gap: 2 }}>
                      <Text style={styles.muted}>Local images to upload:</Text>
                      {issue.imagePaths.map((imagePath, index) => (
                        <Text key={`${issue.line}-img-${index}`} style={styles.imagePath}>
                          {imagePath}
                        </Text>
                      ))}
                    </View>
                  ) : null}
                </View>
              ))}
            </View>

            {startError ? <Text style={styles.danger}>{startError}</Text> : null}
            {statusNote ? <Text style={styles.warningText}>{statusNote}</Text> : null}

            <View style={styles.footer}>
              {needsStatusCheck ? (
                <Pressable
                  accessibilityRole="button"
                  disabled={isCheckingStatus}
                  onPress={() => void verifyJobStatus(review)}
                  style={({ pressed }) => [
                    styles.button,
                    (isCheckingStatus || pressed) && { opacity: isCheckingStatus ? 0.5 : 0.85 },
                  ]}
                >
                  <Text style={styles.buttonText}>
                    {isCheckingStatus ? "Checking..." : "Check job status"}
                  </Text>
                </Pressable>
              ) : null}
              <Pressable
                accessibilityRole="button"
                disabled={isStarting}
                onPress={onClose}
                style={({ pressed }) => [
                  styles.button,
                  (isStarting || pressed) && { opacity: isStarting ? 0.5 : 0.85 },
                ]}
              >
                <Text style={styles.buttonText}>Cancel</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={!canConfirm}
                onPress={() => void handleConfirm()}
                style={({ pressed }) => [
                  styles.primaryButton,
                  (!canConfirm || pressed) && { opacity: canConfirm ? 0.85 : 0.5 },
                ]}
              >
                <Text style={styles.primaryButtonText}>
                  {isStarting
                    ? "Starting..."
                    : `Create ${issueCount} ${issueCount === 1 ? "issue" : "issues"}`}
                </Text>
              </Pressable>
            </View>
          </View>
        ) : null}
      </Modal.Content>
    </Modal>
  );
}

export interface CreateIssuesScreenProps extends PluginScreenProps {
  openSettings(): void;
}

export function CreateIssuesScreen(props: CreateIssuesScreenProps) {
  return <CreateIssuesScreenBody key={props.host.id} {...props} />;
}

function CreateIssuesScreenBody({
  theme,
  layout,
  host,
  openScreen,
  openSettings,
}: CreateIssuesScreenProps) {
  const [session, setSession] = useState<CreateSession>(() => getCreateSession(host.id));
  const [review, setReview] = useState<PreparedReview | null>(null);

  const createJob = useCreateJob({ hostId: host.id });

  const createdSummaries = useMemo(() => {
    const merged = [...getCreateSession(host.id).createdSummaries];
    for (const result of createJob.job?.results ?? []) {
      if (result.outcome !== "created") continue;
      const summary = result.summary.trim();
      if (summary && !merged.includes(summary)) {
        merged.push(summary);
      }
    }
    return merged;
  }, [host.id, createJob.job]);

  function patchSession(patch: Partial<CreateSession>) {
    const next = updateCreateSession(host.id, patch);
    setSession(next);
  }

  function handleDiscard() {
    const next = clearCreateSession(host.id, { keepJob: true });
    setSession(next);
    setReview(null);
  }

  function handleStarted(submissionId: string) {
    patchSession({ submissionId });
    setReview(null);
    void createJob.refetch();
  }

  async function handleCheckJob(): Promise<CreateJob | null> {
    const result = await createJob.refetch();
    if (result.error) throw result.error;
    return result.data?.job ?? null;
  }

  const screenStyle = {
    flex: 1,
    padding: layout.compact ? 12 : 20,
    gap: 12,
    backgroundColor: theme.colors.surface0,
  };
  const headerStyle = {
    color: theme.colors.foreground,
    fontSize: 18,
    fontWeight: "600" as const,
  };

  if (session.sprint === undefined) {
    return (
      <View style={screenStyle}>
        <Text style={headerStyle}>Create Jira issues</Text>
        <ScrollView style={{ flex: 1, minHeight: 0 }} contentContainerStyle={{ gap: 16, paddingBottom: 16 }}>
          <SprintPicker
            theme={theme}
            hostId={host.id}
            onPick={(sprint) => patchSession({ sprint, submissionId: null })}
            onCancel={() => openScreen({ screenId: "issues" })}
            openSettings={openSettings}
          />
          {createJob.job || createJob.error ? (
            <CreateResults
              theme={theme}
              hostId={host.id}
              job={createJob.job}
              isLost={createJob.isLost}
              error={createJob.error}
            />
          ) : null}
        </ScrollView>
      </View>
    );
  }

  return (
    <View style={screenStyle}>
      <Text style={headerStyle}>Create Jira issues</Text>
      {layout.compact ? (
        <ScrollView style={{ flex: 1, minHeight: 0 }} contentContainerStyle={{ gap: 16, paddingBottom: 16 }}>
          <DraftEditor
            theme={theme}
            sprint={session.sprint}
            draft={session.draft}
            isRunning={createJob.isRunning}
            isReviewOpen={Boolean(review)}
            createdSummaries={createdSummaries}
            onChangeDraft={(draft) => patchSession({ draft, submissionId: null })}
            onChangeSprint={() => patchSession({ sprint: undefined, submissionId: null })}
            onDiscard={handleDiscard}
            onOpenReview={setReview}
          />
          <CreateResults
            theme={theme}
            hostId={host.id}
            job={createJob.job}
            isLost={createJob.isLost}
            error={createJob.error}
          />
        </ScrollView>
      ) : (
        <View style={{ flex: 1, minHeight: 0, flexDirection: "row", gap: 16 }}>
          <View style={{ flex: 1, minWidth: 0, minHeight: 0 }}>
            <DraftEditor
              theme={theme}
              sprint={session.sprint}
              draft={session.draft}
              isRunning={createJob.isRunning}
              isReviewOpen={Boolean(review)}
              fill
              createdSummaries={createdSummaries}
              onChangeDraft={(draft) => patchSession({ draft, submissionId: null })}
              onChangeSprint={() => patchSession({ sprint: undefined, submissionId: null })}
              onDiscard={handleDiscard}
              onOpenReview={setReview}
            />
          </View>
          <View style={{ flex: 1, minWidth: 0, minHeight: 0 }}>
            <CreateResults
              theme={theme}
              hostId={host.id}
              job={createJob.job}
              isLost={createJob.isLost}
              error={createJob.error}
              fill
            />
          </View>
        </View>
      )}
      <CreateReview
        theme={theme}
        review={review}
        isJobRunning={createJob.isRunning}
        onClose={() => setReview(null)}
        onStarted={handleStarted}
        onCheckJob={handleCheckJob}
      />
    </View>
  );
}
