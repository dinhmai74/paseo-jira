import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { type JiraIssue, listChildIssuesRpc } from "../shared/jira";
import { sortIssuesByUpdated } from "../shared/issue-list";
import { formatRelativeTime } from "../shared/relative-time";
import { AssigneeAvatar, IssueTypeIcon, StatusBadge } from "./issue-visuals";

/** Children are paged to the end by the daemon, so this only bounds how many rows the pane paints. */
const VISIBLE_CHILD_LIMIT = 40;

interface ChildIssuesSectionProps {
  theme: PluginTheme;
  parentKey: string;
  onOpen(issue: JiraIssue): void;
}

/**
 * The children of the open ticket: Sub-tasks under a Task or Story, and the Tasks and Stories under
 * an Epic. Reads `parent`, which is how work is actually broken down here; linked issues are a
 * different relation and would show mostly Bugs.
 */
export function ChildIssuesSection({ theme, parentKey, onOpen }: ChildIssuesSectionProps) {
  const listChildIssues = useRpc(listChildIssuesRpc);
  const [onlyMine, setOnlyMine] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const children = useQuery({
    queryKey: ["child-issues", parentKey, onlyMine],
    queryFn: () => listChildIssues({ key: parentKey, onlyMine }),
  });
  const mutedText = { color: theme.colors.foregroundMuted, fontSize: 12 };
  const issues = sortIssuesByUpdated(children.data?.issues ?? []);
  const visible = showAll ? issues : issues.slice(0, VISIBLE_CHILD_LIMIT);
  const hidden = issues.length - visible.length;

  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "600", letterSpacing: 0.5 }}>
          CHILDREN {children.data ? `(${issues.length})` : ""}
        </Text>
        <Pressable
          accessibilityRole="switch"
          accessibilityState={{ checked: onlyMine }}
          accessibilityLabel="Only show my children"
          onPress={() => setOnlyMine((mine) => !mine)}
          style={({ pressed }) => ({
            flexDirection: "row",
            alignItems: "center",
            gap: 4,
            paddingVertical: 3,
            paddingHorizontal: 8,
            borderRadius: 6,
            borderWidth: 1,
            borderColor: onlyMine ? theme.colors.accent : theme.colors.border,
            backgroundColor: onlyMine ? theme.colors.surface2 : "transparent",
            opacity: pressed ? 0.7 : 1,
          })}
        >
          <Icon name="UserRound" size={11} color={onlyMine ? theme.colors.accent : theme.colors.foregroundMuted} />
          <Text
            style={{
              color: onlyMine ? theme.colors.accent : theme.colors.foregroundMuted,
              fontSize: 11,
              fontWeight: "600",
            }}
          >
            Only mine
          </Text>
        </Pressable>
      </View>

      {children.isPending ? <Text style={mutedText}>Loading children…</Text> : null}
      {children.error ? (
        <Text style={{ color: theme.colors.statusDanger, fontSize: 12 }}>{children.error.message}</Text>
      ) : null}
      {children.isSuccess && issues.length === 0 ? (
        <Text style={mutedText}>{onlyMine ? "No children assigned to you." : "No children."}</Text>
      ) : null}

      {visible.map((child) => (
        <Pressable
          key={child.key}
          accessibilityRole="button"
          accessibilityLabel={`Open ${child.key}, ${child.status}`}
          onPress={() => onOpen(child)}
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
          <IssueTypeIcon theme={theme} issueType={child.issueType} />
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{child.key}</Text>
          <Text style={{ flex: 1, color: theme.colors.foreground, fontSize: 12 }} numberOfLines={1}>
            {child.summary}
          </Text>
          {child.assigneeName ? (
            <AssigneeAvatar theme={theme} name={child.assigneeName} avatarUrl={child.assigneeAvatarUrl} />
          ) : null}
          <StatusBadge theme={theme} status={child.status} category={child.statusCategory} />
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, width: 64, textAlign: "right" }}>
            {formatRelativeTime({ isoDate: child.updatedAt, nowMs: Date.now() })}
          </Text>
        </Pressable>
      ))}

      {hidden > 0 ? (
        <Text accessibilityRole="button" onPress={() => setShowAll(true)} style={{ color: theme.colors.accent, fontSize: 12 }}>
          Show {hidden} more
        </Text>
      ) : null}
      {showAll && issues.length > VISIBLE_CHILD_LIMIT ? (
        <Text accessibilityRole="button" onPress={() => setShowAll(false)} style={{ color: theme.colors.accent, fontSize: 12 }}>
          Show fewer
        </Text>
      ) : null}
    </View>
  );
}
