export interface DraftLine {
  line: number;
  text: string;
}

export interface DraftIssue {
  line: number;
  summary: string;
  storyPoints: number | null;
  descriptionLines: DraftLine[];
}

export interface DraftError {
  line: number;
  message: string;
}

export interface ParseDraftResult {
  issues: DraftIssue[];
  error: DraftError | null;
}

const FENCE_PATTERN = /^```/;
const COMMENT_PATTERN = /^\s*<!--/;
const HEADING_PATTERN = /^##(?:[ \t]+(.*)|[ \t]*)$/;
const STORY_POINTS_PATTERN = /^Story points:(.*)$/;
const STORY_POINTS_VALUE_PATTERN = /^\d+(?:\.\d+)?$/;

function isWrapperOnly(line: string): boolean {
  const trimmed = line.trim();
  return trimmed === "<tasks>" || trimmed === "</tasks>";
}

function stripTaskWrapper(line: string): string {
  return line.replace(/^\s*<tasks>\s*/, "").replace(/^\s*<\/tasks>\s*/, "");
}

export function parseIssueDraft(text: string): ParseDraftResult {
  const rawLines = text.split(/\r?\n/);
  const issues: DraftIssue[] = [];
  let current: DraftIssue | null = null;
  let inFence = false;
  let fenceStartLine = 0;
  let skipLine = -1;

  for (let index = 0; index < rawLines.length; index += 1) {
    const lineNum = index + 1;
    const rawLine = rawLines[index];

    if (lineNum === skipLine) continue;

    if (inFence) {
      if (FENCE_PATTERN.test(rawLine)) {
        inFence = false;
      }
      if (current !== null) {
        current.descriptionLines.push({ line: lineNum, text: rawLine });
      }
      continue;
    }

    if (COMMENT_PATTERN.test(rawLine)) continue;
    if (isWrapperOnly(rawLine)) continue;

    const normalized = stripTaskWrapper(rawLine);
    const headingMatch = normalized.match(HEADING_PATTERN);

    if (headingMatch) {
      const summary = (headingMatch[1] ?? "").trim();
      if (!summary) {
        return {
          issues: [],
          error: { line: lineNum, message: `Empty H2 summary at line ${lineNum}.` },
        };
      }
      const issue: DraftIssue = {
        line: lineNum,
        summary,
        storyPoints: null,
        descriptionLines: [],
      };
      issues.push(issue);
      current = issue;

      const nextRaw = rawLines[index + 1];
      if (nextRaw !== undefined && !COMMENT_PATTERN.test(nextRaw) && nextRaw.trim() !== "" && !isWrapperOnly(nextRaw)) {
        const nextNormalized = stripTaskWrapper(nextRaw);
        const spMatch = nextNormalized.match(STORY_POINTS_PATTERN);
        if (spMatch) {
          const rawValue = spMatch[1].trim();
          const parsed = Number(rawValue);
          if (!STORY_POINTS_VALUE_PATTERN.test(rawValue) || !Number.isFinite(parsed)) {
            return {
              issues: [],
              error: {
                line: lineNum + 1,
                message: `Invalid story points at line ${lineNum + 1}: ${rawValue || "empty value"}.`,
              },
            };
          }
          issue.storyPoints = parsed;
          skipLine = lineNum + 1;
        }
      }
      continue;
    }

    if (current === null) {
      if (normalized.trim() !== "") {
        return {
          issues: [],
          error: { line: lineNum, message: `Content before first H2 at line ${lineNum}.` },
        };
      }
      continue;
    }

    if (FENCE_PATTERN.test(normalized)) {
      inFence = true;
      fenceStartLine = lineNum;
    }
    current.descriptionLines.push({ line: lineNum, text: normalized });
  }

  if (inFence) {
    return {
      issues: [],
      error: { line: fenceStartLine, message: `Unclosed fenced code block at line ${fenceStartLine}.` },
    };
  }

  if (issues.length === 0) {
    return {
      issues: [],
      error: { line: 1, message: "No issues found. Add at least one ## Summary heading." },
    };
  }

  return { issues, error: null };
}
