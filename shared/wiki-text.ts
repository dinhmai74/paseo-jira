import type { JiraAttachment } from "./jira";

/**
 * Jira's REST v2 fields (description, comment bodies) come back as Jira wiki markup, not ADF.
 * This turns that markup into plain render blocks: no HTML, no Markdown, Hermes-safe.
 *
 * Placeholders stand in for inline markup while the line is scanned so that emitted characters
 * cannot be mistaken for markup again. Each placeholder is a private-use character followed by a
 * digit, which the markup syntax cannot produce.
 */

/** A run of words, or an image attachment placed where the author put it. */
export type InlinePart =
  | { kind: "text"; text: string }
  | { kind: "image"; attachment: JiraAttachment };

export type TextBlock =
  | { kind: "paragraph"; parts: InlinePart[] }
  | { kind: "heading"; level: number; parts: InlinePart[] }
  | { kind: "bullet"; parts: InlinePart[] }
  | { kind: "ordered"; marker: string; parts: InlinePart[] }
  | { kind: "quote"; parts: InlinePart[] }
  | { kind: "code"; language: string; text: string };

const PRIVATE_USE_START = 0xe000;

function placeholder(index: number): string {
  return String.fromCharCode(PRIVATE_USE_START + index);
}

/** Longest snippets kept, so a pathological description cannot lock the renderer. */
const MAX_TEXT_CHARS = 20000;
const MAX_CODE_CHARS = 20000;

const HEADING = /^h([1-6])\.\s*(.*)$/;
const BULLET = /^[*\-]\s+(.*)$/;
const ORDERED = /^#\s+(.*)$/;
const QUOTE_PREFIX = /^\|\s?/;
const RULE = /^-{4,}\s*$/;
const BLOCK_TAG_OPEN = /\{(code|noformat|panel|quote|color)(?::([^}]*))?\}/;
const BLOCK_TAG_CLOSE = /\{(code|noformat|panel|quote|color)\}/;

/** A run of words to render, or an image attachment found on the ticket. */
type Replacement = { text: string } | { image: JiraAttachment };

const IMAGE_EXTENSIONS = "png|jpe?g|gif|webp|bmp|svg|heic|heif|avif|tiff?|ico|jfif";

/**
 * `!file.png!` and `!file.png|width=300!`, plus the external URL form, which is never fetched.
 * A name cannot start with a space, so `Stop! Now!` and other prose stay as written.
 * Inline `{{code}}` is matched first and left for its own step, so an image inside it stays literal.
 * Only the second alternative captures a name, which is how the `{{code}}` branch is recognized.
 */
const IMAGE_REFERENCE = new RegExp(
  [
    "\\{\\{[^{}\\n]+\\}\\}",
    "!(?!\\s)((?:" +
      "https?:\\/\\/[^\\s!|]+" +
      `|[^!|\\n]+\\.(?:${IMAGE_EXTENSIONS})` +
      "|[^!|\\n]*[^!|\\s](?=\\|(?:thumbnail\\b|\\w+=))" +
      "))(?:\\|[^!\\n]*)?!",
  ].join("|"),
  "gi",
);

function percentDecoded(name: string): string {
  if (!name.includes("%")) return name;
  try {
    return decodeURIComponent(name);
  } catch {
    // Malformed escapes are not a reason to lose the name; keep it as written.
    return name;
  }
}

function attachmentOrder(attachment: JiraAttachment): number {
  const id = Number(attachment.id);
  return Number.isFinite(id) ? id : -1;
}

function newestAttachment(candidates: readonly JiraAttachment[]): JiraAttachment | null {
  let newest: JiraAttachment | null = null;
  for (const attachment of candidates) {
    if (!newest || attachmentOrder(attachment) > attachmentOrder(newest)) newest = attachment;
  }
  return newest;
}

function imagesNamed(name: string, attachments: readonly JiraAttachment[]): JiraAttachment[] {
  return attachments.filter(
    (attachment) => attachment.mimeType.startsWith("image/") && attachment.filename === name,
  );
}

/**
 * The image attachment a wiki reference points at, or null when it points at nothing on the ticket.
 * Wiki markup names a filename only, so a repeated filename resolves to the newest upload, which
 * Jira's increasing ids order. A reference can never form a URL or a path here.
 */
export function findImageAttachment(
  name: string,
  attachments: readonly JiraAttachment[],
): JiraAttachment | null {
  const exact = newestAttachment(imagesNamed(name, attachments));
  if (exact) return exact;
  // Jira may percent-encode a space, so the decoded name is tried only when nothing matches as written.
  const decoded = percentDecoded(name);
  return decoded === name ? null : newestAttachment(imagesNamed(decoded, attachments));
}

function replaceInline(line: string, out: Replacement[], attachments: readonly JiraAttachment[]): string {
  let result = line.replace(IMAGE_REFERENCE, (match: string, name: string | undefined) => {
    // The `{{...}}` branch has no name group and resolves in its own step below.
    if (!name) return match;
    const attachment = findImageAttachment(name, attachments);
    out.push(attachment ? { image: attachment } : { text: name });
    return placeholder(out.length - 1);
  });
  result = result.replace(/\[~accountid:[^\]]+\]/g, () => {
    out.push({ text: "@someone" });
    return placeholder(out.length - 1);
  });
  // `[text|url]` and `[url]`. The alias form is checked first so the pipe is never treated as text.
  result = result.replace(/\[([^\]|\n]+)\|([^\]\n]+)\]/g, (_match, label: string, href: string) => {
    out.push({ text: `${label} (${href})` });
    return placeholder(out.length - 1);
  });
  result = result.replace(/\[([^\]\n|]+)\]/g, (_match, href: string) => {
    out.push({ text: href });
    return placeholder(out.length - 1);
  });
  // Bold and italic. The markers need a word character just inside them so `* list` and a lone
  // `*` stay literal, which is the common false positive in Jira text.
  result = result.replace(/(^|[^\w*])\*([^*\n]*\S[^*\n]*)\*(?!\w)/g, (_match, before: string, body: string) => {
    out.push({ text: body });
    return `${before}${placeholder(out.length - 1)}`;
  });
  result = result.replace(/(^|[^\w])_([^_\n]*\S[^_\n]*)_(?!\w)/g, (_match, before: string, body: string) => {
    out.push({ text: body });
    return `${before}${placeholder(out.length - 1)}`;
  });
  result = result.replace(/\?\?([^?\n]+)\?\?/g, (_match, body: string) => {
    out.push({ text: body });
    return placeholder(out.length - 1);
  });
  result = result.replace(/\+([^+\n]*\S[^+\n]*)\+/g, (_match, body: string) => {
    out.push({ text: body });
    return placeholder(out.length - 1);
  });
  // `{{code}}` and `-deleted-` resolve last because their markers are the most ambiguous.
  result = result.replace(/\{\{([^}\n]+)\}\}/g, (_match, body: string) => {
    out.push({ text: body });
    return placeholder(out.length - 1);
  });
  result = result.replace(/(^|[^\w])-([^-\n]*\S[^-\n]*)-(?!\w)/g, (_match, before: string, body: string) => {
    out.push({ text: body });
    return `${before}${placeholder(out.length - 1)}`;
  });
  // Subscript and superscript resolve last, so `H~2~O` and `2^10^` keep their reading order.
  result = result.replace(/~([^~\s][^~\n]*)~/g, (_match, body: string) => {
    out.push({ text: body });
    return placeholder(out.length - 1);
  });
  result = result.replace(/\^([^\s^][^\n]*?)\^/g, (_match, body: string) => {
    out.push({ text: body });
    return placeholder(out.length - 1);
  });
  return result;
}

function resolvePlaceholders(text: string, replacements: Replacement[]): string {
  let result = text;
  // Newest first: a later replacement can only contain the placeholder of an earlier one, so one
  // pass resolves nested markup such as bold text holding a link or an image.
  for (let index = replacements.length - 1; index >= 0; index -= 1) {
    const replacement = replacements[index];
    if ("image" in replacement) continue;
    result = result.split(placeholder(index)).join(replacement.text);
  }
  return result;
}

function inlineParts(line: string, attachments: readonly JiraAttachment[]): InlinePart[] {
  const replacements: Replacement[] = [];
  const resolved = resolvePlaceholders(replaceInline(line, replacements, attachments), replacements);
  const parts: InlinePart[] = [];
  let words = "";
  const flush = () => {
    const text = words.trim();
    if (text) parts.push({ kind: "text", text });
    words = "";
  };
  for (const character of resolved) {
    const slot = character.charCodeAt(0) - PRIVATE_USE_START;
    const replacement = slot >= 0 && slot < replacements.length ? replacements[slot] : undefined;
    if (replacement && "image" in replacement) {
      flush();
      parts.push({ kind: "image", attachment: replacement.image });
    } else {
      words += character;
    }
  }
  flush();
  return parts;
}

function isBlank(line: string): boolean {
  return line.trim().length === 0;
}

function isBlockMatch(line: string): boolean {
  return HEADING.test(line) || BULLET.test(line) || ORDERED.test(line) || QUOTE_PREFIX.test(line) || RULE.test(line);
}

/**
 * Converts Jira wiki markup into render blocks. Unknown constructs fall through as paragraph text,
 * so malformed input degrades to readable words rather than disappearing.
 */
export function parseWikiMarkup(
  markup: string,
  attachments: readonly JiraAttachment[],
): TextBlock[] {
  const source = markup.length > MAX_TEXT_CHARS ? markup.slice(0, MAX_TEXT_CHARS) : markup;
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks: TextBlock[] = [];
  let paragraph: string[] = [];

  const flushParagraph = () => {
    if (paragraph.length === 0) return;
    blocks.push({ kind: "paragraph", parts: inlineParts(paragraph.join(" "), attachments) });
    paragraph = [];
  };

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];

    if (isBlank(line)) {
      flushParagraph();
      continue;
    }

    const blockOpen = line.match(BLOCK_TAG_OPEN);
    if (blockOpen) {
      const tag = blockOpen[1];
      const language = (blockOpen[2] ?? "").trim();
      const body: string[] = [];
      const rest = line.slice(line.indexOf(blockOpen[0]) + blockOpen[0].length);
      // The close tag may sit on the opening line, which happens with one-line {noformat} snippets.
      const inlineCloseIndex = rest.search(BLOCK_TAG_CLOSE);
      if (inlineCloseIndex >= 0) {
        body.push(rest.slice(0, inlineCloseIndex));
        index = index;
      } else {
        if (rest.trim()) body.push(rest);
        for (index += 1; index < lines.length; index += 1) {
          if (BLOCK_TAG_CLOSE.test(lines[index])) break;
          body.push(lines[index]);
        }
      }
      flushParagraph();
      const joined = body.join("\n");
      const capped = joined.length > MAX_CODE_CHARS ? joined.slice(0, MAX_CODE_CHARS) : joined;
      if (tag === "code" || tag === "noformat") {
        blocks.push({ kind: "code", language, text: capped });
      } else {
        // panel, quote and color carry prose, so they render as a quote rather than raw markup.
        if (capped.trim()) blocks.push({ kind: "quote", parts: inlineParts(capped, attachments) });
      }
      continue;
    }

    if (RULE.test(line)) {
      flushParagraph();
      continue;
    }

    const heading = line.match(HEADING);
    if (heading) {
      flushParagraph();
      blocks.push({ kind: "heading", level: Number(heading[1]), parts: inlineParts(heading[2], attachments) });
      continue;
    }

    const bullet = line.match(BULLET);
    if (bullet) {
      flushParagraph();
      blocks.push({ kind: "bullet", parts: inlineParts(bullet[1], attachments) });
      continue;
    }

    const ordered = line.match(ORDERED);
    if (ordered) {
      flushParagraph();
      blocks.push({ kind: "ordered", marker: "#", parts: inlineParts(ordered[1], attachments) });
      continue;
    }

    if (QUOTE_PREFIX.test(line)) {
      flushParagraph();
      blocks.push({ kind: "quote", parts: inlineParts(line.replace(QUOTE_PREFIX, ""), attachments) });
      continue;
    }

    // A line that opens like a block ends the pending paragraph, so a missing blank line still breaks.
    if (isBlockMatch(line)) flushParagraph();
    paragraph.push(line);
  }

  flushParagraph();
  return blocks;
}

/** Formats a byte count the way a file listing does. */
export function formatFileSize(sizeBytes: number): string {
  if (!Number.isFinite(sizeBytes) || sizeBytes < 0) return "";
  if (sizeBytes < 1024) return `${Math.round(sizeBytes)} B`;
  if (sizeBytes < 1024 * 1024) return `${Math.round(sizeBytes / 1024)} KB`;
  return `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`;
}
