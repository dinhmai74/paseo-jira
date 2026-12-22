import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text } from "react-native";
import type { JiraIssue } from "../shared/jira";
import { sortIssuesByUpdated } from "../shared/issue-list";
import { formatRelativeTime } from "../shared/relative-time";
import { AssigneeAvatar, IssueTypeIcon, StatusBadge } from "./issue-visuals";

const VISIBLE_ISSUE_LIMIT = 40;

interface RelatedIssueChipProps {
  theme: PluginTheme;
  label: string;
  selected: boolean;
  onPress(): void;
  accessibilityLabel: string;
  accessibilityRole: "switch" | "radio";
  icon?: "UserRound" | "Users";
}

export function RelatedIssueChip({
  theme,
  label,
  selected,
  onPress,
  accessibilityLabel,
  accessibilityRole,
  icon = "UserRound",
}: RelatedIssueChipProps) {
  return (
    <Pressable
      accessibilityRole={accessibilityRole}
      accessibilityState={{ checked: selected }}
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
        paddingVertical: 3,
        paddingHorizontal: 8,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: selected ? theme.colors.accent : theme.colors.border,
        backgroundColor: selected ? theme.colors.surface2 : "transparent",
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <Icon name={icon} size={11} color={selected ? theme.colors.accent : theme.colors.foregroundMuted} />
      <Text
        style={{
          color: selected ? theme.colors.accent : theme.colors.foregroundMuted,
          fontSize: 11,
          fontWeight: "600",
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

interface RelatedIssueListProps {
  theme: PluginTheme;
  issues: JiraIssue[];
  onOpen(issue: JiraIssue): void;
}

export function RelatedIssueList({ theme, issues: unorderedIssues, onOpen }: RelatedIssueListProps) {
  const [showAll, setShowAll] = useState(false);
  const issues = sortIssuesByUpdated(unorderedIssues);
  const visible = showAll ? issues : issues.slice(0, VISIBLE_ISSUE_LIMIT);
  const hidden = issues.length - visible.length;
  return (
    <>
      {visible.map((issue) => (
        <Pressable
          key={issue.key}
          accessibilityRole="button"
          accessibilityLabel={`Open ${issue.key}, ${issue.status}`}
          onPress={() => onOpen(issue)}
          style={({ pressed }) => ({
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            paddingVertical: 6,
            paddingHorizontal: 8,
            borderRadius: 6,
            backgroundColor: pressed ? theme.colors.surface2 : "transparent",
          })}
        >
          <IssueTypeIcon theme={theme} issueType={issue.issueType} />
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{issue.key}</Text>
          <Text style={{ flex: 1, color: theme.colors.foreground, fontSize: 12 }} numberOfLines={1}>
            {issue.summary}
          </Text>
          {issue.assigneeName ? (
            <AssigneeAvatar theme={theme} name={issue.assigneeName} avatarUrl={issue.assigneeAvatarUrl} />
          ) : null}
          <StatusBadge theme={theme} status={issue.status} category={issue.statusCategory} />
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, width: 64, textAlign: "right" }}>
            {formatRelativeTime({ isoDate: issue.updatedAt, nowMs: Date.now() })}
          </Text>
        </Pressable>
      ))}

      {hidden > 0 ? (
        <Text accessibilityRole="button" onPress={() => setShowAll(true)} style={{ color: theme.colors.accent, fontSize: 12 }}>
          Show {hidden} more
        </Text>
      ) : null}
      {showAll && issues.length > VISIBLE_ISSUE_LIMIT ? (
        <Text accessibilityRole="button" onPress={() => setShowAll(false)} style={{ color: theme.colors.accent, fontSize: 12 }}>
          Show fewer
        </Text>
      ) : null}
    </>
  );
}
