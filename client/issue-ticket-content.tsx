import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { ExternalLink } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Image, Pressable, Text, View, type StyleProp, type TextStyle } from "react-native";
import { getAttachmentImageRpc, getIssueDetailRpc, type JiraAttachment, type JiraIssue, type JiraIssueDetail } from "../shared/jira";
import { formatFileSize, parseWikiMarkup, type InlinePart, type TextBlock } from "../shared/wiki-text";
import { formatRelativeTime } from "../shared/relative-time";

const COMMENT_PREVIEW_LIMIT = 3;

/**
 * Draws one line's parts in reading order: text runs as `Text`, images as thumbnails between them.
 * Images never sit inside `Text`, so a line holding one becomes a wrapping row, and each text run
 * may shrink, which keeps a long sentence from pushing the image out of a narrow card.
 */
function InlineContent({
  theme,
  parts,
  style,
}: {
  theme: PluginTheme;
  parts: InlinePart[];
  style: StyleProp<TextStyle>;
}) {
  const hasImage = parts.some((part) => part.kind === "image");
  if (!hasImage) {
    return <Text style={style}>{parts.filter((part) => part.kind === "text").map((part) => part.text).join(" ")}</Text>;
  }
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
      {parts.map((part, index) =>
        part.kind === "image" ? (
          <AttachmentThumbnail key={index} theme={theme} attachment={part.attachment} startsFull />
        ) : (
          <Text key={index} style={[style, { flexShrink: 1 }]}>
            {part.text}
          </Text>
        ),
      )}
    </View>
  );
}

/** Renders the blocks `parseWikiMarkup` produces. Text only: no HTML and no Markdown. */
function WikiBlocks({
  theme,
  markup,
  attachments,
  dimmed,
}: {
  theme: PluginTheme;
  markup: string;
  attachments: readonly JiraAttachment[];
  dimmed?: boolean;
}) {
  const blocks = useMemo(() => parseWikiMarkup(markup, attachments), [markup, attachments]);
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
              <InlineContent
                key={index}
                theme={theme}
                parts={block.parts}
                style={{
                  color: theme.colors.foreground,
                  fontSize: block.level <= 2 ? 15 : 14,
                  fontWeight: "600",
                  marginTop: index === 0 ? 0 : 4,
                }}
              />
            );
          case "bullet":
            return (
              <View key={index} style={{ flexDirection: "row", gap: 6, paddingLeft: 2 }}>
                <Text style={body}>·</Text>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <InlineContent theme={theme} parts={block.parts} style={body} />
                </View>
              </View>
            );
          case "ordered":
            return (
              <View key={index} style={{ flexDirection: "row", gap: 6, paddingLeft: 2 }}>
                <Text style={body}>{block.marker}</Text>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <InlineContent theme={theme} parts={block.parts} style={body} />
                </View>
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
                <InlineContent
                  theme={theme}
                  parts={block.parts}
                  style={{ ...body, color: theme.colors.foregroundMuted }}
                />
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
            return <InlineContent key={index} theme={theme} parts={block.parts} style={body} />;
        }
      })}
    </View>
  );
}

const THUMBNAIL_SIZE_PX = 96;

/** Natural size of an encoded image. The web host answers only through the callback form. */
function measureImage(uri: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    Image.getSize(
      uri,
      (width, height) => {
        if (width > 0 && height > 0) resolve({ width, height });
        else reject(new Error("The image has no size"));
      },
      (error: unknown) => reject(error instanceof Error ? error : new Error("The image could not be measured")),
    );
  });
}

/**
 * One attachment image. The bytes come through the daemon because Jira refuses unauthenticated
 * attachment requests, which is why a plain Image URL cannot be used here.
 *
 * `startsFull` opens it at its own aspect ratio, bounded by the available width, which keeps it
 * inside both a full-width pane and the narrow dialog. Pressing toggles back to a thumbnail.
 */
function AttachmentThumbnail({
  theme,
  attachment,
  startsFull,
}: {
  theme: PluginTheme;
  attachment: JiraAttachment;
  startsFull?: boolean;
}) {
  const getAttachmentImage = useRpc(getAttachmentImageRpc);
  const [wantsFull, setWantsFull] = useState(Boolean(startsFull));
  const image = useQuery({
    queryKey: ["attachment-image", attachment.contentPath],
    queryFn: () => getAttachmentImage({ contentPath: attachment.contentPath }),
    enabled: Boolean(attachment.contentPath),
    // The bytes of a given attachment never change, so a reopened ticket costs nothing.
    staleTime: Infinity,
    retry: false,
  });
  const source = image.data ? { uri: `data:${image.data.mimeType};base64,${image.data.base64}` } : null;
  // Measured only while shown large: a 96 px thumbnail does not need it.
  const size = useQuery({
    queryKey: ["attachment-image-size", attachment.contentPath],
    queryFn: () => measureImage(source?.uri ?? ""),
    enabled: Boolean(source) && wantsFull,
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
  if (!source) return null;
  const natural = wantsFull ? size.data : undefined;
  return (
    <Pressable
      accessibilityRole="imagebutton"
      accessibilityLabel={`${attachment.filename}. ${wantsFull ? "Show smaller" : "Show larger"}`}
      onPress={() => setWantsFull((full) => !full)}
      style={natural ? { width: "100%", maxWidth: natural.width, gap: 4 } : { width: THUMBNAIL_SIZE_PX, gap: 4 }}
    >
      <Image
        source={source}
        resizeMode="contain"
        accessibilityLabel={attachment.filename}
        style={
          // A percentage width resolves against the pressable, so a large screenshot stays inside
          // the narrow dialog card while keeping its own aspect ratio.
          natural
            ? { width: "100%", aspectRatio: natural.width / natural.height, borderRadius: 6 }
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
      <WikiBlocks theme={theme} markup={data.description} attachments={data.attachments} />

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
          <WikiBlocks theme={theme} markup={comment.body} attachments={data.attachments} dimmed />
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
