import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { TextInput } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { ISSUE_KEY_PATTERN } from "../shared/jira";
import { type LinkJob, listLinkTypesRpc, startLinkCreatedRpc } from "../shared/jira-create";

export function LinkCreatedIssues({
  theme,
  hostId,
  submissionId,
  createdCount,
  link,
  isJobRunning,
  onStarted,
}: {
  theme: PluginTheme;
  hostId: string;
  submissionId: string;
  createdCount: number;
  link: LinkJob | null;
  isJobRunning: boolean;
  onStarted(): void;
}) {
  const listLinkTypes = useRpc(listLinkTypesRpc);
  const startLinkCreated = useRpc(startLinkCreatedRpc);
  const [isExpanded, setIsExpanded] = useState(Boolean(link));
  const [targetKey, setTargetKey] = useState("");
  const [selectedTypeId, setSelectedTypeId] = useState<string | null>(null);
  const [isConfirming, setIsConfirming] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);

  useEffect(() => {
    setTargetKey("");
    setSelectedTypeId(null);
    setIsConfirming(false);
    setIsStarting(false);
    setStartError(null);
    setIsExpanded(Boolean(link));
  }, [submissionId]);

  useEffect(() => {
    if (link?.status === "running") {
      setIsExpanded(true);
      setIsConfirming(false);
    }
  }, [link?.status]);

  const linkTypesQuery = useQuery({
    queryKey: ["jira-link-types", hostId],
    queryFn: () => listLinkTypes({}),
    enabled: isExpanded,
  });

  const normalizedTarget = targetKey.trim().toUpperCase();
  const isTargetValid = ISSUE_KEY_PATTERN.test(normalizedTarget);
  const linkTypes = linkTypesQuery.data?.linkTypes ?? [];
  const selectedType = linkTypes.find((item) => item.id === selectedTypeId) ?? null;
  const canReview = isTargetValid && selectedType !== null && !isJobRunning && !isStarting;
  const canConfirm = canReview && isConfirming;

  const styles = useMemo(
    () => ({
      box: {
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface0,
        padding: 10,
        gap: 10,
      },
      headerRow: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        justifyContent: "space-between" as const,
        flexWrap: "wrap" as const,
        gap: 8,
      },
      title: { color: theme.colors.foreground, fontSize: 13, fontWeight: "600" as const },
      label: { color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "500" as const },
      body: { color: theme.colors.foreground, fontSize: 12 },
      muted: { color: theme.colors.foregroundMuted, fontSize: 12 },
      danger: { color: theme.colors.statusDanger, fontSize: 12 },
      warning: { color: theme.colors.statusWarning, fontSize: 12 },
      success: { color: theme.colors.statusSuccess, fontSize: 12 },
      input: {
        borderRadius: 6,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface1,
        color: theme.colors.foreground,
        fontSize: 13,
        paddingVertical: 7,
        paddingHorizontal: 10,
      },
      option: {
        paddingVertical: 8,
        paddingHorizontal: 10,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface1,
      },
      optionSelected: {
        borderColor: theme.colors.accent,
        backgroundColor: theme.colors.surface2,
      },
      optionText: { color: theme.colors.foreground, fontSize: 12 },
      optionTextSelected: { color: theme.colors.foreground, fontSize: 12, fontWeight: "600" as const },
      confirmBox: {
        borderRadius: 6,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface1,
        padding: 10,
        gap: 8,
      },
      statusBox: {
        borderRadius: 6,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface1,
        padding: 8,
        gap: 4,
      },
      actions: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        flexWrap: "wrap" as const,
        gap: 8,
      },
      button: {
        alignSelf: "flex-start" as const,
        paddingVertical: 6,
        paddingHorizontal: 12,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface1,
      },
      buttonText: { color: theme.colors.foreground, fontSize: 12, fontWeight: "600" as const },
      primaryButton: {
        alignSelf: "flex-start" as const,
        paddingVertical: 6,
        paddingHorizontal: 12,
        borderRadius: 6,
        backgroundColor: theme.colors.accent,
      },
      primaryButtonText: { color: theme.colors.accentForeground, fontSize: 12, fontWeight: "600" as const },
    }),
    [theme],
  );

  async function handleConfirm() {
    if (!selectedType || !isTargetValid) return;
    setStartError(null);
    setIsStarting(true);
    try {
      await startLinkCreated({
        submissionId,
        targetKey: normalizedTarget,
        linkTypeId: selectedType.id,
      });
      setIsConfirming(false);
      onStarted();
    } catch (error) {
      setStartError(error instanceof Error ? error.message : String(error));
    } finally {
      setIsStarting(false);
    }
  }

  function renderLinkStatus(currentLink: LinkJob) {
    const processedCount =
      currentLink.linkedKeys.length + currentLink.skippedKeys.length + currentLink.failures.length;
    const skippedSuffix =
      currentLink.skippedKeys.length > 0 ? ` (${currentLink.skippedKeys.length} already linked)` : "";

    return (
      <View style={styles.statusBox}>
        {currentLink.status === "running" ? (
          <Text style={styles.body}>
            Linking... ({processedCount} of {currentLink.total})
          </Text>
        ) : (
          <Text style={currentLink.failures.length === 0 ? styles.success : styles.warning}>
            Linked {currentLink.linkedKeys.length} of {currentLink.total}
            {skippedSuffix}
          </Text>
        )}
        <Text style={styles.muted}>{currentLink.label}</Text>
        {currentLink.failures.map((failure, index) => (
          <Text key={`${failure.key}-${index}`} style={styles.danger}>
            {failure.key}: {failure.error}
          </Text>
        ))}
      </View>
    );
  }

  if (!isExpanded) {
    return (
      <View style={{ gap: 8 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Link created issues"
          onPress={() => setIsExpanded(true)}
          style={({ pressed }) => [styles.button, pressed && { backgroundColor: theme.colors.surface2 }]}
        >
          <Text style={styles.buttonText}>Link created issues</Text>
        </Pressable>
        {link ? renderLinkStatus(link) : null}
      </View>
    );
  }

  return (
    <View style={styles.box}>
      <View style={styles.headerRow}>
        <Text style={styles.title}>Link created issues</Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            setIsConfirming(false);
            setIsExpanded(false);
          }}
          style={({ pressed }) => [styles.button, pressed && { backgroundColor: theme.colors.surface2 }]}
        >
          <Text style={styles.buttonText}>Hide</Text>
        </Pressable>
      </View>

      {link ? renderLinkStatus(link) : null}

      <View style={{ gap: 4 }}>
        <Text style={styles.label}>Target issue key</Text>
        <TextInput
          style={styles.input}
          value={targetKey}
          onChangeText={(value) => {
            setTargetKey(value);
            setIsConfirming(false);
            setStartError(null);
          }}
          placeholder="e.g. PROJ-123"
          placeholderTextColor={theme.colors.foregroundMuted}
          autoCapitalize="characters"
          autoCorrect={false}
        />
        {targetKey.trim().length > 0 && !isTargetValid ? (
          <Text style={styles.danger}>Enter a valid issue key such as PROJ-123.</Text>
        ) : null}
      </View>

      <View style={{ gap: 6 }}>
        <Text style={styles.label}>Relationship</Text>
        {linkTypesQuery.isPending ? (
          <Text style={styles.muted}>Loading link relationships...</Text>
        ) : linkTypesQuery.error ? (
          <View style={{ gap: 6 }}>
            <Text style={styles.danger}>{linkTypesQuery.error.message}</Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => void linkTypesQuery.refetch()}
              style={({ pressed }) => [styles.button, pressed && { backgroundColor: theme.colors.surface2 }]}
            >
              <Text style={styles.buttonText}>Retry</Text>
            </Pressable>
          </View>
        ) : linkTypes.length === 0 ? (
          <Text style={styles.muted}>No issue link types found in Jira.</Text>
        ) : (
          <View style={{ gap: 6 }}>
            {linkTypes.map((item) => {
              const isSelected = item.id === selectedTypeId;
              const optionLabel = `${normalizedTarget || "TARGET"} ${item.outward} created issue (${item.name})`;
              return (
                <Pressable
                  key={item.id}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: isSelected }}
                  accessibilityLabel={optionLabel}
                  onPress={() => {
                    setSelectedTypeId(item.id);
                    setIsConfirming(false);
                    setStartError(null);
                  }}
                  style={({ pressed }) => [
                    styles.option,
                    isSelected && styles.optionSelected,
                    pressed && { backgroundColor: theme.colors.surface2 },
                  ]}
                >
                  <Text style={isSelected ? styles.optionTextSelected : styles.optionText}>
                    {optionLabel}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        )}
      </View>

      {startError ? <Text style={styles.danger}>{startError}</Text> : null}

      {isConfirming && isTargetValid && selectedType ? (
        <View style={styles.confirmBox}>
          <Text style={styles.body}>
            {`Link ${createdCount} created ${createdCount === 1 ? "issue" : "issues"}: ${normalizedTarget} ${selectedType.outward} created issue (${selectedType.name}).`}
          </Text>
          <View style={styles.actions}>
            <Pressable
              accessibilityRole="button"
              disabled={isStarting}
              onPress={() => setIsConfirming(false)}
              style={({ pressed }) => [
                styles.button,
                (isStarting || pressed) && { opacity: isStarting ? 0.5 : 0.85 },
              ]}
            >
              <Text style={styles.buttonText}>Cancel</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={!canConfirm}
              onPress={() => void handleConfirm()}
              style={({ pressed }) => [
                styles.primaryButton,
                (!canConfirm || pressed) && { opacity: canConfirm ? 0.85 : 0.5 },
              ]}
            >
              <Text style={styles.primaryButtonText}>{isStarting ? "Linking..." : "Confirm link"}</Text>
            </Pressable>
          </View>
        </View>
      ) : (
        <View style={styles.actions}>
          <Pressable
            accessibilityRole="button"
            disabled={!canReview}
            onPress={() => {
              setStartError(null);
              setIsConfirming(true);
            }}
            style={({ pressed }) => [
              styles.primaryButton,
              (!canReview || pressed) && { opacity: canReview ? 0.85 : 0.5 },
            ]}
          >
            <Text style={styles.primaryButtonText}>Review link</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}
