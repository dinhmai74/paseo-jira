/// <reference types="node" />
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, parse, resolve } from "node:path";
import type { JiraSettings } from "../shared/settings";

/** Names read after the matching settings, which win when they are filled in. */
export const ENV_NAMES = {
  siteUrl: "JIRA_WORKSPACE_URL",
  email: "JIRA_EMAIL",
  apiToken: "JIRA_API_TOKEN",
  sprintJql: "JIRA_SPRINT_JQL",
  myIssuesJql: "JIRA_MY_ISSUES_JQL",
  searchScopeJql: "JIRA_SEARCH_SCOPE_JQL",
  storyPointsField: "JIRA_STORY_POINTS_FIELD",
} as const;

const DOTENV_FILE_NAME = ".env";
/** One line: an optional `export`, a name, then a quoted or bare value and an optional comment. */
const DOTENV_LINE =
  /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_.-]*)\s*(?:=\s*?)(\s*'(?:\\'|[^'])*'|\s*"(?:\\"|[^"])*"|\s*`(?:\\`|[^`])*`|[^#\r\n]+)?\s*(?:#.*)?$/;
const DOTENV_QUOTED = /^\s*(?:'((?:\\'|[^'])*)'|"((?:\\"|[^"])*)"|`((?:\\`|[^`])*)`)\s*$/s;

type EnvName = (typeof ENV_NAMES)[keyof typeof ENV_NAMES];

/**
 * Directories searched for `.env`, nearest last so it wins: the working directory,
 * the plugin's own directory, and the Paseo home.
 */
function dotenvDirectories(): string[] {
  const paseoHome = process.env.PASEO_HOME?.trim() || join(homedir(), ".paseo");
  return [resolve(process.cwd()), import.meta.dirname ? resolve(import.meta.dirname, "..") : "", paseoHome].filter(
    (directory, index, directories) => directory && directories.indexOf(directory) === index,
  );
}

function parseDotenv(text: string): Record<string, string> {
  const entries: Record<string, string> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const match = line.match(DOTENV_LINE);
    if (!match) continue;
    const [, name, rawValue = ""] = match;
    const quoted = rawValue.match(DOTENV_QUOTED);
    // Quotes only delimit the value; escapes inside it stay literal, as dotenv leaves them.
    entries[name] = quoted ? quoted.slice(1).find((part) => part !== undefined)! : rawValue.trim();
  }
  return entries;
}

function readDotenvFile(directory: string): Record<string, string> {
  try {
    return parseDotenv(readFileSync(join(directory, DOTENV_FILE_NAME), "utf8"));
  } catch {
    return {};
  }
}

function readDotenv(): Record<string, string> {
  // Walk up from the working directory, then add the plugin directory and Paseo home,
  // so the outermost file is read first and the nearest one overrides it.
  const ancestors: string[] = [];
  for (let directory = resolve(process.cwd()); ; directory = parse(directory).dir) {
    ancestors.unshift(directory);
    if (parse(directory).root === directory) break;
  }
  return [...ancestors, ...dotenvDirectories().slice(1)].reduce(
    (entries, directory) => ({ ...entries, ...readDotenvFile(directory) }),
    {},
  );
}

function readEnv(name: EnvName, dotenv: Record<string, string>): string {
  return (process.env[name] ?? dotenv[name] ?? "").trim();
}

/** Fills each credential or query the settings leave empty from the process environment or a `.env` file. */
export function withEnvironmentDefaults(settings: JiraSettings): JiraSettings {
  const dotenv = readDotenv();
  const fromEnvironment = (field: keyof typeof ENV_NAMES, stored: string) => stored.trim() || readEnv(ENV_NAMES[field], dotenv);
  return {
    ...settings,
    siteUrl: fromEnvironment("siteUrl", settings.siteUrl),
    email: fromEnvironment("email", settings.email),
    apiToken: fromEnvironment("apiToken", settings.apiToken),
    sprintJql: fromEnvironment("sprintJql", settings.sprintJql),
    myIssuesJql: fromEnvironment("myIssuesJql", settings.myIssuesJql),
    searchScopeJql: fromEnvironment("searchScopeJql", settings.searchScopeJql),
    storyPointsField: fromEnvironment("storyPointsField", settings.storyPointsField),
  };
}

/** Names every field Jira still needs after the environment fallback. */
export function missingConnectionFields(settings: JiraSettings): (keyof typeof ENV_NAMES)[] {
  return (["siteUrl", "email", "apiToken"] as const).filter((field) => !settings[field]);
}
