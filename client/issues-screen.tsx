import { type PluginClientContext, type PluginScreenProps, useRpc } from "@getpaseo/plugin/client";
import { FlatList, Icon, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import {
  type EstimateEntry,
  getIssueRpc,
  ISSUE_KEY_PATTERN,
  type IssueScope,
  type JiraIssue,
  listEstimatesRpc,
  searchIssuesRpc,
  startEstimateRpc,
} from "../shared/jira";
import {
  countIssuesByWorkflowTab,
  filterIssuesByQuery,
  filterIssuesByWorkflowTab,
  sortIssuesByUpdated,
  sortSprintIssues,
  WORKFLOW_TABS,
  type WorkflowTab,
} from "../shared/issue-list";
import { formatRelativeTime } from "../shared/relative-time";
import { IssueDetailBody, IssueDetailModal } from "./issue-detail-modal";
import { IssueDetailPane } from "./issue-detail-pane";
import { StatusTransitionModal } from "./issue-transitions";
import { AssigneeAvatar, EstimateSummary, IssueTypeIcon, StatusBadge } from "./issue-visuals";
import { useStartTicketWorkspace } from "./start-workspace";

const SEARCH_DEBOUNCE_MS = 400;
const ESTIMATE_POLL_MS = 3000;
const STORY_TASKS_VIEW = "story-tasks";

const COLUMN_WIDTHS = { key: 120, sp: 44, assignee: 160, status: 170, updated: 110, estimate: 150, action: 84 };

const SCOPE_TABS: { scope: IssueScope; label: string }[] = [
  { scope: "sprint", label: "Current sprint" },
  { scope: "mine", label: "My tasks" },
  { scope: "all", label: "Search all" },
];

interface IssuesScreenProps extends PluginScreenProps {
  openSettings(): void;
  composers: PluginClientContext["composers"];
}

/**
 * Reads the ticket a command asked for. The key is validated because it arrives through the screen
 * URL, and anything that is not a Jira key is ignored instead of being sent to Jira.
 */
function issueKeyFromParams(params: PluginScreenProps["params"]): string | null {
  const key = (params.issue ?? "").trim().toUpperCase();
  return ISSUE_KEY_PATTERN.test(key) ? key : null;
}

function normalizeSearchQuery(query: string): string {
  const match = query.trim().match(/^https?:\/\/[^/\s]+\/browse\/([A-Z][A-Z0-9]+-\d+)(?:[/?#]|$)/i);
  return match?.[1].toUpperCase() ?? query;
}

function useDebouncedValue(value: string): string {
  const [debouncedValue, setDebouncedValue] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedValue(value), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [value]);
  return debouncedValue;
}

function hasRunningEstimate(estimatesByKey: Record<string, EstimateEntry> | undefined): boolean {
  return Object.values(estimatesByKey ?? {}).some((entry) => entry.status === "running");
}

function useTicketEstimates(defaultProjectPath: string | null) {
  const listEstimates = useRpc(listEstimatesRpc);
  const startEstimate = useRpc(startEstimateRpc);
  const queryClient = useQueryClient();
  const toast = useToast();
  const estimates = useQuery({
    queryKey: ["estimates"],
    queryFn: () => listEstimates({}),
    refetchInterval: (query) => (hasRunningEstimate(query.state.data?.estimatesByKey) ? ESTIMATE_POLL_MS : false),
  });
  const estimateMutation = useMutation({
    mutationFn: async (key: string) => {
      if (!defaultProjectPath) throw new Error("No git project to estimate in.");
      await startEstimate({ key, cwd: defaultProjectPath });
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["estimates"] }),
    onError: (error) => toast.error(error.message),
  });
  return { estimatesByKey: estimates.data?.estimatesByKey ?? {}, startEstimate: estimateMutation.mutate };
}

export function IssuesScreen({ theme, layout, navigation, params, openScreen, openSettings, composers }: IssuesScreenProps) {
  const searchIssues = useRpc(searchIssuesRpc);
  const getIssue = useRpc(getIssueRpc);
  const starter = useStartTicketWorkspace({ navigation, composers });
  const estimates = useTicketEstimates(starter.defaultProjectPath);
  const [scope, setScope] = useState<IssueScope>("sprint");
  const [workflowTab, setWorkflowTab] = useState<WorkflowTab>("general");
  const [query, setQuery] = useState("");
  const [selectedIssue, setSelectedIssue] = useState<JiraIssue | null>(null);
  // Opening a child keeps the parent, so Back returns to the ticket that listed it.
  const [parentIssue, setParentIssue] = useState<JiraIssue | null>(null);
  const [modalIssue, setModalIssue] = useState<JiraIssue | null>(null);
  const [transitionIssue, setTransitionIssue] = useState<JiraIssue | null>(null);
  const debouncedQuery = useDebouncedValue(query);
  const normalizedQuery = normalizeSearchQuery(query);
  const debouncedNormalizedQuery = normalizeSearchQuery(debouncedQuery);
  const trimmedQuery = normalizedQuery.trim();
  const debouncedTrimmed = debouncedNormalizedQuery.trim();
  // Sprint and My tasks already hold every match, so only an exact key or Search all goes back to Jira.
  const isKeyLookup = ISSUE_KEY_PATTERN.test(debouncedTrimmed);
  const remoteQuery = scope === "all" ? debouncedNormalizedQuery : isKeyLookup ? debouncedTrimmed : "";
  const issues = useQuery({
    queryKey: ["issues", scope, remoteQuery],
    queryFn: () => searchIssues({ scope, query: remoteQuery }),
  });
  const requestedKey = issueKeyFromParams(params);
  const storyTasksRequested = params.view === STORY_TASKS_VIEW;
  const missingRequestedKey = storyTasksRequested && !requestedKey;
  const storyTasksFirst = storyTasksRequested && selectedIssue?.key === requestedKey && !parentIssue;
  // A ticket named by a command may sit outside the active list, so it is fetched by key instead.
  const requestedIssue = useQuery({
    queryKey: ["issue", requestedKey],
    queryFn: () => getIssue({ key: requestedKey ?? "" }),
    enabled: Boolean(requestedKey),
  });
  useEffect(() => {
    if (requestedIssue.data) {
      setSelectedIssue(requestedIssue.data);
      setParentIssue(null);
    }
  }, [requestedIssue.data, params.view]);
  useEffect(() => {
    if (missingRequestedKey) {
      setSelectedIssue(null);
      setParentIssue(null);
    }
  }, [missingRequestedKey]);
  const allIssues = issues.data?.issues ?? [];
  const searchedIssues = useMemo(
    () => (scope === "all" || isKeyLookup ? allIssues : filterIssuesByQuery(allIssues, trimmedQuery)),
    [allIssues, scope, isKeyLookup, trimmedQuery],
  );
  const countsByTab = useMemo(() => countIssuesByWorkflowTab(searchedIssues), [searchedIssues]);
  const visibleIssues = useMemo(() => {
    // An exact key names one ticket, so the tab filter would only hide the answer.
    const filtered = isKeyLookup ? searchedIssues : filterIssuesByWorkflowTab(searchedIssues, workflowTab);
    if (scope === "sprint") return sortSprintIssues(filtered);
    if (scope === "mine") return sortIssuesByUpdated(filtered);
    return filtered;
  }, [searchedIssues, workflowTab, scope, isKeyLookup]);
  const isWide = !layout.compact;
  const nowMs = Date.now();

  const styles = useMemo(
    () => ({
      screen: { flex: 1, padding: layout.compact ? 12 : 20, gap: 10, backgroundColor: theme.colors.surface0 },
      toolbar: { flexDirection: "row" as const, alignItems: "center" as const, flexWrap: "wrap" as const, gap: 8 },
      chip: { paddingVertical: 5, paddingHorizontal: 10, borderRadius: 6 },
      activeChip: { paddingVertical: 5, paddingHorizontal: 10, borderRadius: 6, backgroundColor: theme.colors.surface2 },
      chipText: { color: theme.colors.foregroundMuted, fontSize: 13 },
      activeChipText: { color: theme.colors.foreground, fontSize: 13, fontWeight: "600" as const },
      search: {
        flex: 1,
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 8,
        height: 34,
        paddingHorizontal: 10,
        borderRadius: 8,
        backgroundColor: theme.colors.surface1,
      },
      searchInput: { flex: 1, height: 34, color: theme.colors.foreground, fontSize: 13 },
      iconButton: {
        width: 34,
        height: 34,
        alignItems: "center" as const,
        justifyContent: "center" as const,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.border,
      },
      table: { flex: 1, minHeight: 0, borderRadius: 10, backgroundColor: theme.colors.surface1 },
      headerRow: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 12,
        paddingVertical: 8,
        paddingHorizontal: 14,
        borderBottomWidth: 1,
        borderBottomColor: theme.colors.border,
      },
      headerText: { color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "600" as const, letterSpacing: 0.5 },
      row: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 12,
        paddingVertical: 10,
        paddingHorizontal: 14,
        borderBottomWidth: 1,
        borderBottomColor: theme.colors.border,
      },
      keyCell: { width: layout.compact ? 96 : COLUMN_WIDTHS.key, flexDirection: "row" as const, alignItems: "center" as const, gap: 6 },
      keyText: { color: theme.colors.foregroundMuted, fontSize: 12 },
      spCell: { width: COLUMN_WIDTHS.sp, alignItems: "center" as const },
      spText: { color: theme.colors.foreground, fontSize: 12, fontWeight: "600" as const },
      titleCell: { flex: 1, gap: 2 },
      title: { color: theme.colors.foreground, fontSize: 13, fontWeight: "500" as const },
      context: { color: theme.colors.foregroundMuted, fontSize: 12 },
      assigneeCell: { width: COLUMN_WIDTHS.assignee, flexDirection: "row" as const, alignItems: "center" as const, gap: 6 },
      mutedText: { color: theme.colors.foregroundMuted, fontSize: 12 },
      statusCell: { width: layout.compact ? undefined : COLUMN_WIDTHS.status },
      updatedCell: { width: COLUMN_WIDTHS.updated },
      estimateCell: { width: COLUMN_WIDTHS.estimate },
      actionCell: { width: COLUMN_WIDTHS.action, alignItems: "flex-end" as const },
      startButton: {
        paddingVertical: 5,
        paddingHorizontal: 10,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface0,
      },
      startText: { color: theme.colors.foreground, fontSize: 12, fontWeight: "600" as const },
      hint: { color: theme.colors.foregroundMuted, padding: 14 },
      error: { color: theme.colors.statusDanger },
      link: { color: theme.colors.accent },
    }),
    [theme, layout.compact],
  );

  const workflowChips = WORKFLOW_TABS.map((tab) => ({
    tab: tab.id,
    label: `${tab.label} ${countsByTab[tab.id]}`,
  }));

  function renderChip({ isActive, label, onPress }: { isActive: boolean; label: string; onPress(): void }) {
    return (
      <Pressable
        key={label}
        accessibilityRole="tab"
        accessibilityState={{ selected: isActive }}
        style={isActive ? styles.activeChip : styles.chip}
        onPress={onPress}
      >
        <Text style={isActive ? styles.activeChipText : styles.chipText}>{label}</Text>
      </Pressable>
    );
  }

  function renderDialogButton(issue: JiraIssue) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Open ${issue.key} in a dialog`}
        onPress={(event) => {
          event.stopPropagation();
          setModalIssue(issue);
        }}
        style={({ pressed }) => [styles.iconButton, { width: 30, height: 30 }, pressed && { opacity: 0.7 }]}
      >
        <Icon name="Maximize2" size={13} color={theme.colors.foregroundMuted} />
      </Pressable>
    );
  }

  function renderStartButton(issue: JiraIssue) {
    const isStarting = starter.startingIssueKey === issue.key;
    const canStart = Boolean(starter.buildDefaultDraft(issue)) && !starter.startingIssueKey;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Start workspace for ${issue.key}`}
        disabled={!canStart}
        onPress={() => starter.start({ issue })}
        style={({ pressed }) => [styles.startButton, (pressed || isStarting) && { backgroundColor: theme.colors.surface2 }]}
      >
        <Text style={styles.startText}>{isStarting ? "Starting…" : "Start →"}</Text>
      </Pressable>
    );
  }

  function renderEstimateCell(issue: JiraIssue) {
    const entry = estimates.estimatesByKey[issue.key];
    if (entry?.status === "running") return <Text style={styles.mutedText}>Estimating…</Text>;
    if (entry?.status === "done") return <EstimateSummary theme={theme} estimate={entry.estimate} />;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Estimate ${issue.key}`}
        onPress={() => estimates.startEstimate(issue.key)}
        style={({ pressed }) => [styles.startButton, { alignSelf: "flex-start" }, pressed && { backgroundColor: theme.colors.surface2 }]}
      >
        <Text style={styles.startText}>{entry?.status === "failed" ? "Retry estimate" : "Estimate"}</Text>
      </Pressable>
    );
  }

  function renderIssue({ item }: { item: JiraIssue }) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${item.key}, ${item.status}. Open details`}
        style={({ pressed }) => [styles.row, pressed && { backgroundColor: theme.colors.surface2 }]}
        onPress={() => setSelectedIssue(item)}
      >
        <View style={styles.keyCell}>
          <IssueTypeIcon theme={theme} issueType={item.issueType} />
          <Text style={styles.keyText}>{item.key}</Text>
        </View>
        <View style={styles.titleCell}>
          <Text style={styles.title} numberOfLines={1}>
            {item.summary}
          </Text>
          <Text style={styles.context} numberOfLines={1}>
            {item.issueType} · {item.context}
            {item.storyPoints !== null ? ` · ${item.storyPoints} SP` : ""}
          </Text>
        </View>
        {isWide ? (
          <View style={styles.spCell}>
            <Text style={styles.spText}>{item.storyPoints !== null ? String(item.storyPoints) : "-"}</Text>
          </View>
        ) : null}
        {isWide ? (
          <View style={styles.assigneeCell}>
            {item.assigneeName ? (
              <>
                <AssigneeAvatar theme={theme} name={item.assigneeName} avatarUrl={item.assigneeAvatarUrl} />
                <Text style={styles.mutedText} numberOfLines={1}>
                  {item.assigneeName}
                </Text>
              </>
            ) : (
              <Text style={styles.mutedText}>–</Text>
            )}
          </View>
        ) : null}
        <View style={styles.statusCell}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Move ${item.key} to another status`}
            onPress={(event) => {
              event.stopPropagation();
              setTransitionIssue(item);
            }}
          >
            <StatusBadge theme={theme} status={item.status} category={item.statusCategory} />
          </Pressable>
        </View>
        {isWide ? (
          <Text style={[styles.mutedText, styles.updatedCell]}>
            {formatRelativeTime({ isoDate: item.updatedAt, nowMs })}
          </Text>
        ) : null}
        {isWide ? <View style={styles.estimateCell}>{renderEstimateCell(item)}</View> : null}
        <View style={styles.actionCell}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            {renderDialogButton(item)}
            {renderStartButton(item)}
          </View>
        </View>
      </Pressable>
    );
  }

  function renderHeader() {
    return (
      <View style={styles.headerRow}>
        <Text style={[styles.headerText, styles.keyCell]}>ID</Text>
        <Text style={[styles.headerText, styles.titleCell]}>TITLE / CONTEXT</Text>
        {isWide ? <Text style={[styles.headerText, styles.spCell]}>SP</Text> : null}
        {isWide ? <Text style={[styles.headerText, styles.assigneeCell]}>ASSIGNEE</Text> : null}
        <Text style={[styles.headerText, styles.statusCell]}>STATUS</Text>
        {isWide ? <Text style={[styles.headerText, styles.updatedCell]}>UPDATED</Text> : null}
        {isWide ? <Text style={[styles.headerText, styles.estimateCell]}>ESTIMATE</Text> : null}
        <View style={styles.actionCell} />
      </View>
    );
  }

  function renderEmptyList() {
    if (issues.isPending) return <Text style={styles.hint}>Loading…</Text>;
    if (searchedIssues.length > 0) return <Text style={styles.hint}>No issues in this tab.</Text>;
    if (issues.isSuccess) {
      return <Text style={styles.hint}>{trimmedQuery ? `No issues match "${trimmedQuery}".` : "No issues."}</Text>;
    }
    return null;
  }

  return (
    <View style={styles.screen}>
      <View style={styles.toolbar}>
        {SCOPE_TABS.map((tab) =>
          renderChip({
            isActive: tab.scope === scope,
            label: tab.label,
            onPress: () => {
              setScope(tab.scope);
              setWorkflowTab("general");
            },
          }),
        )}
        <View style={{ flex: 1 }} />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open Jira jobs"
          onPress={() => openScreen({ screenId: "jobs" })}
          style={({ pressed }) => [styles.startButton, pressed && { backgroundColor: theme.colors.surface2 }]}
        >
          <Text style={styles.startText}>Jobs</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Create issues"
          onPress={() => openScreen({ screenId: "create" })}
          style={({ pressed }) => [styles.startButton, pressed && { backgroundColor: theme.colors.surface2 }]}
        >
          <Text style={styles.startText}>Create issues</Text>
        </Pressable>
      </View>
      <View style={styles.toolbar}>
        <View style={styles.search}>
          <Icon name="Search" size={14} color={theme.colors.foregroundMuted} />
          <TextInput
            style={styles.searchInput}
            value={query}
            onChangeText={setQuery}
            placeholder="ABC-123 or text"
            placeholderTextColor={theme.colors.foregroundMuted}
            autoCapitalize="none"
            autoCorrect={false}
          />
          {query ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Clear search" onPress={() => setQuery("")}>
              <Icon name="X" size={14} color={theme.colors.foregroundMuted} />
            </Pressable>
          ) : null}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Refresh issues"
          style={styles.iconButton}
          onPress={() => void issues.refetch()}
        >
          <Icon name="RefreshCw" size={14} color={theme.colors.foreground} />
        </Pressable>
      </View>
      <View style={styles.toolbar}>
        {workflowChips.map((chip) =>
          renderChip({ isActive: chip.tab === workflowTab, label: chip.label, onPress: () => setWorkflowTab(chip.tab) }),
        )}
      </View>
      {issues.error ? (
        <View style={{ gap: 4 }}>
          <Text style={styles.error}>{issues.error.message}</Text>
          <Pressable accessibilityRole="link" onPress={openSettings}>
            <Text style={styles.link}>Open Jira settings</Text>
          </Pressable>
        </View>
      ) : null}
      {requestedIssue.error ? (
        <Text style={styles.error}>
          Could not open {requestedKey}: {requestedIssue.error.message}
        </Text>
      ) : null}
      {missingRequestedKey ? (
        <Text style={styles.hint}>{"No Jira key in this workspace's branch or title."}</Text>
      ) : null}
      {selectedIssue ? (
        <IssueDetailPane
          theme={theme}
          issue={selectedIssue}
          starter={starter}
          estimate={estimates.estimatesByKey[selectedIssue.key]}
          onEstimate={estimates.startEstimate}
          parentKey={parentIssue?.key}
          onBack={parentIssue ? () => {
            setSelectedIssue(parentIssue);
            setParentIssue(null);
          } : undefined}
          onOpenChild={(child) => {
            setParentIssue(selectedIssue);
            setSelectedIssue(child);
          }}
          onClose={() => {
            setSelectedIssue(null);
            setParentIssue(null);
          }}
          storyTasksFirst={storyTasksFirst}
          Body={IssueDetailBody}
        />
      ) : (
        <View style={styles.table}>
          {renderHeader()}
          <FlatList
            style={{ flex: 1, minHeight: 0 }}
            data={visibleIssues}
            keyExtractor={(issue) => issue.key}
            renderItem={renderIssue}
            ListEmptyComponent={renderEmptyList()}
          />
        </View>
      )}
      <IssueDetailModal
        theme={theme}
        issue={modalIssue}
        starter={starter}
        estimate={modalIssue ? estimates.estimatesByKey[modalIssue.key] : undefined}
        onEstimate={estimates.startEstimate}
        onClose={() => setModalIssue(null)}
      />
      <StatusTransitionModal theme={theme} issue={transitionIssue} onClose={() => setTransitionIssue(null)} />
    </View>
  );
}
