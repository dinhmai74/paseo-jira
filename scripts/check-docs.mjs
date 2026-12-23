// Fails when README.md, OVERVIEW.md or paseo-plugin.json drift from the code.
// Run by hand with `npm run check:docs`. No writes, no network.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SETTINGS_FILE = "shared/settings.ts";
const SCREEN_FILE = "client/settings-screen.tsx";
const ENV_FILE = "server/env.ts";
const README_FILE = "README.md";
const OVERVIEW_FILE = "OVERVIEW.md";
const PLUGIN_FILE = "paseo-plugin.json";

const SETTINGS_COLUMNS = ["Setting", "Default", "Purpose"];
const ENV_COLUMNS = ["Variable", "Setting"];
const EMPTY_CELL = "empty";

/** Collect every disagreement between the docs and the code, then report them together. */
function check() {
  const defaults = readSchemaDefaults();
  const labels = readFieldLabels();
  const envNames = readEnvNames();

  const readme = read(README_FILE);
  const settingsRows = readTable(readSection(readme, "Setup", README_FILE), SETTINGS_COLUMNS, README_FILE, "Setup");
  const envRows = readTable(
    readSection(readme, "Environment defaults", README_FILE),
    ENV_COLUMNS,
    README_FILE,
    "Environment defaults",
  );
  const readmeRequirement = readPaseoRequirement(readSection(readme, "Requirements", README_FILE), README_FILE);
  const overview = read(OVERVIEW_FILE);

  const manifest = JSON.parse(read(PLUGIN_FILE));
  const manifestRequirement = manifest?.requirements?.paseo;
  if (typeof manifestRequirement !== "string" || !manifestRequirement.trim()) {
    fail(`${PLUGIN_FILE}: "requirements.paseo" is missing`);
  }

  const problems = [];
  const readmeDefaults = rowsByFirstCell(settingsRows, README_FILE, "settings table");
  const readmeEnvNames = rowsByFirstCell(envRows, README_FILE, "environment table");

  const documented = new Set();
  for (const [key, defaultValue] of defaults) {
    const label = labels.get(key);
    if (!label) {
      problems.push(`${SCREEN_FILE}: no settings field for the "${key}" schema key in ${SETTINGS_FILE}`);
      continue;
    }
    documented.add(label);
    if (!readmeDefaults.has(label)) {
      problems.push(`${README_FILE}: the settings table has no "${label}" row for the "${key}" setting`);
      continue;
    }
    const expected = defaultValue === "" ? EMPTY_CELL : `\`${defaultValue}\``;
    const actual = readmeDefaults.get(label);
    if (actual !== expected) {
      problems.push(`${README_FILE}: the "${label}" default is ${actual} but ${SETTINGS_FILE} sets "${key}" to ${expected}`);
    }
  }

  for (const label of readmeDefaults.keys()) {
    if (!documented.has(label)) problems.push(`${README_FILE}: the settings table row "${label}" matches no setting in ${SCREEN_FILE}`);
  }
  for (const key of labels.keys()) {
    if (!defaults.has(key)) problems.push(`${SCREEN_FILE}: the "${key}" settings field matches no schema key in ${SETTINGS_FILE}`);
  }

  for (const [key, variable] of envNames) {
    const label = labels.get(key);
    if (!readmeEnvNames.has(variable)) {
      problems.push(`${README_FILE}: the environment table has no ${variable} row for the "${key}" environment name in ${ENV_FILE}`);
    } else if (label && readmeEnvNames.get(variable) !== label) {
      problems.push(
        `${README_FILE}: the ${variable} row maps to "${readmeEnvNames.get(variable)}" but ${ENV_FILE} reads it into "${key}", labelled "${label}" in ${SCREEN_FILE}`,
      );
    }
    if (!new RegExp(`\\b${variable}\\b`).test(overview)) {
      problems.push(`${OVERVIEW_FILE}: does not mention ${variable}, read by the "${key}" setting in ${ENV_FILE}`);
    }
  }

  const declared = new Set(envNames.values());
  for (const variable of readmeEnvNames.keys()) {
    if (!declared.has(variable)) problems.push(`${README_FILE}: the environment table row ${variable} matches no name in ${ENV_FILE}`);
  }

  if (readmeRequirement !== manifestRequirement.trim()) {
    problems.push(
      `${README_FILE}: the Paseo requirement is \`${readmeRequirement}\` but ${PLUGIN_FILE} requires "${manifestRequirement}"`,
    );
  }

  if (problems.length > 0) {
    throw new DocsError(`docs drift found:\n${problems.map((problem) => `  ${problem}`).join("\n")}\n\nUpdate the docs to match the code.`);
  }
  console.log(
    `Docs match the code: ${defaults.size} settings, ${envNames.size} environment variables, Paseo ${manifestRequirement.trim()}.`,
  );
}

/** Something the check needs is missing or unexpected, so no comparison is worth doing. */
class DocsError extends Error {}

function fail(message) {
  throw new DocsError(message);
}

function read(file) {
  try {
    return readFileSync(`${ROOT}${file}`, "utf8");
  } catch (error) {
    return fail(`${file}: cannot read file (${error.code ?? error.message})`);
  }
}

function parse(file) {
  return ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true);
}

function nameOf(name, file, where) {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name)) return name.text;
  return fail(`${file}: ${where} uses a computed property name`);
}

function variableInitializer(source, name, file) {
  const initializers = [];
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name) || declaration.name.text !== name) continue;
      if (!declaration.initializer) fail(`${file}: the "${name}" declaration has no initializer`);
      initializers.push(declaration.initializer);
    }
  }
  if (initializers.length === 0) return fail(`${file}: cannot find the "${name}" declaration`);
  if (initializers.length > 1) return fail(`${file}: the "${name}" declaration appears more than once`);
  return initializers[0];
}

function property(object, name, file, where) {
  const matches = object.properties.filter(
    (member) => ts.isPropertyAssignment(member) && nameOf(member.name, file, where) === name,
  );
  if (matches.length !== 1) return fail(`${file}: ${where} needs exactly one "${name}" property, found ${matches.length}`);
  return matches[0].initializer;
}

function stringProperty(object, name, file, where) {
  const initializer = property(object, name, file, where);
  if (!ts.isStringLiteral(initializer)) return fail(`${file}: the "${name}" of an entry in "${where}" is not a string literal`);
  return initializer.text;
}

/** Schema keys with their default strings, read from `jiraSettings.schema`. */
function readSchemaDefaults() {
  const source = parse(SETTINGS_FILE);
  const where = "jiraSettings";
  const settings = variableInitializer(source, where, SETTINGS_FILE);
  if (!ts.isCallExpression(settings)) fail(`${SETTINGS_FILE}: "${where}" is not a call to defineSettings`);
  const options = settings.arguments[0];
  if (!options || !ts.isObjectLiteralExpression(options)) fail(`${SETTINGS_FILE}: defineSettings needs an object literal`);
  const schema = property(options, "schema", SETTINGS_FILE, where);
  if (!ts.isCallExpression(schema) || !ts.isPropertyAccessExpression(schema.expression) || schema.expression.name.text !== "object") {
    fail(`${SETTINGS_FILE}: the "schema" of "${where}" is not a z.object(...) call`);
  }
  const shape = schema.arguments[0];
  if (!shape || !ts.isObjectLiteralExpression(shape)) fail(`${SETTINGS_FILE}: z.object needs an object literal`);

  const defaults = new Map();
  for (const member of shape.properties) {
    if (!ts.isPropertyAssignment(member)) fail(`${SETTINGS_FILE}: the settings schema has a member that is not a plain assignment`);
    const key = nameOf(member.name, SETTINGS_FILE, "the settings schema");
    const initializer = member.initializer;
    if (
      !ts.isCallExpression(initializer) ||
      !ts.isPropertyAccessExpression(initializer.expression) ||
      initializer.expression.name.text !== "default"
    ) {
      fail(`${SETTINGS_FILE}: the "${key}" setting is not written as z.string().default("...")`);
    }
    const argument = initializer.arguments[0];
    if (!argument || (!ts.isStringLiteral(argument) && argument.kind !== ts.SyntaxKind.TrueKeyword && argument.kind !== ts.SyntaxKind.FalseKeyword)) {
      fail(`${SETTINGS_FILE}: the "${key}" default is not a string or boolean literal`);
    }
    if (defaults.has(key)) fail(`${SETTINGS_FILE}: the "${key}" setting is declared more than once`);
    defaults.set(key, ts.isStringLiteral(argument) ? argument.text : argument.getText(source));
  }
  if (defaults.size === 0) return fail(`${SETTINGS_FILE}: the settings schema has no keys`);
  return defaults;
}

/** Setting key to field label, read from every top-level `SettingsField[]` array. */
function readFieldLabels() {
  const source = parse(SCREEN_FILE);
  const labels = new Map();
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      const type = declaration.type;
      if (
        !type ||
        !ts.isArrayTypeNode(type) ||
        !ts.isTypeReferenceNode(type.elementType) ||
        (ts.isIdentifier(type.elementType.typeName) ? type.elementType.typeName.text : "") !== "SettingsField"
      ) {
        continue;
      }
      if (!ts.isIdentifier(declaration.name)) fail(`${SCREEN_FILE}: a SettingsField array has a destructured name`);
      const where = declaration.name.text;
      if (!declaration.initializer || !ts.isArrayLiteralExpression(declaration.initializer)) {
        fail(`${SCREEN_FILE}: "${where}" is not an array literal`);
      }
      for (const element of declaration.initializer.elements) {
        if (!ts.isObjectLiteralExpression(element)) fail(`${SCREEN_FILE}: "${where}" has a member that is not an object literal`);
        const key = stringProperty(element, "field", SCREEN_FILE, where);
        const label = stringProperty(element, "label", SCREEN_FILE, where);
        if (labels.has(key)) fail(`${SCREEN_FILE}: the "${key}" field appears twice`);
        labels.set(key, label);
      }
    }
  }
  if (labels.size === 0) return fail(`${SCREEN_FILE}: no SettingsField[] arrays with fields were found`);
  return labels;
}

/** Setting key to environment variable name, read from `ENV_NAMES`. */
function readEnvNames() {
  const source = parse(ENV_FILE);
  let initializer = variableInitializer(source, "ENV_NAMES", ENV_FILE);
  if (ts.isAsExpression(initializer) || ts.isSatisfiesExpression(initializer)) initializer = initializer.expression;
  if (!ts.isObjectLiteralExpression(initializer)) fail(`${ENV_FILE}: "ENV_NAMES" is not an object literal`);

  const names = new Map();
  for (const member of initializer.properties) {
    if (!ts.isPropertyAssignment(member)) fail(`${ENV_FILE}: "ENV_NAMES" has a member that is not a plain assignment`);
    const key = nameOf(member.name, ENV_FILE, "ENV_NAMES");
    if (!ts.isStringLiteral(member.initializer)) fail(`${ENV_FILE}: the "${key}" environment name is not a string literal`);
    if (names.has(key)) fail(`${ENV_FILE}: the "${key}" environment name appears twice`);
    names.set(key, member.initializer.text);
  }
  if (names.size === 0) return fail(`${ENV_FILE}: "ENV_NAMES" is empty`);
  return names;
}

function readSection(text, heading, file) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim() === `## ${heading}`);
  if (start === -1) return fail(`${file}: cannot find the "## ${heading}" section`);
  const end = lines.findIndex((line, index) => index > start && line.startsWith("## "));
  return lines.slice(start + 1, end === -1 ? lines.length : end);
}

/** Find the table by its exact header row, so a renamed heading or column fails loudly. */
function readTable(section, columns, file, heading) {
  const header = `| ${columns.join(" | ")} |`;
  const start = section.findIndex((line) => line.trim() === header);
  if (start === -1) return fail(`${file}: the "## ${heading}" section has no table headed "${header}"`);
  if (!/^\|(?:\s*:?-{3,}:?\s*\|)+$/.test((section[start + 1] ?? "").trim())) {
    fail(`${file}: the table under "## ${heading}" has no "| --- |" separator row`);
  }

  const rows = [];
  for (let index = start + 2; index < section.length; index++) {
    const line = section[index];
    if (!line.trim().startsWith("|")) break;
    const cells = splitRow(line);
    if (cells.length !== columns.length) {
      fail(`${file}: a row of the "## ${heading}" table has ${cells.length} cells, expected ${columns.length}: ${line.trim()}`);
    }
    rows.push(cells);
  }
  if (rows.length === 0) return fail(`${file}: the table under "## ${heading}" has no rows`);
  return rows;
}

/** Split on unescaped pipes only, so `\|` stays inside its cell. */
function splitRow(line) {
  let body = line.trim().slice(1);
  if (body.endsWith("|")) body = body.slice(0, -1);
  const cells = [];
  let cell = "";
  for (let index = 0; index < body.length; index++) {
    const character = body[index];
    if (character === "\\" && body[index + 1] === "|") {
      cell += "|";
      index++;
    } else if (character === "|") {
      cells.push(cell.trim());
      cell = "";
    } else {
      cell += character;
    }
  }
  cells.push(cell.trim());
  return cells;
}

/** First cell to second cell, for the two column tables here, failing on a repeated row. */
function rowsByFirstCell(rows, file, table) {
  const cells = new Map();
  for (const [first, second] of rows) {
    const key = unquote(first);
    if (cells.has(key)) fail(`${file}: the ${table} has more than one "${key}" row`);
    cells.set(key, second);
  }
  return cells;
}

/** Strip the code ticks a cell is written in, so `NAME` and NAME compare the same. */
function unquote(cell) {
  const quoted = cell.match(/^`(.*)`$/);
  return quoted ? quoted[1].trim() : cell;
}

function readPaseoRequirement(section, file) {
  const stated = section
    .flatMap((line) => [...line.matchAll(/Paseo\s+`([^`]+)`/g)].map((match) => match[1].trim()))
    .filter(Boolean);
  if (stated.length === 0) return fail(`${file}: the "## Requirements" section has no Paseo requirement in backticks`);
  if (stated.length > 1) return fail(`${file}: the "## Requirements" section states more than one Paseo requirement`);
  return stated[0];
}

try {
  check();
} catch (error) {
  console.error(error instanceof DocsError ? `check:docs: ${error.message}` : error);
  process.exitCode = 1;
}
