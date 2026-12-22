import type { PluginTheme } from "@getpaseo/plugin";
import { Icon, Modal, SettingsCard, SettingsInput, SettingsSelect, SettingsSwitch, useToast } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { Pressable, ScrollView } from "react-native";
import { Text, View } from "react-native";
import type { EstimateEntry, EstimateGapRank, JiraIssue } from "../shared/jira";
import { renderAgentPrompt } from "../shared/naming";
import { formatRelativeTime } from "../shared/relative-time";
import { IssueTicketContent } from "./issue-ticket-content";
import { IssueTransitionList, type MovedStatus, useIssueStatusTransitions } from "./issue-transitions";
import { AssigneeAvatar, EstimateSummary, IssueTypeIcon, StatusBadge } from "./issue-visuals";
import type { TicketWorkspaceStarter, WorktreeDraft } from "./start-workspace";

type AgentModel = TicketWorkspaceStarter["agentModels"][number];

const GAP_RANK_ORDER: EstimateGapRank[] = ["Blocker", "High", "Medium", "Low"];

/** Keeps the chosen thinking level when the model offers it, else falls back to the model default. */
function pickThinking(model: AgentModel | undefined, preferred: string): string {
  const optionIds = model?.thinkingOptions?.map((option) => option.id) ?? [];
  return optionIds.includes(preferred) ? preferred : (model?.defaultThinkingOptionId ?? "");
}

interface IssueDetailModalProps {
  theme: PluginTheme;
  issue: JiraIssue | null;
  starter: TicketWorkspaceStarter;
  estimate: EstimateEntry | undefined;
  onEstimate(key: string): void;
  onClose(): void;
}

/**
 * Paseo renders plugin modals inside its own dialog card, which is fixed at `maxWidth: 520` on wide
 * layouts and exposes no width prop, so nothing inside can widen it. The body therefore takes 100% of
 * the card, lays out as a single column, and gives the content its own scroll area so the pinned Start
 * button stays reachable however long the ticket is.
 */
const COLUMN_GAP_PX = 28;
/** Above this the dialog splits into two columns; the host card sits under it today, so it rarely does. */
const TWO_COLUMN_MIN_WIDTH_PX = 1024;

export function IssueDetailModal({ theme, issue, starter, estimate, onEstimate, onClose }: IssueDetailModalProps) {
  const [bodyWidth, setBodyWidth] = useState(0);
  const isTwoColumn = bodyWidth >= TWO_COLUMN_MIN_WIDTH_PX;
  return (
    <Modal title={issue?.key ?? "Issue"} open={Boolean(issue)} onOpenChange={(open) => !open && onClose()}>
      {/*
        scrollable={false} makes the host give the body a bounded height (85% of what is available),
        which keeps the pinned Start button on screen instead of being pushed below the fold.
      */}
      <Modal.Content
        style={{ width: "100%", alignSelf: "center" }}
        contentContainerStyle={{ padding: 0, gap: 0 }}
        scrollable={false}
      >
        <View
          style={{ flex: 1, minHeight: 0, width: "100%" }}
          onLayout={(event) => {
            const measured = Math.round(event.nativeEvent.layout.width);
            // Only re-render when the measurement actually changes, since onLayout can repeat.
            if (measured > 0 && measured !== bodyWidth) setBodyWidth(measured);
          }}
        >
          {issue && bodyWidth > 0 ? (
            <IssueDetailBody
              key={issue.key}
              theme={theme}
              issue={issue}
              starter={starter}
              estimate={estimate}
              onEstimate={onEstimate}
              onClose={onClose}
              isTwoColumn={isTwoColumn}
            />
          ) : null}
        </View>
      </Modal.Content>
    </Modal>
  );
}

function MetaRow({ theme, label, children }: { theme: PluginTheme; label: string; children: ReactNode }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 24 }}>
      <Text style={{ width: 80, color: theme.colors.foregroundMuted, fontSize: 12 }}>{label}</Text>
      <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 6 }}>{children}</View>
    </View>
  );
}

interface EstimateSectionProps {
  theme: PluginTheme;
  entry: EstimateEntry | undefined;
  onEstimate(): void;
}

function EstimateSection({ theme, entry, onEstimate }: EstimateSectionProps) {
  const mutedText = { color: theme.colors.foregroundMuted, fontSize: 12 };
  if (entry?.status === "running") return <Text style={mutedText}>Estimating… usually under a minute.</Text>;
  const estimateButton = (
    <Pressable accessibilityRole="button" onPress={onEstimate} style={{ alignSelf: "flex-start" }}>
      <Text style={{ color: theme.colors.accent, fontSize: 13, fontWeight: "600" }}>{entry ? "Re-estimate" : "Estimate"}</Text>
    </Pressable>
  );
  if (entry?.status !== "done") {
    return (
      <View style={{ gap: 6 }}>
        {entry?.status === "failed" ? (
          <Text style={{ color: theme.colors.statusDanger, fontSize: 12 }}>{entry.error}</Text>
        ) : (
          <Text style={mutedText}>A read-only agent maps the change in the default project and lists the open questions.</Text>
        )}
        {estimateButton}
      </View>
    );
  }
  const { estimate } = entry;
  const sortedGaps = [...estimate.gaps].sort((a, b) => GAP_RANK_ORDER.indexOf(a.rank) - GAP_RANK_ORDER.indexOf(b.rank));
  return (
    <View style={{ gap: 8 }}>
      <EstimateSummary theme={theme} estimate={estimate} />
      {sortedGaps.map((gap) => (
        <Text key={gap.question} style={{ color: theme.colors.foreground, fontSize: 13 }}>
          <Text style={{ fontWeight: "600" }}>{gap.rank}</Text> · {gap.question}
        </Text>
      ))}
      {estimate.outOfRepo.map((item) => (
        <Text key={item} style={mutedText}>
          Outside this repo · {item}
        </Text>
      ))}
      <Text style={mutedText}>{estimate.files.join("\n")}</Text>
      {estimateButton}
    </View>
  );
}

interface InlineIssueTransitionsProps {
  theme: PluginTheme;
  issue: JiraIssue;
  onMoved(moved: MovedStatus): void;
}

/** Inline rather than a nested modal, because a second React Native modal over the detail sheet breaks on mobile. */
function InlineIssueTransitions({ theme, issue, onMoved }: InlineIssueTransitionsProps) {
  const toast = useToast();
  const current = useIssueStatusTransitions({
    issueKey: issue.key,
    onMoved: (moved) => {
      onMoved(moved);
      toast.show(`Moved ${issue.key} to ${moved.status}`, { variant: "success" });
    },
  });
  return (
    <View
      style={{
        gap: 6,
        padding: 10,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface1,
      }}
    >
      <IssueTransitionList
        theme={theme}
        issueKey={issue.key}
        transitions={current.transitions}
        isLoading={current.issueStatus.isPending}
        loadError={current.issueStatus.error}
        isMoving={current.isMoving}
        moveError={current.moveError}
        onSelect={current.move}
      />
    </View>
  );
}

export interface IssueDetailBodyProps extends IssueDetailModalProps {
  issue: JiraIssue;
  isTwoColumn: boolean;
  /** Rendered under the ticket content; the pane passes the children list, the dialog does not. */
  ChildrenSection?: React.ComponentType;
  storyTasks?: ReactNode;
  storyTasksFirst?: boolean;
  /** The pane and the modal differ only in where "done" goes: closed, or left open. */
  onDone?(): void;
}

/**
 * The whole ticket body: header, metadata, ticket content, estimate, worktree fields and Start.
 *
 * Rendered by both the modal (capped by the host at 520px) and the inline pane (as wide as the
 * screen), so the two can never drift apart.
 */
export function IssueDetailBody({
  theme,
  issue,
  starter,
  estimate,
  onEstimate,
  onClose,
  isTwoColumn,
  onDone,
  ChildrenSection,
  storyTasks,
  storyTasksFirst = false,
}: IssueDetailBodyProps) {
  const [draftOverrides, setDraftOverrides] = useState<Partial<WorktreeDraft>>({});
  const [statusOverride, setStatusOverride] = useState<MovedStatus | null>(null);
  const [showTransitions, setShowTransitions] = useState(false);
  const [showAllComments, setShowAllComments] = useState(false);
  const agentNames = useQuery({ ...starter.buildNamesQuery(issue), enabled: starter.isAgentNamingEnabled });
  const defaultDraft = starter.buildDefaultDraft(issue, agentNames.data);
  const valueText = { color: theme.colors.foreground, fontSize: 13 };
  const currentStatus = statusOverride ?? { status: issue.status, statusCategory: issue.statusCategory };

  const draft = defaultDraft ? { ...defaultDraft, ...draftOverrides } : null;
  const updateDraft = (change: Partial<WorktreeDraft>) => setDraftOverrides({ ...draftOverrides, ...change });
  const isStarting = starter.startingIssueKey === issue.key;
  const canStart = Boolean(draft?.branchName && draft?.worktreeSlug) && !isStarting;
  const findModel = (agentProvider: string) =>
    starter.agentModels.find((model) => `${model.provider}/${model.id}` === agentProvider);
  const thinkingOptions = findModel(draft?.agentProvider ?? "")?.thinkingOptions ?? [];
  const pendingText = { color: theme.colors.foregroundMuted, fontSize: 13 };

  const ticketColumn = (
    <View style={{ gap: 14 }}>
      <View style={{ gap: 8 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <IssueTypeIcon theme={theme} issueType={issue.issueType} />
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{issue.issueType}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Move ${issue.key} to another status`}
            onPress={() => setShowTransitions((shown) => !shown)}
            style={{ flexDirection: "row", alignItems: "center", gap: 4 }}
          >
            <StatusBadge theme={theme} status={currentStatus.status} category={currentStatus.statusCategory} />
            <Icon name={showTransitions ? "ChevronUp" : "ChevronDown"} size={12} color={theme.colors.foregroundMuted} />
          </Pressable>
        </View>
        {showTransitions ? (
          <InlineIssueTransitions
            theme={theme}
            issue={issue}
            onMoved={(moved) => {
              setStatusOverride(moved);
              setShowTransitions(false);
            }}
          />
        ) : null}
        <Text style={{ color: theme.colors.foreground, fontSize: 17, fontWeight: "600" }}>{issue.summary}</Text>
      </View>

      <View style={{ gap: 6 }}>
        <MetaRow theme={theme} label="Assignee">
          {issue.assigneeName ? (
            <>
              <AssigneeAvatar theme={theme} name={issue.assigneeName} avatarUrl={issue.assigneeAvatarUrl} />
              <Text style={valueText}>{issue.assigneeName}</Text>
            </>
          ) : (
            <Text style={valueText}>Unassigned</Text>
          )}
        </MetaRow>
        <MetaRow theme={theme} label="Priority">
          <Text style={valueText}>{issue.priority ?? "None"}</Text>
        </MetaRow>
        <MetaRow theme={theme} label="Story points">
          <Text style={valueText}>{issue.storyPoints !== null ? String(issue.storyPoints) : "None"}</Text>
        </MetaRow>
        <MetaRow theme={theme} label="Context">
          <Text style={valueText} numberOfLines={1}>
            {issue.context}
          </Text>
        </MetaRow>
        <MetaRow theme={theme} label="Updated">
          <Text style={valueText}>{formatRelativeTime({ isoDate: issue.updatedAt, nowMs: Date.now() })}</Text>
        </MetaRow>
      </View>

      {storyTasksFirst && storyTasks ? (
        <>
          <View style={{ height: 1, backgroundColor: theme.colors.border }} />
          {storyTasks}
        </>
      ) : null}

      <IssueTicketContent
        theme={theme}
        issue={issue}
        showAllComments={showAllComments}
        onToggleComments={() => setShowAllComments((shown) => !shown)}
      />

      {!storyTasksFirst && storyTasks ? (
        <>
          <View style={{ height: 1, backgroundColor: theme.colors.border }} />
          {storyTasks}
        </>
      ) : null}

      {ChildrenSection ? (
        <>
          <View style={{ height: 1, backgroundColor: theme.colors.border }} />
          <ChildrenSection />
        </>
      ) : null}
    </View>
  );

  const worktreeColumn = !draft ? (
    <View style={{ gap: 14 }}>
      <Text style={pendingText}>{defaultDraft ? "Suggesting names…" : "Loading projects…"}</Text>
    </View>
  ) : (
    <View style={{ gap: 14 }}>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "600", letterSpacing: 0.5 }}>
        ESTIMATE
      </Text>
      <EstimateSection theme={theme} entry={estimate} onEstimate={() => onEstimate(issue.key)} />

      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "600", letterSpacing: 0.5 }}>
        WORKTREE
      </Text>
      {agentNames.error ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
          Naming agent failed, using the prefix rules: {agentNames.error.message}
        </Text>
      ) : null}
      <SettingsCard>
        <SettingsSelect
          label="Project"
          value={draft.projectId}
          options={starter.projects.map((project) => ({ label: project.projectDisplayName, value: project.projectId }))}
          onValueChange={(projectId) => updateDraft({ projectId })}
        />
        <SettingsInput label="Branch" initialValue={draft.branchName} onChangeText={(branchName) => updateDraft({ branchName })} />
        <SettingsInput label="Worktree" initialValue={draft.worktreeSlug} onChangeText={(worktreeSlug) => updateDraft({ worktreeSlug })} />
        <SettingsInput label="Title" initialValue={draft.title} onChangeText={(title) => updateDraft({ title })} />
        <SettingsInput label="Base ref" initialValue={draft.baseRef} onChangeText={(baseRef) => updateDraft({ baseRef })} />
        <SettingsSwitch
          label="Start agent"
          hint={renderAgentPrompt({ template: starter.agentPromptTemplate, key: issue.key, url: issue.url })}
          value={draft.shouldStartAgent}
          onValueChange={(shouldStartAgent) => updateDraft({ shouldStartAgent })}
        />
        {draft.shouldStartAgent && starter.agentModels.length > 0 ? (
          <SettingsSelect
            label="Model"
            value={draft.agentProvider}
            options={starter.agentModels.map((model) => ({ label: model.label, value: `${model.provider}/${model.id}` }))}
            onValueChange={(agentProvider) =>
              updateDraft({ agentProvider, agentThinking: pickThinking(findModel(agentProvider), draft.agentThinking) })
            }
          />
        ) : null}
        {draft.shouldStartAgent && thinkingOptions.length > 0 ? (
          <SettingsSelect
            label="Thinking"
            value={draft.agentThinking}
            options={thinkingOptions.map((option) => ({ label: option.label, value: option.id }))}
            onValueChange={(agentThinking) => updateDraft({ agentThinking })}
          />
        ) : null}
        {draft.shouldStartAgent && starter.agentModes.length > 0 ? (
          <SettingsSelect
            label="Mode"
            value={draft.agentMode}
            options={starter.agentModes.map((mode) => ({ label: mode.label, value: mode.id }))}
            onValueChange={(agentMode) => updateDraft({ agentMode })}
          />
        ) : null}
      </SettingsCard>

    </View>
  );

  const body = isTwoColumn ? (
    <View style={{ flex: 1, minHeight: 0, flexDirection: "row", gap: COLUMN_GAP_PX }}>
      {/* flexBasis plus minWidth 0 keeps each column inside the row even when content wants more. */}
      <ScrollView style={{ flex: 1, minWidth: 0 }} contentContainerStyle={{ gap: 14, paddingBottom: 8 }}>
        {ticketColumn}
      </ScrollView>
      <ScrollView style={{ flex: 1, minWidth: 0 }} contentContainerStyle={{ gap: 14, paddingBottom: 8 }}>
        {worktreeColumn}
      </ScrollView>
    </View>
  ) : (
    <ScrollView style={{ flex: 1, minHeight: 0 }} contentContainerStyle={{ gap: 14, paddingBottom: 8 }}>
      {ticketColumn}
      {worktreeColumn}
    </ScrollView>
  );

  return (
    <View style={{ flex: 1, minHeight: 0, paddingHorizontal: 20, paddingTop: 16, paddingBottom: 16, gap: 12 }}>
      {body}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Start workspace for ${issue.key}`}
        disabled={!canStart}
        onPress={() => starter.start({ issue, draft: draft ?? undefined }, { onSuccess: onDone ?? onClose })}
        style={{
          alignItems: "center",
          paddingVertical: 10,
          borderRadius: 8,
          backgroundColor: theme.colors.accent,
          opacity: canStart ? 1 : 0.5,
        }}
      >
        <Text style={{ color: theme.colors.accentForeground, fontWeight: "600" }}>
          {isStarting ? "Starting…" : "Start →"}
        </Text>
      </Pressable>
    </View>
  );
}
