/// <reference types="node" />
import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, extname, isAbsolute, resolve } from "node:path";
import { formatJiraError, getSiteUrl, jiraAuthorization } from "./jira-client";
import type { DraftImage } from "./markdown-to-adf";
import type { JiraSettings } from "../shared/settings";

const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const UPLOAD_TIMEOUT_MS = 120_000;
const URI_SCHEME_PATTERN = /^[a-z][a-z0-9+.-]*:/i;
const WINDOWS_DRIVE_PATTERN = /^[a-z]:[\\/]/i;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff];

const IMAGE_MIME_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".bmp": "image/bmp",
};

export interface ValidatedDraftImage {
  path: string;
  line: number;
  resolvedPath: string;
  filename: string;
  mimeType: string;
  bytes: Buffer;
}

function matchesPrefix(bytes: Buffer, signature: number[]): boolean {
  if (bytes.byteLength < signature.length) return false;
  for (let index = 0; index < signature.length; index += 1) {
    if (bytes[index] !== signature[index]) return false;
  }
  return true;
}

function matchesMagicBytes(bytes: Buffer, mimeType: string): boolean {
  if (mimeType === "image/png") return matchesPrefix(bytes, PNG_SIGNATURE);
  if (mimeType === "image/jpeg") return matchesPrefix(bytes, JPEG_SIGNATURE);
  if (mimeType === "image/gif") {
    if (bytes.byteLength < 6) return false;
    const header = bytes.subarray(0, 6).toString("ascii");
    return header === "GIF87a" || header === "GIF89a";
  }
  if (mimeType === "image/webp") {
    if (bytes.byteLength < 12) return false;
    return (
      bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
      bytes.subarray(8, 12).toString("ascii") === "WEBP"
    );
  }
  if (mimeType === "image/bmp") {
    return bytes.byteLength >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d;
  }
  return false;
}

export function resolveImagePath({
  rawPath,
  defaultProjectPath,
  line,
}: {
  rawPath: string;
  defaultProjectPath: string;
  line: number;
}): string {
  const trimmed = rawPath.trim();
  if (!trimmed) {
    throw new Error(`Empty image path at line ${line}.`);
  }
  if (URI_SCHEME_PATTERN.test(trimmed) && !WINDOWS_DRIVE_PATTERN.test(trimmed)) {
    throw new Error(`Unsupported image URI at line ${line}: ${trimmed}. Use a local file path.`);
  }
  if (trimmed === "~") {
    return homedir();
  }
  if (trimmed.startsWith("~/")) {
    return resolve(homedir(), trimmed.slice(2));
  }
  if (isAbsolute(trimmed)) {
    return resolve(trimmed);
  }
  const basePath = defaultProjectPath.trim();
  if (!basePath) {
    throw new Error(
      `Relative image path at line ${line} requires Default project path in Settings, Plugins, Jira.`,
    );
  }
  return resolve(basePath, trimmed);
}

export function readDraftImage({
  image,
  defaultProjectPath,
}: {
  image: DraftImage;
  defaultProjectPath: string;
}): ValidatedDraftImage {
  const resolvedPath = resolveImagePath({
    rawPath: image.path,
    defaultProjectPath,
    line: image.line,
  });
  const ext = extname(resolvedPath).toLowerCase();
  const mimeType = IMAGE_MIME_TYPES[ext];
  if (!mimeType) {
    throw new Error(`Unsupported image extension at line ${image.line}: ${ext || "(none)"}.`);
  }
  let stat;
  try {
    stat = statSync(resolvedPath);
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
    const detail = code === "ENOENT" ? "file not found" : error instanceof Error ? error.message : String(error);
    throw new Error(`Image at line ${image.line} could not be read (${resolvedPath}): ${detail}.`);
  }
  if (!stat.isFile()) {
    throw new Error(`Image at line ${image.line} is not a regular file: ${resolvedPath}.`);
  }
  if (stat.size <= 0 || stat.size > MAX_IMAGE_BYTES) {
    throw new Error(`Image at line ${image.line} must be between 1 byte and 20 MB: ${resolvedPath}.`);
  }
  let bytes: Buffer;
  try {
    bytes = readFileSync(resolvedPath);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`Image at line ${image.line} could not be read (${resolvedPath}): ${detail}.`);
  }
  if (bytes.byteLength <= 0 || bytes.byteLength > MAX_IMAGE_BYTES) {
    throw new Error(`Image at line ${image.line} must be between 1 byte and 20 MB: ${resolvedPath}.`);
  }
  if (!matchesMagicBytes(bytes, mimeType)) {
    throw new Error(`Image at line ${image.line} does not match ${ext} file contents: ${resolvedPath}.`);
  }
  return {
    path: image.path,
    line: image.line,
    resolvedPath,
    filename: basename(resolvedPath),
    mimeType,
    bytes,
  };
}

export async function uploadIssueImage({
  settings,
  issueKey,
  image,
}: {
  settings: JiraSettings;
  issueKey: string;
  image: ValidatedDraftImage;
}): Promise<{ id: string; filename: string }> {
  const url = `${getSiteUrl(settings)}/rest/api/3/issue/${encodeURIComponent(issueKey)}/attachments`;
  const formData = new FormData();
  formData.append(
    "file",
    new Blob([new Uint8Array(image.bytes)], { type: image.mimeType }),
    image.filename,
  );
  const response = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: jiraAuthorization(settings),
      Accept: "application/json",
      "X-Atlassian-Token": "no-check",
    },
    body: formData as unknown as RequestInit["body"],
    signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS) as unknown as RequestInit["signal"],
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(formatJiraError(text, `Jira ${response.status} uploading ${image.filename}`));
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`Jira returned an invalid response while uploading ${image.filename}.`);
  }
  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error(`Jira did not return attachment metadata for ${image.filename}.`);
  }
  const first = parsed[0];
  if (!first || typeof first !== "object" || Array.isArray(first)) {
    throw new Error(`Jira did not return attachment metadata for ${image.filename}.`);
  }
  const record = first as Record<string, unknown>;
  const id = typeof record.id === "string" || typeof record.id === "number" ? String(record.id).trim() : "";
  if (!id) {
    throw new Error(`Jira did not return an attachment id for ${image.filename}.`);
  }
  const filename =
    typeof record.filename === "string" && record.filename.trim() ? record.filename : image.filename;
  return { id, filename };
}
