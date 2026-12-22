import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { EstimateEntry, JiraIssue } from "../shared/jira";
import type { IssueDetailBodyProps } from "./issue-detail-modal";
import { ChildIssuesSection } from "./child-issues-section";
import { StoryTasksSection } from "./story-tasks-section";
import type { TicketWorkspaceStarter } from "./start-workspace";

interface IssueDetailPaneProps {
  theme: PluginTheme;
  issue: JiraIssue;
  /** Shows a Back affordance when the ticket was opened from a parent. */
  onBack?: () => void;
  parentKey?: string;
  /** Opens a child ticket in this same pane. */
  onOpenChild(issue: JiraIssue): void;
  storyTasksFirst?: boolean;
  starter: TicketWorkspaceStarter;
  estimate: EstimateEntry | undefined;
  onEstimate(key: string): void;
  onClose(): void;
  /** Rendered by IssuesScreen, replacing the table when a ticket is expanded. */
  Body: React.ComponentType<IssueDetailBodyProps>;
}

/** The pane is as wide as the screen, so two columns are worth it well below desktop widths. */
const TWO_COLUMN_MIN_WIDTH_PX = 860;

/**
 * A full-width ticket view inside the plugin's own screen.
 *
 * Paseo caps its modal card at `maxWidth: 520` and exposes no width prop, so a long ticket stays
 * cramped in the modal no matter what the plugin asks for. The screen itself has no such cap, which
 * is why this exists: it takes the whole table area and splits into two columns when there is room.
 */
export function IssueDetailPane({
  theme,
  issue,
  starter,
  estimate,
  onEstimate,
  onClose,
  onBack,
  parentKey,
  onOpenChild,
  storyTasksFirst = false,
  Body,
}: IssueDetailPaneProps) {
  const [paneWidth, setPaneWidth] = useState(0);
  const childrenSection = () => <ChildIssuesSection theme={theme} parentKey={issue.key} onOpen={onOpenChild} />;
  const storyTasks = <StoryTasksSection theme={theme} issueKey={issue.key} onOpen={onOpenChild} />;
  return (
    <View
      style={{
        flex: 1,
        minHeight: 0,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface1,
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          paddingHorizontal: 14,
          paddingVertical: 10,
          borderBottomWidth: 1,
          borderBottomColor: theme.colors.border,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1, minWidth: 0 }}>
          {onBack ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={parentKey ? `Back to ${parentKey}` : "Back to the issue list"}
              onPress={onBack}
              style={({ pressed }) => ({
                flexDirection: "row",
                alignItems: "center",
                gap: 3,
                paddingVertical: 4,
                paddingRight: 6,
                opacity: pressed ? 0.7 : 1,
              })}
            >
              <Icon name="ChevronLeft" size={13} color={theme.colors.foregroundMuted} />
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{parentKey ?? "Back"}</Text>
            </Pressable>
          ) : null}
          <Text style={{ color: theme.colors.foreground, fontSize: 13, fontWeight: "600" }}>{issue.key}</Text>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }} numberOfLines={1}>
            {issue.summary}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close ticket detail"
          onPress={onClose}
          style={({ pressed }) => ({
            flexDirection: "row",
            alignItems: "center",
            gap: 4,
            paddingVertical: 4,
            paddingHorizontal: 8,
            borderRadius: 6,
            opacity: pressed ? 0.7 : 1,
          })}
        >
          <Icon name="X" size={13} color={theme.colors.foregroundMuted} />
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>Close</Text>
        </Pressable>
      </View>
      <View
        style={{ flex: 1, minHeight: 0 }}
        onLayout={(event) => {
          const measured = Math.round(event.nativeEvent.layout.width);
          if (measured > 0 && measured !== paneWidth) setPaneWidth(measured);
        }}
      >
        {paneWidth > 0 ? (
          <Body
            key={issue.key}
            theme={theme}
            issue={issue}
            starter={starter}
            estimate={estimate}
            onEstimate={onEstimate}
            onClose={onClose}
            isTwoColumn={paneWidth >= TWO_COLUMN_MIN_WIDTH_PX}
            ChildrenSection={childrenSection}
            storyTasks={storyTasks}
            storyTasksFirst={storyTasksFirst}
          />
        ) : null}
      </View>
    </View>
  );
}
