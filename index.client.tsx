import type { PluginClientContext, PluginScreenProps, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { CreateIssuesScreen } from "./client/create-issues-screen";
import { IssuesScreen } from "./client/issues-screen";
import { JiraSettingsScreen } from "./client/settings-screen";
import { JobsScreen } from "./client/jobs-screen";
import { addTicketStatusButtons } from "./client/ticket-status-buttons";
import { findWorkspaceIssueKey } from "./shared/jira";

const ISSUES_SCREEN_ID = "issues";
const CREATE_SCREEN_ID = "create";
const JOBS_SCREEN_ID = "jobs";
const SETTINGS_SCREEN_ID = "jira";

function JiraSidebarItem({ currentScreen, openScreen }: PluginSidebarItemProps) {
  return (
    <SidebarRow
      icon="SquareKanban"
      active={currentScreen?.screenId === ISSUES_SCREEN_ID || currentScreen?.screenId === CREATE_SCREEN_ID}
      onPress={() => openScreen({ screenId: ISSUES_SCREEN_ID })}
    />
  );
}

function JobsSidebarItem({ currentScreen, openScreen }: PluginSidebarItemProps) {
  return (
    <SidebarRow
      icon="ListChecks"
      label="Jobs"
      active={currentScreen?.screenId === JOBS_SCREEN_ID}
      onPress={() => openScreen({ screenId: JOBS_SCREEN_ID })}
    />
  );
}

export default function contribute(client: PluginClientContext) {
  const openSettings = () => client.openSettings(SETTINGS_SCREEN_ID);
  client.addScreen({
    id: ISSUES_SCREEN_ID,
    title: "Jira",
    Component: (props: PluginScreenProps) => (
      <IssuesScreen {...props} openSettings={openSettings} composers={(selector) => client.composers(selector)} />
    ),
  });
  client.addScreen({
    id: CREATE_SCREEN_ID,
    title: "Create Jira issues",
    Component: (props: PluginScreenProps) => <CreateIssuesScreen {...props} openSettings={openSettings} />,
  });
  client.addScreen({
    id: JOBS_SCREEN_ID,
    title: "Jira jobs",
    Component: (props: PluginScreenProps) => <JobsScreen {...props} openSettings={openSettings} />,
  });
  client.addSettingsScreen({ id: SETTINGS_SCREEN_ID, title: "Jira", icon: "KeyRound", Component: JiraSettingsScreen });
  client.addSidebarHeaderItem({ id: ISSUES_SCREEN_ID, title: "Jira", Component: JiraSidebarItem });
  client.addSidebarHeaderItem({ id: JOBS_SCREEN_ID, title: "Jobs", Component: JobsSidebarItem });
  client.addCommandCenterItem({
    id: "worktree-from-ticket",
    title: "Jira: worktree from ticket",
    icon: "GitBranchPlus",
    keywords: ["jira", "ticket", "worktree", "branch"],
    context: "global",
    onSelect({ openScreen }) {
      openScreen({ screenId: ISSUES_SCREEN_ID });
    },
  });
  client.addCommandCenterItem({
    id: "create-issues",
    title: "Jira: create issues",
    icon: "Plus",
    keywords: ["jira", "create", "bulk", "issue", "ticket"],
    context: "global",
    onSelect({ openScreen }) {
      openScreen({ screenId: CREATE_SCREEN_ID });
    },
  });
  client.addCommandCenterItem({
    id: "jira-jobs",
    title: "Jira: jobs",
    icon: "ListChecks",
    keywords: ["jira", "jobs", "triage", "automation", "status"],
    context: "global",
    onSelect({ openScreen }) {
      openScreen({ screenId: JOBS_SCREEN_ID });
    },
  });
  client.addCommandCenterItem({
    id: "current-ticket",
    title: "Jira: current ticket",
    icon: "SquareKanban",
    keywords: ["jira", "ticket", "current", "branch"],
    context: "workspace",
    onSelect({ openScreen, workspace }) {
      const key = findWorkspaceIssueKey(workspace);
      openScreen(key ? { screenId: ISSUES_SCREEN_ID, params: { issue: key } } : { screenId: ISSUES_SCREEN_ID });
    },
  });
  client.addCommandCenterItem({
    id: "branch-tasks",
    title: "Jira: branch tasks",
    icon: "ListChecks",
    keywords: ["jira", "ticket", "story", "tasks", "branch"],
    context: "workspace",
    onSelect({ openScreen, workspace }) {
      const key = findWorkspaceIssueKey(workspace);
      openScreen({
        screenId: ISSUES_SCREEN_ID,
        params: { view: "story-tasks", ...(key ? { issue: key } : {}) },
      });
    },
  });
  return addTicketStatusButtons(client);
}
