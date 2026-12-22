import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { Icon, Modal, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import {
  getIssueStatusRpc,
  type JiraIssue,
  type JiraTransition,
  type StatusCategory,
  transitionIssueRpc,
} from "../shared/jira";
import { getStatusColor, STATUS_CATEGORY_ICONS, StatusBadge } from "./issue-visuals";

const TRANSITION_LIST_MAX_HEIGHT_PX = 320;

export interface MovedStatus {
  status: string;
  statusCategory: StatusCategory;
}

interface UseIssueStatusTransitionsParams {
  issueKey: string;
  onMoved(moved: MovedStatus): void;
  onSettled?(): void;
}

/**
 * Reads the transitions Jira offers for one issue and performs them. Shared by the workspace header
 * popover, the list rows and the detail modal so they cannot drift apart.
 */
export function useIssueStatusTransitions({ issueKey, onMoved, onSettled }: UseIssueStatusTransitionsParams) {
  const getIssueStatus = useRpc(getIssueStatusRpc);
  const transitionIssue = useRpc(transitionIssueRpc);
  const queryClient = useQueryClient();
  const issueStatus = useQuery({
    queryKey: ["issue-status", issueKey],
    queryFn: () => getIssueStatus({ key: issueKey }),
  });
  const transition = useMutation({
    mutationFn: (option: JiraTransition) => transitionIssue({ key: issueKey, transitionId: option.id }),
    onSuccess: (_, option) => {
      onMoved({ status: option.toStatus, statusCategory: option.toStatusCategory });
      void queryClient.invalidateQueries({ queryKey: ["issue-status", issueKey] });
      void queryClient.invalidateQueries({ queryKey: ["issues"] });
      onSettled?.();
    },
  });
  // Jira can offer several transitions into one status; one row per target status is enough.
  const transitions = (issueStatus.data?.transitions ?? []).filter(
    (option, index, all) => all.findIndex(({ toStatus }) => toStatus === option.toStatus) === index,
  );
  return {
    issueStatus,
    transitions,
    move: transition.mutate,
    isMoving: transition.isPending,
    moveError: transition.error,
  };
}

interface TransitionRowProps {
  theme: PluginTheme;
  issueKey: string;
  option: JiraTransition;
  disabled: boolean;
  onPress(option: JiraTransition): void;
}

function TransitionRow({ theme, issueKey, option, disabled, onPress }: TransitionRowProps) {
  const [isHovered, setIsHovered] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Move ${issueKey} to ${option.toStatus}`}
      disabled={disabled}
      onPress={() => onPress(option)}
      onHoverIn={() => setIsHovered(true)}
      onHoverOut={() => setIsHovered(false)}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        paddingVertical: 6,
        paddingHorizontal: 8,
        borderRadius: 6,
        backgroundColor: pressed || isHovered ? theme.colors.surface2 : "transparent",
        opacity: disabled ? 0.5 : 1,
      })}
    >
      <Icon
        name={STATUS_CATEGORY_ICONS[option.toStatusCategory]}
        size={14}
        color={getStatusColor({ theme, category: option.toStatusCategory })}
      />
      <Text style={{ flex: 1, color: theme.colors.foreground, fontSize: 13 }} numberOfLines={1}>
        {option.toStatus}
      </Text>
    </Pressable>
  );
}

export interface IssueTransitionListProps {
  theme: PluginTheme;
  issueKey: string;
  transitions: JiraTransition[];
  isLoading: boolean;
  loadError: Error | null;
  isMoving: boolean;
  moveError: Error | null;
  onSelect(option: JiraTransition): void;
}

/** The "MOVE TO" list, with its own loading, empty and error states. */
export function IssueTransitionList({
  theme,
  issueKey,
  transitions,
  isLoading,
  loadError,
  isMoving,
  moveError,
  onSelect,
}: IssueTransitionListProps) {
  const mutedText = { color: theme.colors.foregroundMuted, fontSize: 12 };
  if (loadError) return <Text style={{ color: theme.colors.statusDanger, fontSize: 12 }}>{loadError.message}</Text>;
  if (isLoading) return <Text style={mutedText}>Loading transitions…</Text>;
  return (
    <View style={{ gap: 4 }}>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "600", letterSpacing: 0.5 }}>
        MOVE TO
      </Text>
      {transitions.length === 0 ? <Text style={mutedText}>No transitions available.</Text> : null}
      <ScrollView style={{ maxHeight: TRANSITION_LIST_MAX_HEIGHT_PX }}>
        {transitions.map((option) => (
          <TransitionRow
            key={option.id}
            theme={theme}
            issueKey={issueKey}
            option={option}
            disabled={isMoving}
            onPress={onSelect}
          />
        ))}
      </ScrollView>
      {isMoving ? <Text style={mutedText}>Moving…</Text> : null}
      {moveError ? <Text style={{ color: theme.colors.statusDanger, fontSize: 12 }}>{moveError.message}</Text> : null}
    </View>
  );
}

interface StatusTransitionModalProps {
  theme: PluginTheme;
  issue: JiraIssue | null;
  onClose(): void;
}

/** Moves a ticket from a list row, without opening its full detail sheet. */
export function StatusTransitionModal({ theme, issue, onClose }: StatusTransitionModalProps) {
  return (
    <Modal title={issue ? `Move ${issue.key}` : "Move issue"} open={Boolean(issue)} onOpenChange={(open) => !open && onClose()}>
      <Modal.Content>
        {issue ? <StatusTransitionBody theme={theme} issue={issue} onClose={onClose} /> : null}
      </Modal.Content>
    </Modal>
  );
}

function StatusTransitionBody({ theme, issue, onClose }: { theme: PluginTheme; issue: JiraIssue; onClose(): void }) {
  const toast = useToast();
  const current = useIssueStatusTransitions({
    issueKey: issue.key,
    onMoved: ({ status }) => toast.show(`Moved ${issue.key} to ${status}`, { variant: "success" }),
    onSettled: onClose,
  });
  return (
    <View style={{ gap: 12 }}>
      <View style={{ gap: 6 }}>
        <Text style={{ color: theme.colors.foreground, fontSize: 15, fontWeight: "600" }} numberOfLines={2}>
          {issue.summary}
        </Text>
        <StatusBadge
          theme={theme}
          status={current.issueStatus.data?.status ?? issue.status}
          category={current.issueStatus.data?.statusCategory ?? issue.statusCategory}
        />
      </View>
      <View style={{ height: 1, backgroundColor: theme.colors.border }} />
      <IssueTransitionList
        theme={theme}
        issueKey={issue.key}
        transitions={current.transitions}
        isLoading={current.issueStatus.isPending}
        loadError={current.issueStatus.error}
        isMoving={current.isMoving}
        moveError={current.moveError}
        onSelect={current.move}
      />
    </View>
  );
}
