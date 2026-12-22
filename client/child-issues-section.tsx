import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Text, View } from "react-native";
import { type JiraIssue, listChildIssuesRpc } from "../shared/jira";
import { RelatedIssueChip, RelatedIssueList } from "./related-issues";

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
  const children = useQuery({
    queryKey: ["child-issues", parentKey, onlyMine],
    queryFn: () => listChildIssues({ key: parentKey, onlyMine }),
  });
  const mutedText = { color: theme.colors.foregroundMuted, fontSize: 12 };
  const issues = children.data?.issues ?? [];

  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "600", letterSpacing: 0.5 }}>
          CHILDREN {children.data ? `(${issues.length})` : ""}
        </Text>
        <RelatedIssueChip
          theme={theme}
          label="Only mine"
          selected={onlyMine}
          onPress={() => setOnlyMine((mine) => !mine)}
          accessibilityRole="switch"
          accessibilityLabel="Only show my children"
        />
      </View>

      {children.isPending ? <Text style={mutedText}>Loading children…</Text> : null}
      {children.error ? (
        <Text style={{ color: theme.colors.statusDanger, fontSize: 12 }}>{children.error.message}</Text>
      ) : null}
      {children.isSuccess && issues.length === 0 ? (
        <Text style={mutedText}>{onlyMine ? "No children assigned to you." : "No children."}</Text>
      ) : null}

      <RelatedIssueList theme={theme} issues={issues} onOpen={onOpen} />
    </View>
  );
}
