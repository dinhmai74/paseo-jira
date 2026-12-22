import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Text, View } from "react-native";
import { type JiraIssue, resolveStoryTasksRpc } from "../shared/jira";
import { RelatedIssueChip, RelatedIssueList } from "./related-issues";

interface StoryTasksSectionProps {
  theme: PluginTheme;
  issueKey: string;
  onOpen(issue: JiraIssue): void;
}

export function StoryTasksSection({ theme, issueKey, onOpen }: StoryTasksSectionProps) {
  const resolveStoryTasks = useRpc(resolveStoryTasksRpc);
  const [onlyMine, setOnlyMine] = useState(true);
  const tasks = useQuery({
    queryKey: ["story-tasks", issueKey, onlyMine],
    queryFn: () => resolveStoryTasks({ key: issueKey, onlyMine }),
  });
  const mutedText = { color: theme.colors.foregroundMuted, fontSize: 12 };
  const issues = tasks.data?.issues ?? [];
  const storyKeys = tasks.data?.storyKeys ?? [];

  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "600", letterSpacing: 0.5 }}>
          STORY TASKS {tasks.data ? `(${issues.length})` : ""}
        </Text>
        <View style={{ flexDirection: "row", gap: 6 }}>
          <RelatedIssueChip
            theme={theme}
            label="Only me"
            selected={onlyMine}
            onPress={() => setOnlyMine(true)}
            accessibilityRole="radio"
            accessibilityLabel="Only my story tasks"
          />
          <RelatedIssueChip
            theme={theme}
            label="All assignees"
            selected={!onlyMine}
            onPress={() => setOnlyMine(false)}
            accessibilityRole="radio"
            accessibilityLabel="Story tasks for all assignees, including unassigned"
            icon="Users"
          />
        </View>
      </View>

      {storyKeys.length > 0 ? <Text style={mutedText}>Stories: {storyKeys.join(", ")}</Text> : null}
      {tasks.isPending ? <Text style={mutedText}>Loading story tasks…</Text> : null}
      {tasks.error ? <Text style={{ color: theme.colors.statusDanger, fontSize: 12 }}>{tasks.error.message}</Text> : null}
      {tasks.isSuccess && storyKeys.length === 0 ? <Text style={mutedText}>No stories linked to {issueKey}.</Text> : null}
      {tasks.isSuccess && storyKeys.length > 0 && issues.length === 0 ? (
        <Text style={mutedText}>{onlyMine ? "No story tasks assigned to you." : "No story tasks."}</Text>
      ) : null}

      <RelatedIssueList theme={theme} issues={issues} onOpen={onOpen} />
    </View>
  );
}
