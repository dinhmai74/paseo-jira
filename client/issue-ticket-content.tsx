import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { ExternalLink } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Image, Pressable, Text, View } from "react-native";
import { getAttachmentImageRpc, getIssueDetailRpc, type JiraAttachment, type JiraIssue, type JiraIssueDetail } from "../shared/jira";
import { formatFileSize, parseWikiMarkup, type TextBlock } from "../shared/wiki-text";
import { formatRelativeTime } from "../shared/relative-time";

const COMMENT_PREVIEW_LIMIT = 3;

/** Renders the blocks `parseWikiMarkup` produces. Text only: no HTML and no Markdown. */
function WikiBlocks({ theme, markup, dimmed }: { theme: PluginTheme; markup: string; dimmed?: boolean }) {
  const blocks = useMemo(() => parseWikiMarkup(markup), [markup]);
  const body = { color: dimmed ? theme.colors.foregroundMuted : theme.colors.foreground, fontSize: 13, lineHeight: 20 };
  if (blocks.length === 0) {
    return <Text style={{ ...body, color: theme.colors.foregroundMuted }}>No description provided.</Text>;
  }
  return (
    <View style={{ gap: 6 }}>
      {blocks.map((block: TextBlock, index) => {
        switch (block.kind) {
          case "heading":
            return (
              <Text
                key={index}
                style={{
                  color: theme.colors.foreground,
                  fontSize: block.level <= 2 ? 15 : 14,
                  fontWeight: "600",
                  marginTop: index === 0 ? 0 : 4,
                }}
              >
                {block.text}
              </Text>
            );
          case "bullet":
            return (
              <View key={index} style={{ flexDirection: "row", gap: 6, paddingLeft: 2 }}>
                <Text style={body}>·</Text>
                <Text style={{ ...body, flex: 1 }}>{block.text}</Text>
              </View>
            );
          case "ordered":
            return (
              <View key={index} style={{ flexDirection: "row", gap: 6, paddingLeft: 2 }}>
                <Text style={body}>{block.marker}</Text>
                <Text style={{ ...body, flex: 1 }}>{block.text}</Text>
              </View>
            );
          case "quote":
            return (
              <View
                key={index}
                style={{
                  borderLeftWidth: 2,
                  borderLeftColor: theme.colors.border,
                  paddingLeft: 8,
                }}
              >
                <Text style={{ ...body, color: theme.colors.foregroundMuted }}>{block.text}</Text>
              </View>
            );
          case "code":
            return (
              <View
                key={index}
                style={{
                  padding: 8,
                  borderRadius: 6,
                  backgroundColor: theme.colors.surface2,
                }}
              >
                <Text style={{ color: theme.colors.foreground, fontSize: 12, fontFamily: "monospace" }}>
                  {block.text}
                </Text>
              </View>
            );
          default:
            return (
              <Text key={index} style={body}>
                {block.text}
              </Text>
            );
        }
      })}
    </View>
  );
}

const THUMBNAIL_SIZE_PX = 96;

/**
 * One attachment image. The bytes come through the daemon because Jira refuses unauthenticated
 * attachment requests, which is why a plain Image URL cannot be used here.
 */
function AttachmentThumbnail({ theme, attachment }: { theme: PluginTheme; attachment: JiraAttachment }) {
  const getAttachmentImage = useRpc(getAttachmentImageRpc);
  const [wantsFull, setWantsFull] = useState(false);
  const image = useQuery({
    queryKey: ["attachment-image", attachment.contentPath],
    queryFn: () => getAttachmentImage({ contentPath: attachment.contentPath }),
    enabled: Boolean(attachment.contentPath),
    // The bytes of a given attachment never change, so a reopened ticket costs nothing.
    staleTime: Infinity,
    retry: false,
  });
  const caption = { color: theme.colors.foregroundMuted, fontSize: 11 };

  if (!attachment.contentPath) {
    return <Text style={caption}>{attachment.filename} (no content)</Text>;
  }
  if (image.isPending) return <Text style={caption}>{attachment.filename} loading…</Text>;
  if (image.error) {
    return (
      <Text style={{ color: theme.colors.statusDanger, fontSize: 11 }}>
        {attachment.filename}: {image.error.message}
      </Text>
    );
  }
  const source = { uri: `data:${image.data.mimeType};base64,${image.data.base64}` };
  return (
    <Pressable
      accessibilityRole="imagebutton"
      accessibilityLabel={`${attachment.filename}. ${wantsFull ? "Show smaller" : "Show larger"}`}
      onPress={() => setWantsFull((full) => !full)}
      style={{ gap: 4 }}
    >
      <Image
        source={source}
        resizeMode="contain"
        accessibilityLabel={attachment.filename}
        style={
          // Percentage width with a fixed height keeps a large screenshot inside the narrow dialog card.
          wantsFull
            ? { alignSelf: "stretch", width: "100%", height: 280, borderRadius: 6 }
            : { width: THUMBNAIL_SIZE_PX, height: THUMBNAIL_SIZE_PX, borderRadius: 6 }
        }
      />
      <Text style={caption}>{attachment.filename}</Text>
    </Pressable>
  );
}

function MetaLine({ theme, label, children }: { theme: PluginTheme; label: string; children: React.ReactNode }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 22 }}>
      <Text style={{ width: 84, color: theme.colors.foregroundMuted, fontSize: 12 }}>{label}</Text>
      <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>{children}</View>
    </View>
  );
}

function SectionHeading({ theme, children }: { theme: PluginTheme; children: React.ReactNode }) {
  return (
    <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "600", letterSpacing: 0.5 }}>
      {children}
    </Text>
  );
}

/**
 * The ticket body: description, comments, reporter and attachments.
 *
 * Split into its own component so the detail modal can show layout and worktree controls
 * immediately while this query resolves, and so a failure here never blocks starting work.
 */
export function IssueTicketContent({
  theme,
  issue,
  showAllComments,
  onToggleComments,
}: {
  theme: PluginTheme;
  issue: JiraIssue;
  showAllComments: boolean;
  onToggleComments(): void;
}) {
  const getIssueDetail = useRpc(getIssueDetailRpc);
  const detail = useQuery({
    queryKey: ["issue-detail", issue.key],
    queryFn: () => getIssueDetail({ key: issue.key }),
  });
  const mutedText = { color: theme.colors.foregroundMuted, fontSize: 12 };

  if (detail.isPending) {
    return <Text style={mutedText}>Loading ticket…</Text>;
  }
  if (detail.error) {
    return <Text style={{ color: theme.colors.statusDanger, fontSize: 12 }}>{detail.error.message}</Text>;
  }

  const data: JiraIssueDetail = detail.data;
  const visibleComments = showAllComments ? data.comments : data.comments.slice(0, COMMENT_PREVIEW_LIMIT);
  const hiddenCount = data.comments.length - visibleComments.length;

  return (
    <View style={{ gap: 12 }}>
      <View style={{ gap: 6 }}>
        <MetaLine theme={theme} label="Reporter">
          <Text style={{ color: theme.colors.foreground, fontSize: 13 }}>{data.reporterName ?? "Unknown"}</Text>
        </MetaLine>
        {data.attachments.length > 0 ? (
          <MetaLine theme={theme} label="Attachments">
            <Text style={{ color: theme.colors.foreground, fontSize: 12 }}>
              {data.attachments
                .filter((attachment) => !attachment.mimeType.startsWith("image/"))
                .map(({ id, filename, sizeBytes }) => `${filename} (${formatFileSize(sizeBytes)})`)
                .join(", ") || `${data.attachments.length} image${data.attachments.length === 1 ? "" : "s"}`}
            </Text>
          </MetaLine>
        ) : null}
        {data.attachments
          .filter((attachment) => attachment.mimeType.startsWith("image/"))
          .map((attachment) => (
            <AttachmentThumbnail key={attachment.id} theme={theme} attachment={attachment} />
          ))}
      </View>

      <SectionHeading theme={theme}>DESCRIPTION</SectionHeading>
      <WikiBlocks theme={theme} markup={data.description} />

      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <SectionHeading theme={theme}>COMMENTS {data.comments.length > 0 ? `(${data.comments.length})` : ""}</SectionHeading>
        {data.comments.length > COMMENT_PREVIEW_LIMIT ? (
          <Text
            accessibilityRole="button"
            onPress={onToggleComments}
            style={{ color: theme.colors.accent, fontSize: 12, fontWeight: "600" }}
          >
            {showAllComments ? "Show less" : `Show all ${data.comments.length}`}
          </Text>
        ) : null}
      </View>
      {data.comments.length === 0 ? <Text style={mutedText}>No comments.</Text> : null}
      {visibleComments.map((comment) => (
        <View
          key={comment.id}
          style={{
            gap: 4,
            paddingTop: 8,
            borderTopWidth: 1,
            borderTopColor: theme.colors.border,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "600" }}>{comment.authorName}</Text>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
              {comment.createdAt ? formatRelativeTime({ isoDate: comment.createdAt, nowMs: Date.now() }) : ""}
            </Text>
          </View>
          <WikiBlocks theme={theme} markup={comment.body} dimmed />
        </View>
      ))}
      {hiddenCount > 0 ? (
        <Text accessibilityRole="button" onPress={onToggleComments} style={{ color: theme.colors.accent, fontSize: 12 }}>
          Show {hiddenCount} more
        </Text>
      ) : null}
      <ExternalLink href={issue.url}>Open in Jira</ExternalLink>
    </View>
  );
}
