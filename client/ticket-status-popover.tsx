import { type PluginButtonContentProps } from "@getpaseo/plugin/client";
import { ExternalLink } from "@getpaseo/plugin/client/ui";
import { Text, View } from "react-native";
import { StatusBadge } from "./issue-visuals";
import { IssueTransitionList, useIssueStatusTransitions } from "./issue-transitions";

const POPOVER_WIDTH_PX = 280;

type TicketStatusPopoverProps = PluginButtonContentProps & { issueKey: string; onMoved(status: string): void };

export function TicketStatusPopover({ theme, issueKey, close, onMoved }: TicketStatusPopoverProps) {
  const current = useIssueStatusTransitions({
    issueKey,
    onMoved: ({ status }) => onMoved(status),
    onSettled: close,
  });
  const containerStyle = { width: POPOVER_WIDTH_PX, padding: 12, gap: 10 };

  if (current.issueStatus.isPending) {
    return (
      <View style={containerStyle}>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>Loading {issueKey}…</Text>
      </View>
    );
  }
  if (current.issueStatus.error) {
    return (
      <View style={containerStyle}>
        <Text style={{ color: theme.colors.statusDanger, fontSize: 12 }}>{current.issueStatus.error.message}</Text>
      </View>
    );
  }

  const { url, status, statusCategory } = current.issueStatus.data;
  return (
    <View style={containerStyle}>
      <View style={{ gap: 6 }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <Text style={{ color: theme.colors.foreground, fontSize: 14, fontWeight: "600" }}>{issueKey}</Text>
          <ExternalLink href={url}>Open in Jira</ExternalLink>
        </View>
        <StatusBadge theme={theme} status={status} category={statusCategory} />
      </View>
      <View style={{ height: 1, backgroundColor: theme.colors.border }} />
      <IssueTransitionList
        theme={theme}
        issueKey={issueKey}
        transitions={current.transitions}
        isLoading={false}
        loadError={null}
        isMoving={current.isMoving}
        moveError={current.moveError}
        onSelect={current.move}
      />
    </View>
  );
}
