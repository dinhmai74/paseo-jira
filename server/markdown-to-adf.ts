import type { DraftLine } from "../shared/issue-draft";

export interface AdfMark {
  type: string;
  attrs?: Record<string, unknown>;
}

export interface AdfNode {
  type: string;
  version?: number;
  attrs?: Record<string, unknown>;
  text?: string;
  marks?: AdfMark[];
  content?: AdfNode[];
}

export interface DraftImage {
  path: string;
  line: number;
}

export interface MarkdownToAdfResult {
  adf: AdfNode;
  images: DraftImage[];
}

const FENCE_OPEN_PATTERN = /^```(\S*)/;
const FENCE_CLOSE_PATTERN = /^```/;
const MARKDOWN_IMAGE_PATTERN = /^\s*!\[[^\]]*\]\(([^)]+)\)\s*$/;
const LOCAL_IMAGE_PATTERN = /^(?:\/|\.\.?\/|~\/).+\.(?:png|jpe?g|gif|webp|bmp)$/i;
const HEADING_PATTERN = /^(#{1,6})\s+(.+?)\s*$/;
const BULLET_ITEM_PATTERN = /^\s*[-*+]\s+(.+)$/;
const ORDERED_ITEM_PATTERN = /^\s*\d+[.)]\s+(.+)$/;
const BLOCKQUOTE_PATTERN = /^\s*>\s?(.*)$/;
const HTTP_URL_CHECK = /^https?:\/\//i;
const BARE_URL_PATTERN = /^https?:\/\/[^\s<>]+/i;
const VALID_BARE_URL_PATTERN = /^https?:\/\/.+/i;

function marksEqual(a: AdfMark[] | undefined, b: AdfMark[]): boolean {
  const left = a ?? [];
  if (left.length !== b.length) return false;
  for (let i = 0; i < left.length; i += 1) {
    if (left[i].type !== b[i].type) return false;
    if (left[i].attrs?.href !== b[i].attrs?.href) return false;
  }
  return true;
}

function addMark(marks: AdfMark[], mark: AdfMark): AdfMark[] {
  const next = marks.filter((item) => item.type !== mark.type);
  next.push(mark);
  return next;
}

function hasMark(marks: AdfMark[], type: string): boolean {
  return marks.some((item) => item.type === type);
}

function codeMarks(marks: AdfMark[]): AdfMark[] {
  const linkMarks = marks.filter((item) => item.type === "link");
  linkMarks.push({ type: "code" });
  return linkMarks;
}

function appendText(nodes: AdfNode[], text: string, marks: AdfMark[]): void {
  if (!text) return;
  const previous = nodes[nodes.length - 1];
  if (previous && previous.type === "text" && marksEqual(previous.marks, marks)) {
    previous.text = `${previous.text ?? ""}${text}`;
    return;
  }
  const node: AdfNode = { type: "text", text };
  if (marks.length > 0) {
    node.marks = marks.map((mark) =>
      mark.attrs ? { type: mark.type, attrs: { ...mark.attrs } } : { type: mark.type },
    );
  }
  nodes.push(node);
}

function appendNodes(target: AdfNode[], incoming: AdfNode[]): void {
  for (const node of incoming) {
    if (node.type === "text") {
      appendText(target, node.text ?? "", node.marks ?? []);
    } else {
      target.push(node);
    }
  }
}

function skipCodeSpan(text: string, start: number): number {
  const closeIdx = text.indexOf("`", start + 1);
  if (closeIdx !== -1 && closeIdx > start + 1) {
    return closeIdx + 1;
  }
  return start + 1;
}

function findLink(text: string, start: number): { label: string; url: string; end: number } | null {
  let pos = start + 1;
  let bracketDepth = 1;
  while (pos < text.length) {
    if (text[pos] === "`") {
      pos = skipCodeSpan(text, pos);
      continue;
    }
    if (text[pos] === "[") {
      bracketDepth += 1;
    } else if (text[pos] === "]") {
      bracketDepth -= 1;
      if (bracketDepth === 0) break;
    }
    pos += 1;
  }
  if (bracketDepth !== 0 || text[pos + 1] !== "(") return null;
  const label = text.slice(start + 1, pos);
  const urlStart = pos + 2;
  let urlPos = urlStart;
  let parenDepth = 0;
  let urlEnd = -1;
  while (urlPos < text.length) {
    if (text[urlPos] === "(") {
      parenDepth += 1;
    } else if (text[urlPos] === ")") {
      if (parenDepth === 0) {
        urlEnd = urlPos;
        break;
      }
      parenDepth -= 1;
    }
    urlPos += 1;
  }
  if (urlEnd === -1) return null;
  return {
    label,
    url: text.slice(urlStart, urlEnd).trim(),
    end: urlEnd + 1,
  };
}

function findClosingDouble(text: string, start: number, marker: string): number {
  let pos = start;
  while (pos < text.length) {
    if (text[pos] === "`") {
      pos = skipCodeSpan(text, pos);
      continue;
    }
    if (text.startsWith(marker, pos) && pos > start && !/\s/.test(text[pos - 1])) {
      if (marker === "**" && text[pos + 2] === "*") {
        let runEnd = pos + 2;
        while (runEnd < text.length && text[runEnd] === "*") {
          runEnd += 1;
        }
        return runEnd - 2;
      }
      return pos;
    }
    pos += 1;
  }
  return -1;
}

function findClosingSingleStar(text: string, start: number): number {
  let pos = start;
  while (pos < text.length) {
    if (text[pos] === "`") {
      pos = skipCodeSpan(text, pos);
      continue;
    }
    if (text[pos] === "*") {
      if (text[pos + 1] === "*") {
        while (pos < text.length && text[pos] === "*") {
          pos += 1;
        }
        continue;
      }
      if (pos > start && !/\s/.test(text[pos - 1])) {
        return pos;
      }
    }
    pos += 1;
  }
  return -1;
}

function stripTrailingUrlPunctuation(rawUrl: string): string {
  let url = rawUrl;
  while (url.length > 0) {
    const last = url[url.length - 1];
    if (last === "." || last === "," || last === ";" || last === ":" || last === "!") {
      url = url.slice(0, -1);
      continue;
    }
    if (last === ")") {
      let openCount = 0;
      let closeCount = 0;
      for (let k = 0; k < url.length; k += 1) {
        if (url[k] === "(") openCount += 1;
        else if (url[k] === ")") closeCount += 1;
      }
      if (closeCount > openCount) {
        url = url.slice(0, -1);
        continue;
      }
    }
    break;
  }
  return url;
}

function parseInline(text: string, marks: AdfMark[] = []): AdfNode[] {
  const nodes: AdfNode[] = [];
  let i = 0;

  while (i < text.length) {
    const ch = text[i];

    if (ch === "`") {
      const closeIdx = text.indexOf("`", i + 1);
      if (closeIdx !== -1 && closeIdx > i + 1) {
        appendText(nodes, text.slice(i + 1, closeIdx), codeMarks(marks));
        i = closeIdx + 1;
        continue;
      }
      appendText(nodes, "`", marks);
      i += 1;
      continue;
    }

    if (ch === "[") {
      const link = findLink(text, i);
      if (link !== null) {
        if (!HTTP_URL_CHECK.test(link.url)) {
          appendText(nodes, text.slice(i, link.end), marks);
          i = link.end;
          continue;
        }
        const linkMarks = addMark(marks, { type: "link", attrs: { href: link.url } });
        if (link.label.length === 0) {
          appendText(nodes, link.url, linkMarks);
        } else {
          appendNodes(nodes, parseInline(link.label, linkMarks));
        }
        i = link.end;
        continue;
      }
      appendText(nodes, "[", marks);
      i += 1;
      continue;
    }

    if (text.startsWith("**", i)) {
      const closeIdx = findClosingDouble(text, i + 2, "**");
      if (closeIdx > i + 2 && !/\s/.test(text[i + 2])) {
        appendNodes(nodes, parseInline(text.slice(i + 2, closeIdx), addMark(marks, { type: "strong" })));
        i = closeIdx + 2;
        continue;
      }
      appendText(nodes, "**", marks);
      i += 2;
      continue;
    }

    if (text.startsWith("~~", i)) {
      const closeIdx = findClosingDouble(text, i + 2, "~~");
      if (closeIdx > i + 2 && !/\s/.test(text[i + 2])) {
        appendNodes(nodes, parseInline(text.slice(i + 2, closeIdx), addMark(marks, { type: "strike" })));
        i = closeIdx + 2;
        continue;
      }
      appendText(nodes, "~~", marks);
      i += 2;
      continue;
    }

    if (ch === "*") {
      const nextChar = text[i + 1];
      if (nextChar !== undefined && nextChar !== "*" && !/\s/.test(nextChar)) {
        const closeIdx = findClosingSingleStar(text, i + 1);
        if (closeIdx > i + 1) {
          appendNodes(nodes, parseInline(text.slice(i + 1, closeIdx), addMark(marks, { type: "em" })));
          i = closeIdx + 1;
          continue;
        }
      }
      appendText(nodes, "*", marks);
      i += 1;
      continue;
    }

    if (
      (ch === "h" || ch === "H") &&
      (i === 0 || !/[a-zA-Z0-9]/.test(text[i - 1])) &&
      HTTP_URL_CHECK.test(text.slice(i, i + 8))
    ) {
      const urlMatch = text.slice(i).match(BARE_URL_PATTERN);
      if (urlMatch) {
        const url = stripTrailingUrlPunctuation(urlMatch[0]);
        if (!hasMark(marks, "link") && VALID_BARE_URL_PATTERN.test(url)) {
          appendText(nodes, url, addMark(marks, { type: "link", attrs: { href: url } }));
        } else {
          appendText(nodes, url, marks);
        }
        i += url.length;
        continue;
      }
    }

    appendText(nodes, ch, marks);
    i += 1;
  }

  return nodes;
}

function paragraphNode(text: string): AdfNode {
  return { type: "paragraph", content: parseInline(text) };
}

function matchImagePath(line: string): string | null {
  const mdMatch = line.match(MARKDOWN_IMAGE_PATTERN);
  if (mdMatch) {
    const candidate = mdMatch[1].trim();
    return candidate || null;
  }
  const trimmed = line.trim();
  if (LOCAL_IMAGE_PATTERN.test(trimmed)) {
    return trimmed;
  }
  return null;
}

export function markdownToAdf(descriptionLines: DraftLine[]): MarkdownToAdfResult {
  const content: AdfNode[] = [];
  const images: DraftImage[] = [];
  let index = 0;

  while (index < descriptionLines.length) {
    const entry = descriptionLines[index];
    const line = entry.text;

    const fenceMatch = line.match(FENCE_OPEN_PATTERN);
    if (fenceMatch) {
      const language = fenceMatch[1];
      const startLine = entry.line;
      const codeLines: string[] = [];
      let closed = false;
      index += 1;

      while (index < descriptionLines.length) {
        const innerLine = descriptionLines[index].text;
        if (FENCE_CLOSE_PATTERN.test(innerLine)) {
          closed = true;
          index += 1;
          break;
        }
        codeLines.push(innerLine);
        index += 1;
      }

      if (!closed) {
        throw new Error(`Unclosed fenced code block at line ${startLine}.`);
      }

      const body = codeLines.join("\n");
      content.push({
        type: "codeBlock",
        attrs: language ? { language } : {},
        content: body ? [{ type: "text", text: body }] : [],
      });
      continue;
    }

    const imagePath = matchImagePath(line);
    if (imagePath !== null) {
      images.push({ path: imagePath, line: entry.line });
      const filename = imagePath.split(/[\\/]/).pop() || imagePath;
      content.push({
        type: "paragraph",
        content: [{ type: "text", text: `Image attachment: ${filename}` }],
      });
      index += 1;
      continue;
    }

    const headingMatch = line.match(HEADING_PATTERN);
    if (headingMatch) {
      content.push({
        type: "heading",
        attrs: { level: headingMatch[1].length },
        content: parseInline(headingMatch[2]),
      });
      index += 1;
      continue;
    }

    if (BULLET_ITEM_PATTERN.test(line)) {
      const items: AdfNode[] = [];
      while (index < descriptionLines.length) {
        const match = descriptionLines[index].text.match(BULLET_ITEM_PATTERN);
        if (!match) break;
        items.push({ type: "listItem", content: [paragraphNode(match[1])] });
        index += 1;
      }
      content.push({ type: "bulletList", content: items });
      continue;
    }

    if (ORDERED_ITEM_PATTERN.test(line)) {
      const items: AdfNode[] = [];
      while (index < descriptionLines.length) {
        const match = descriptionLines[index].text.match(ORDERED_ITEM_PATTERN);
        if (!match) break;
        items.push({ type: "listItem", content: [paragraphNode(match[1])] });
        index += 1;
      }
      content.push({ type: "orderedList", content: items });
      continue;
    }

    if (BLOCKQUOTE_PATTERN.test(line)) {
      const quoteParagraphs: AdfNode[] = [];
      while (index < descriptionLines.length) {
        const match = descriptionLines[index].text.match(BLOCKQUOTE_PATTERN);
        if (!match) break;
        quoteParagraphs.push(paragraphNode(match[1]));
        index += 1;
      }
      content.push({ type: "blockquote", content: quoteParagraphs });
      continue;
    }

    if (line.trim() === "") {
      index += 1;
      continue;
    }

    content.push(paragraphNode(line));
    index += 1;
  }

  if (content.length === 0) {
    content.push({ type: "paragraph", content: [] });
  }

  return {
    adf: { type: "doc", version: 1, content },
    images,
  };
}
