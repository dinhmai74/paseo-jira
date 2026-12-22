/**
 * Jira's REST v2 fields (description, comment bodies) come back as Jira wiki markup, not ADF.
 * This turns that markup into plain render blocks: no HTML, no Markdown, Hermes-safe.
 *
 * Placeholders stand in for inline markup while the line is scanned so that emitted characters
 * cannot be mistaken for markup again. Each placeholder is a private-use character followed by a
 * digit, which the markup syntax cannot produce.
 */

export type TextBlock =
  | { kind: "paragraph"; text: string }
  | { kind: "heading"; level: number; text: string }
  | { kind: "bullet"; text: string }
  | { kind: "ordered"; marker: string; text: string }
  | { kind: "quote"; text: string }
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

interface Replacement {
  text: string;
  raw: string;
}

function replaceInline(line: string, out: Replacement[]): string {
  let result = line.replace(/!([^!\n|]+)(?:\|[^!\n]*)?!/g, (_match, url: string) => {
    out.push({ text: "[image]", raw: _match });
    return placeholder(out.length - 1);
  });
  result = result.replace(/\[~accountid:[^\]]+\]/g, () => {
    out.push({ text: "@someone", raw: "@someone" });
    return placeholder(out.length - 1);
  });
  // `[text|url]` and `[url]`. The alias form is checked first so the pipe is never treated as text.
  result = result.replace(/\[([^\]|\n]+)\|([^\]\n]+)\]/g, (_match, label: string, href: string) => {
    out.push({ text: `${label} (${href})`, raw: _match });
    return placeholder(out.length - 1);
  });
  result = result.replace(/\[([^\]\n|]+)\]/g, (_match, href: string) => {
    out.push({ text: href, raw: _match });
    return placeholder(out.length - 1);
  });
  // Bold and italic. The markers need a word character just inside them so `* list` and a lone
  // `*` stay literal, which is the common false positive in Jira text.
  result = result.replace(/(^|[^\w*])\*([^*\n]*\S[^*\n]*)\*(?!\w)/g, (_match, before: string, body: string) => {
    out.push({ text: body, raw: body });
    return `${before}${placeholder(out.length - 1)}`;
  });
  result = result.replace(/(^|[^\w])_([^_\n]*\S[^_\n]*)_(?!\w)/g, (_match, before: string, body: string) => {
    out.push({ text: body, raw: body });
    return `${before}${placeholder(out.length - 1)}`;
  });
  result = result.replace(/\?\?([^?\n]+)\?\?/g, (_match, body: string) => {
    out.push({ text: body, raw: body });
    return placeholder(out.length - 1);
  });
  result = result.replace(/\+([^+\n]*\S[^+\n]*)\+/g, (_match, body: string) => {
    out.push({ text: body, raw: body });
    return placeholder(out.length - 1);
  });
  // `{{code}}` and `-deleted-` resolve last because their markers are the most ambiguous.
  result = result.replace(/\{\{([^}\n]+)\}\}/g, (_match, body: string) => {
    out.push({ text: body, raw: body });
    return placeholder(out.length - 1);
  });
  result = result.replace(/(^|[^\w])-([^-\n]*\S[^-\n]*)-(?!\w)/g, (_match, before: string, body: string) => {
    out.push({ text: body, raw: body });
    return `${before}${placeholder(out.length - 1)}`;
  });
  // Subscript and superscript resolve last, so `H~2~O` and `2^10^` keep their reading order.
  result = result.replace(/~([^~\s][^~\n]*)~/g, (_match, body: string) => {
    out.push({ text: body, raw: body });
    return placeholder(out.length - 1);
  });
  result = result.replace(/\^([^\s^][^\n]*?)\^/g, (_match, body: string) => {
    out.push({ text: body, raw: body });
    return placeholder(out.length - 1);
  });
  return result;
}

function resolvePlaceholders(text: string, replacements: Replacement[]): string {
  let result = text;
  // Placeholders are single characters, so a plain scan is enough and cannot re-replace its own output.
  for (let index = 0; index < replacements.length; index += 1) {
    result = result.split(placeholder(index)).join(replacements[index].text);
  }
  return result.trim();
}

function inlineText(line: string): string {
  const replacements: Replacement[] = [];
  return resolvePlaceholders(replaceInline(line, replacements), replacements);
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
export function parseWikiMarkup(markup: string): TextBlock[] {
  const source = markup.length > MAX_TEXT_CHARS ? markup.slice(0, MAX_TEXT_CHARS) : markup;
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks: TextBlock[] = [];
  let paragraph: string[] = [];

  const flushParagraph = () => {
    if (paragraph.length === 0) return;
    blocks.push({ kind: "paragraph", text: inlineText(paragraph.join(" ")) });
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
        if (capped.trim()) blocks.push({ kind: "quote", text: inlineText(capped) });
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
      blocks.push({ kind: "heading", level: Number(heading[1]), text: inlineText(heading[2]) });
      continue;
    }

    const bullet = line.match(BULLET);
    if (bullet) {
      flushParagraph();
      blocks.push({ kind: "bullet", text: inlineText(bullet[1]) });
      continue;
    }

    const ordered = line.match(ORDERED);
    if (ordered) {
      flushParagraph();
      blocks.push({ kind: "ordered", marker: "#", text: inlineText(ordered[1]) });
      continue;
    }

    if (QUOTE_PREFIX.test(line)) {
      flushParagraph();
      blocks.push({ kind: "quote", text: inlineText(line.replace(QUOTE_PREFIX, "")) });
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
