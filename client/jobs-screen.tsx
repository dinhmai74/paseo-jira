import type { PluginScreenProps } from "@getpaseo/plugin/client";
import type { PluginTheme } from "@getpaseo/plugin";
import { usePaseo, useRpc } from "@getpaseo/plugin/client";
import { Icon, ScrollView, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useMemo } from "react";
import { Pressable, Text, View } from "react-native";
import { getCreateJobRpc, type CreateJob } from "../shared/jira-create";
import { runTriageNowRpc, syncTriageSchedulesRpc, triageStatusRpc } from "../shared/triage";

const REFRESH_MS = 5000;

function formatTime(value: string | null): string {
  if (!value) return "Not yet";
  return new Date(value).toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function createJobStatus(job: CreateJob | null): { label: string; detail: string; tone: "running" | "success" | "danger" | "muted" } {
  if (!job) return { label: "No runs", detail: "Bulk issue creation has not run in this plugin session.", tone: "muted" };
  if (job.link?.status === "running") {
    return { label: "Linking", detail: `${job.link.linkedKeys.length} of ${job.link.total} issues linked to ${job.link.targetKey}.`, tone: "running" };
  }
  if (job.phase === "authenticating") return { label: "Running", detail: "Checking Jira authentication.", tone: "running" };
  if (job.phase === "creating") return { label: "Running", detail: `Creating issue ${Math.min(job.currentIndex, job.total)} of ${job.total}.`, tone: "running" };
  if (job.phase === "adding-to-sprint") return { label: "Running", detail: `Adding issues to ${job.sprint?.name ?? "sprint"}.`, tone: "running" };
  if (job.phase === "failed") return { label: "Failed", detail: job.error ?? "Bulk issue creation failed.", tone: "danger" };
  const created = job.results.filter((result) => result.outcome === "created").length;
  const failed = job.results.filter((result) => result.outcome === "failed").length;
  const unknown = job.results.filter((result) => result.outcome === "unknown").length;
  return {
    label: failed || unknown ? "Finished with issues" : "Finished",
    detail: `${created} created, ${failed} failed, ${unknown} unknown.`,
    tone: failed || unknown ? "danger" : "success",
  };
}

function StatusBadge({ theme, label, tone }: { theme: PluginTheme; label: string; tone: "running" | "success" | "danger" | "muted" }) {
  const color = tone === "success" ? theme.colors.statusSuccess : tone === "danger" ? theme.colors.statusDanger : tone === "running" ? theme.colors.accent : theme.colors.foregroundMuted;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
      <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: color }} />
      <Text style={{ color, fontSize: 12, fontWeight: "600" }}>{label}</Text>
    </View>
  );
}

function JobCard({ theme, title, subtitle, status, detail, children }: {
  theme: PluginTheme;
  title: string;
  subtitle: string;
  status: { label: string; tone: "running" | "success" | "danger" | "muted" };
  detail: string;
  children?: ReactNode;
}) {
  return (
    <View style={{ borderWidth: 1, borderColor: theme.colors.border, borderRadius: 10, backgroundColor: theme.colors.surface1, padding: 16, gap: 12 }}>
      <View style={{ flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={{ color: theme.colors.foreground, fontSize: 16, fontWeight: "600" }}>{title}</Text>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{subtitle}</Text>
        </View>
        <StatusBadge theme={theme} {...status} />
      </View>
      <Text style={{ color: theme.colors.foreground, fontSize: 13, lineHeight: 19 }}>{detail}</Text>
      {children}
    </View>
  );
}

function Detail({ theme, label, value }: { theme: PluginTheme; label: string; value: string }) {
  return (
    <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 16 }}>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{label}</Text>
      <Text style={{ color: theme.colors.foreground, fontSize: 12, flexShrink: 1, textAlign: "right" }}>{value}</Text>
    </View>
  );
}

interface JobsScreenProps extends PluginScreenProps {
  openSettings(): void;
}

export function JobsScreen({ theme, layout, host, openScreen, navigation, openSettings }: JobsScreenProps) {
  const paseo = usePaseo();
  const queryClient = useQueryClient();
  const toast = useToast();
  const getTriageStatus = useRpc(triageStatusRpc);
  const runTriageNow = useRpc(runTriageNowRpc);
  const syncSchedules = useRpc(syncTriageSchedulesRpc);
  const getCreateJob = useRpc(getCreateJobRpc);
  const triage = useQuery({
    queryKey: ["triage-status", host.id],
    queryFn: () => getTriageStatus({}),
    refetchInterval: REFRESH_MS,
  });
  const create = useQuery({
    queryKey: ["create-job", host.id],
    queryFn: () => getCreateJob({}),
    refetchInterval: REFRESH_MS,
  });
  const manualRun = useMutation({
    mutationFn: () => runTriageNow({}),
    onSuccess: async (status) => {
      queryClient.setQueryData(["triage-status", host.id], status);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["triage-status", host.id] }),
        queryClient.invalidateQueries({ queryKey: ["jira-triage-inventory", host.id] }),
      ]);
      const latest = status.recentRuns[0];
      if (latest?.outcome === "failed") toast.error(latest.result);
      else toast.show(latest?.result ?? "Manual triage run finished", { variant: "success" });
    },
    onError: (error) => toast.error(error.message),
  });
  const scheduleSync = useMutation({
    mutationFn: () => syncSchedules({}),
    onSuccess: () => toast.show("Triage schedules synchronized and paused", { variant: "success" }),
    onError: (error) => toast.error(error.message),
  });
  const inventory = useQuery({
    queryKey: ["jira-triage-inventory", host.id],
    queryFn: async () => {
      const [workspaces, agents] = await Promise.all([
        paseo.workspaces.list({ filter: { includeBackground: true }, page: { limit: 100 } }),
        paseo.agents.list({ filter: { includeBackground: true, includeArchived: true }, page: { limit: 100 } }),
      ]);
      return { workspaces: workspaces.entries, agents: agents.entries };
    },
    refetchInterval: REFRESH_MS,
  });
  const ticketWorkspaces = (inventory.data?.workspaces ?? []).filter((workspace) => {
    const issues = workspace.metadata?.issues;
    return workspace.metadata?.triage === "jira" || (Array.isArray(issues) && issues.length > 0);
  });
  const ticketWorkspaceIds = new Set(ticketWorkspaces.map((workspace) => workspace.id));
  const ticketAgents = (inventory.data?.agents ?? [])
    .filter(({ agent }) =>
      agent.labels?.["jira-triage"] !== undefined || (agent.workspaceId !== undefined && ticketWorkspaceIds.has(agent.workspaceId)),
    )
    .sort((left, right) => Date.parse(right.agent.createdAt) - Date.parse(left.agent.createdAt));
  const styles = useMemo(() => ({
    screen: { flex: 1, backgroundColor: theme.colors.surface0 },
    content: { padding: layout.compact ? 12 : 20, gap: 16, maxWidth: 960, width: "100%" as const, alignSelf: "center" as const },
    heading: { color: theme.colors.foreground, fontSize: layout.compact ? 20 : 24, fontWeight: "600" as const },
    muted: { color: theme.colors.foregroundMuted, fontSize: 13, lineHeight: 19 },
    section: { color: theme.colors.foreground, fontSize: 14, fontWeight: "600" as const, marginTop: 4 },
    button: { alignSelf: "flex-start" as const, flexDirection: "row" as const, alignItems: "center" as const, gap: 6, paddingVertical: 7, paddingHorizontal: 12, borderRadius: 6, borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface1 },
    buttonText: { color: theme.colors.foreground, fontSize: 12, fontWeight: "600" as const },
    historyRow: { borderTopWidth: 1, borderTopColor: theme.colors.border, paddingTop: 10, gap: 4 },
    ticketRow: { borderWidth: 1, borderColor: theme.colors.border, borderRadius: 10, backgroundColor: theme.colors.surface1, padding: 14, gap: 8 },
    ticketTitle: { color: theme.colors.foreground, fontSize: 14, fontWeight: "600" as const, lineHeight: 20 },
    ticketMeta: { color: theme.colors.foregroundMuted, fontSize: 12, lineHeight: 18 },
    error: { color: theme.colors.statusDanger, fontSize: 13 },
  }), [theme, layout.compact]);
  const status = triage.data;
  const triageTone = status?.running ? "running" : status?.recentRuns[0]?.outcome === "failed" ? "danger" : status ? "success" : "muted";
  const triageLabel = status?.running ? "Checking" : status?.attempt ? "Agent active" : status ? "Scheduled" : "Loading";
  const bulk = createJobStatus(create.data?.job ?? null);

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <View style={{ gap: 4, flex: 1 }}>
          <Text style={styles.heading}>Jobs</Text>
          <Text style={styles.muted}>Automation running on {host.label}.</Text>
        </View>
        <View style={{ flexDirection: "row", gap: 8 }}>
          <Pressable accessibilityRole="button" accessibilityLabel="Open Jira settings" onPress={openSettings} style={styles.button}>
            <Icon name="Settings" size={14} color={theme.colors.foreground} />
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Refresh jobs" onPress={() => { void triage.refetch(); void create.refetch(); void inventory.refetch(); }} style={styles.button}>
            <Icon name="RefreshCw" size={14} color={theme.colors.foreground} />
            <Text style={styles.buttonText}>Refresh</Text>
          </Pressable>
        </View>
      </View>
      {triage.error ? <Text style={styles.error}>{triage.error.message}</Text> : null}
      {create.error ? <Text style={styles.error}>{create.error.message}</Text> : null}
      {inventory.error ? <Text style={styles.error}>{inventory.error.message}</Text> : null}
      {manualRun.isError ? <Text style={styles.error}>{manualRun.error.message}</Text> : null}
      {scheduleSync.isError ? <Text style={styles.error}>{scheduleSync.error.message}</Text> : null}
      <JobCard
        theme={theme}
        title="Jira triage"
        subtitle={`Checks new and returned tickets every ${status?.intervalSeconds ?? 300} seconds`}
        status={{ label: triageLabel, tone: triageTone }}
        detail={status?.lastResult ?? "Loading triage status..."}
      >
        <View style={{ gap: 7 }}>
          <Detail theme={theme} label="Last check" value={formatTime(status?.lastCheckAt ?? null)} />
          <Detail theme={theme} label="Next check" value={status?.running ? "After this check" : formatTime(status?.nextCheckAt ?? null)} />
          {status?.attempt ? (
            <>
              <Detail theme={theme} label="Triage agent" value={`${status.attempt.label}${status.attempt.runId ? ` · ${status.attempt.runId}` : " · starting"}`} />
              <Detail theme={theme} label="Tickets" value={status.attempt.keys.join(", ")} />
            </>
          ) : null}
        </View>
        <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Run triage now"
            disabled={manualRun.isPending || status?.running || Boolean(status?.attempt)}
            onPress={() => manualRun.mutate()}
            style={[styles.button, (manualRun.isPending || status?.running || Boolean(status?.attempt)) && { opacity: 0.5 }]}
          >
            <Icon name="Play" size={14} color={theme.colors.foreground} />
            <Text style={styles.buttonText}>{manualRun.isPending ? "Running triage..." : "Run triage now"}</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Sync triage schedules"
            disabled={scheduleSync.isPending}
            onPress={() => scheduleSync.mutate()}
            style={[styles.button, scheduleSync.isPending && { opacity: 0.5 }]}
          >
            <Icon name="RefreshCw" size={14} color={theme.colors.foreground} />
            <Text style={styles.buttonText}>{scheduleSync.isPending ? "Syncing..." : "Sync schedules"}</Text>
          </Pressable>
        </View>
        <Text style={styles.muted}>Manual runs use the real poller. They can start agents and move picked-up tickets to In development.</Text>
      </JobCard>
      <JobCard theme={theme} title="Bulk issue creation" subtitle="Creates Jira issues from a reviewed Markdown draft" status={bulk} detail={bulk.detail}>
        <Pressable accessibilityRole="button" accessibilityLabel="Open bulk issue creation" onPress={() => openScreen({ screenId: "create" })} style={styles.button}>
          <Icon name="Plus" size={14} color={theme.colors.foreground} />
          <Text style={styles.buttonText}>Open create screen</Text>
        </Pressable>
      </JobCard>
      <Text style={styles.section}>Ticket workspaces</Text>
      <View style={{ gap: 10 }}>
        {ticketWorkspaces.map((workspace) => {
          const issues = Array.isArray(workspace.metadata?.issues) ? workspace.metadata.issues.filter((issue): issue is string => typeof issue === "string") : [];
          const agents = ticketAgents.filter(({ agent }) => agent.workspaceId === workspace.id);
          const plan = typeof workspace.metadata?.plan === "string" ? workspace.metadata.plan : null;
          return (
            <View key={workspace.id} style={styles.ticketRow}>
              <View style={{ flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
                <View style={{ flex: 1, gap: 4 }}>
                  <Text style={styles.ticketTitle}>{workspace.title || workspace.name || issues.join(", ")}</Text>
                  <Text style={styles.ticketMeta}>{issues.join(", ") || workspace.id} · {workspace.gitRuntime?.currentBranch || "No branch"}</Text>
                </View>
                <StatusBadge theme={theme} label={workspace.background ? "Background" : "Visible"} tone={workspace.background ? "muted" : "running"} />
              </View>
              <Text style={styles.ticketMeta}>Workspace {workspace.id} · {workspace.status}</Text>
              {plan ? <Text style={styles.ticketMeta} numberOfLines={2}>Plan: {plan}</Text> : null}
              {agents.map(({ agent }) => (
                <View key={agent.id} style={{ gap: 3 }}>
                  <Text style={styles.ticketMeta}>Agent: {agent.title || agent.id} · {agent.status}{agent.archivedAt ? " · archived" : ""}</Text>
                  <Text style={styles.ticketMeta}>{agent.id}</Text>
                </View>
              ))}
              {agents.length === 0 ? <Text style={styles.ticketMeta}>No agent in this workspace.</Text> : null}
              <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Open workspace ${issues.join(", ") || workspace.id}`}
                  disabled={!navigation}
                  onPress={() => navigation?.openWorkspace({ workspaceId: workspace.id, serverId: host.id, focusHost: true })}
                  style={styles.button}
                >
                  <Icon name="ExternalLink" size={14} color={theme.colors.foreground} />
                  <Text style={styles.buttonText}>Open workspace</Text>
                </Pressable>
                {agents[0] ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Open agent for ${issues.join(", ") || workspace.id}`}
                    disabled={!navigation}
                    onPress={() => navigation?.openAgent({ agentId: agents[0].agent.id, serverId: host.id, focusHost: true })}
                    style={styles.button}
                  >
                    <Icon name="Bot" size={14} color={theme.colors.foreground} />
                    <Text style={styles.buttonText}>Open latest agent</Text>
                  </Pressable>
                ) : null}
              </View>
            </View>
          );
        })}
        {!inventory.isPending && ticketWorkspaces.length === 0 ? <Text style={styles.muted}>No ticket workspaces yet.</Text> : null}
        {inventory.isPending ? <Text style={styles.muted}>Loading ticket workspaces...</Text> : null}
      </View>
      <Text style={styles.section}>Recent triage checks</Text>
      <View style={{ borderWidth: 1, borderColor: theme.colors.border, borderRadius: 10, backgroundColor: theme.colors.surface1, padding: 16, gap: 10 }}>
        {status?.recentRuns.length ? status.recentRuns.map((run) => (
          <View key={run.id} style={styles.historyRow}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 12 }}>
              <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "600" }}>{formatTime(run.startedAt)}</Text>
              <StatusBadge theme={theme} label={run.outcome === "succeeded" ? "Succeeded" : "Failed"} tone={run.outcome === "succeeded" ? "success" : "danger"} />
            </View>
            <Text style={styles.muted}>{run.result}</Text>
          </View>
        )) : <Text style={styles.muted}>{triage.isPending ? "Loading recent checks..." : "No checks recorded since the plugin started."}</Text>}
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel="Back to Jira tickets" onPress={() => openScreen({ screenId: "issues" })} style={styles.button}>
        <Icon name="ArrowLeft" size={14} color={theme.colors.foreground} />
        <Text style={styles.buttonText}>Back to tickets</Text>
      </Pressable>
    </ScrollView>
  );
}
