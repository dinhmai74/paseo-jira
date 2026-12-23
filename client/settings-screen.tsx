import { type PluginSurfaceProps, useRpc, useSettings } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import {
  SettingsAction,
  SettingsCard,
  SettingsInput,
  SettingsSection,
} from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Text, View } from "react-native";
import { testConnectionRpc } from "../shared/jira";
import { type JiraSettings, jiraSettings } from "../shared/settings";

interface SettingsField {
  field: keyof JiraSettings;
  label: string;
  hint?: string;
  isSecret?: boolean;
}

const CONNECTION_FIELDS: SettingsField[] = [
  {
    field: "siteUrl",
    label: "Site URL",
    hint: "https://your-site.atlassian.net. Empty reads JIRA_WORKSPACE_URL.",
  },
  { field: "email", label: "Email", hint: "Empty reads JIRA_EMAIL." },
  {
    field: "apiToken",
    label: "API token",
    hint: "id.atlassian.com → Security → API tokens. Stored as plain JSON in ~/.paseo. Empty reads JIRA_API_TOKEN.",
    isSecret: true,
  },
];

const QUERY_FIELDS: SettingsField[] = [
  {
    field: "sprintJql",
    label: "Sprint JQL",
    hint: "Current sprint tab. Empty reads JIRA_SPRINT_JQL, then assignee = currentUser() AND sprint in openSprints().",
  },
  {
    field: "myIssuesJql",
    label: "My issues JQL",
    hint: "My tasks tab. Empty reads JIRA_MY_ISSUES_JQL, then assignee = currentUser() AND statusCategory != Done.",
  },
  {
    field: "searchScopeJql",
    label: "Search scope JQL",
    hint: "Search all tab. Must be bounded, for example project in (ABC). Empty reads JIRA_SEARCH_SCOPE_JQL, then updated >= -20d.",
  },
  {
    field: "storyPointsField",
    label: "Story points field",
    hint: "Empty reads JIRA_STORY_POINTS_FIELD, then customfield_10206. customfield_10016, customfield_10026 and storyPointEstimate are read as fallbacks.",
  },
];

const WORKTREE_FIELDS: SettingsField[] = [
  { field: "defaultProjectPath", label: "Default project path", hint: "Empty picks the first git project." },
  { field: "bugBranchPrefix", label: "Bug branch prefix", hint: "Branch becomes <prefix>/<KEY>-<slug>." },
  { field: "featureBranchPrefix", label: "Other branch prefix" },
  { field: "baseRef", label: "Base ref" },
  {
    field: "namingPrompt",
    label: "Naming prompt",
    hint: "Empty uses the prefixes above. Otherwise the naming model gets this prompt plus the ticket key, type and summary, and returns the branch, worktree and title.",
  },
  { field: "namingProvider", label: "Naming model", hint: "provider/model. A fast, cheap model is enough." },
  { field: "agentProvider", label: "Agent provider", hint: "provider/model" },
  { field: "agentThinking", label: "Agent thinking", hint: "low, medium, high, xhigh or max. Empty uses the model default." },
  { field: "agentMode", label: "Agent mode", hint: "plan, default, acceptEdits, auto or bypassPermissions. Empty uses the provider default." },
  { field: "agentPromptTemplate", label: "Agent prompt", hint: "Prefilled in the agent chat on Start, not sent. {key} becomes the ticket key, {url} its Jira link." },
  {
    field: "estimateProvider",
    label: "Estimate model",
    hint: "provider/model for Estimate. It runs in plan mode, so the provider must offer a read-only plan mode.",
  },
];

const TRIAGE_FIELDS: SettingsField[] = [
  { field: "triageEnabled", label: "Automatic triage", hint: "Checks Jira every 5 minutes while this plugin is running. Manual runs remain available in Jobs." },
  { field: "triageRepo", label: "Triage repository", hint: "Absolute path to the repository triage agents work in." },
  { field: "triageExtraRepos", label: "Additional triage repositories", hint: "Optional absolute paths separated by colons." },
  { field: "triageScheduleId", label: "Primary triage schedule ID", hint: "Paused Paseo schedule used for primary triage." },
  { field: "triageFallbackScheduleId", label: "Fallback triage schedule ID", hint: "Optional paused schedule used after confirmed primary failure." },
  { field: "triageProvider", label: "Primary triage provider", hint: "provider/model for primary triage." },
  { field: "triageFallbackProvider", label: "Fallback triage provider", hint: "provider/model for fallback triage." },
  { field: "triagePlanningProvider", label: "Planning agent provider", hint: "provider/model for dedicated planning agents." },
  { field: "triagePrompt", label: "Triage prompt", hint: "Prompt template used by the configured schedules. Required before enabling triage." },
  { field: "triageDatabasePath", label: "Triage SQLite path", hint: "Optional absolute database path. Empty uses ~/.paseo/plugin-data/paseo-jira-dev/triage.sqlite." },
];

const CREATE_FIELDS: SettingsField[] = [
  {
    field: "defaultProjectKey",
    label: "Default project key",
    hint: "Jira project key for creating issues, for example ABC.",
  },
  {
    field: "defaultIssueType",
    label: "Default issue type",
    hint: "Jira issue type for created issues, for example Task.",
  },
];

export function JiraSettingsScreen({ theme }: PluginSurfaceProps) {
  const settings = useSettings(jiraSettings);
  const testConnection = useRpc(testConnectionRpc);
  const toast = useToast();
  const [draft, setDraft] = useState<JiraSettings | null>(null);
  const [isTesting, setIsTesting] = useState(false);

  if (settings.status === "loading") {
    return <Text style={{ color: theme.colors.foregroundMuted }}>Loading…</Text>;
  }
  if (settings.status !== "ready") {
    return (
      <SettingsCard>
        <SettingsAction label={settings.error} actionLabel="Reset" onPress={() => void settings.reset()} />
      </SettingsCard>
    );
  }

  const values = draft ?? settings.values;
  const { revision } = settings;

  async function handleSave() {
    if (!(await settings.save(values, revision))) return;
    setDraft(null);
    toast.show("Jira settings saved", { variant: "success" });
  }

  async function handleTestConnection() {
    setIsTesting(true);
    try {
      const { displayName } = await testConnection({});
      toast.show(`Connected as ${displayName}`, { variant: "success" });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setIsTesting(false);
    }
  }

  function renderFields(fields: SettingsField[]) {
    return fields.map(({ field, label, hint, isSecret }) => (
      <SettingsInput
        key={field}
        label={label}
        hint={hint}
        initialValue={typeof values[field] === "string" ? values[field] : ""}
        secureTextEntry={isSecret}
        onChangeText={(text) => setDraft({ ...values, [field]: text })}
      />
    ));
  }

  return (
    <View style={{ gap: 24 }}>
      <SettingsSection title="Connection">
        <SettingsCard>
          {renderFields(CONNECTION_FIELDS)}
          <SettingsAction
            label="Test connection"
            hint="Uses the saved values."
            actionLabel={isTesting ? "Testing…" : "Test"}
            disabled={isTesting || Boolean(draft)}
            onPress={() => void handleTestConnection()}
          />
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title="Queries">
        <SettingsCard>{renderFields(QUERY_FIELDS)}</SettingsCard>
      </SettingsSection>
      <SettingsSection title="Worktree">
        <SettingsCard>{renderFields(WORKTREE_FIELDS)}</SettingsCard>
      </SettingsSection>
      <SettingsSection title="Automatic triage">
        <SettingsCard>
          <SettingsAction
            label="Automatic triage"
            hint="Checks Jira every 5 minutes while this plugin is running. Manual runs remain available in Jobs."
            actionLabel={values.triageEnabled ? "Enabled" : "Disabled"}
            onPress={() => setDraft({ ...values, triageEnabled: !values.triageEnabled })}
          />
          {renderFields(TRIAGE_FIELDS.filter((field) => field.field !== "triageEnabled"))}
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title="Create issues">
        <SettingsCard>{renderFields(CREATE_FIELDS)}</SettingsCard>
      </SettingsSection>
      <SettingsCard>
        <SettingsAction
          label="Save changes"
          error={settings.saveError}
          actionLabel={settings.saving ? "Saving…" : "Save"}
          disabled={!draft || settings.saving}
          onPress={() => void handleSave()}
        />
      </SettingsCard>
    </View>
  );
}
