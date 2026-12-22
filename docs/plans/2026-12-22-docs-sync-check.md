# Plan: `check:docs` guard for README, OVERVIEW and manifest drift (issue #7)

**Plan sizing:** about 150 lines added, 0 to 2 removed, excluding these plan files. Complexity: **small** (one new script, one npm script, a short README note).

## Scope

**In scope**
- `scripts/check-docs.mjs`, run by hand with `npm run check:docs`. It fails when the docs disagree with the code.
- Option 2 of the issue: tables stay hand written, a guard checks them.
- A mention in the README Development section.
- Proof, in a scratch copy outside the repo, that each kind of drift fails with a useful message.

**Out of scope**
- Generating tables, CI, a test runner, new packages, a version bump.
- Checking prose, Purpose text or settings screen hints.
- Any call to Jira, and any change to the `paseo-jira-dev` plugin or the Paseo daemon.

## Assumptions / unknowns / risks

**Verified with a read-only probe on `2c0664f`**
- TypeScript 5.9.3 parses all three sources as planned: 18 schema keys, 18 fields, 7 env names.
- The README has 18 settings rows and 7 env rows. Labels, defaults, env mappings, OVERVIEW mentions and the Paseo version all match. **No table fix is needed today.**

**Assumptions**
- Schema entries stay `<key>: z.string().default("<literal>")`. Any other shape fails with a message, so the script gets extended rather than skipping it.
- Settings fields stay in top-level `SettingsField[]` constants with literal `field` and `label`.

**Unknowns**
- The issue also asks that the requirement match "the oldest version actually exercised". A script cannot know that. It checks that README and manifest agree; the PR will say the rest is unverified. The pinned SDK is `0.20.0`, which matches, but that is not a runtime test.

**Risks**
- Issues #3, #4 and #6 run in parallel. If one adds a setting or env name, this check fails after merge until its docs row exists. That is the intended behaviour, but whichever PR merges second should run it.
- `package.json` and `README.md` may get small merge conflicts, so edits there stay minimal.

**Decisions for you** (defaults apply unless you say otherwise)
1. README Setup says "both queries" read the environment, but three queries and the story points field do. The check does not cover prose. **Default: leave it and note it in the PR**, because the brief limits doc fixes to drift the check finds.
2. The two existing plan files are tracked in git. **Default: commit these two as well**, following that precedent.

## Executive snapshot

| Dimension | Current | Target |
| --- | --- | --- |
| Agreement between code and docs | Relies on review | `npm run check:docs` exits 1 on drift |
| Settings table | Hand written, unchecked | Hand written; rows and defaults checked both ways |
| Environment table | Hand written, unchecked | Hand written; names and setting labels checked both ways |
| `OVERVIEW.md` env names | Unchecked | Every `ENV_NAMES` value must appear |
| Paseo requirement | Stated twice, unchecked | README must equal `paseo-plugin.json` |
| Missing table or declaration | Not applicable | Fails and names it; never passes by finding nothing |
| Dependencies | `typescript` already present | Unchanged |

## What

- **For a developer:** after changing a setting, env name or Paseo requirement, run `npm run check:docs`. It prints one line with counts on success, or every problem found, each starting with the file to fix.
- **Checks**
  1. Each `jiraSettings` key has exactly one field in `client/settings-screen.tsx`, and that field's label has a README settings row.
  2. Each README default equals the schema default: `empty` for `""`, otherwise the value in backticks.
  3. Each `ENV_NAMES` value has a README environment row whose Setting cell is the label of the matching key.
  4. Each `ENV_NAMES` value appears as a whole word in `OVERVIEW.md`.
  5. The version in README Requirements equals `requirements.paseo`.
  6. Settings rows, env rows and settings fields with no counterpart in the code fail, as do duplicate rows.

## How

**Decision: one standalone ESM script that parses source with the TypeScript compiler API and compares it with the Markdown tables.**

- **Ownership:** code owns keys, defaults, labels and env names. The manifest owns the Paseo version. The README owns Purpose text, which the script never judges.
- **Data shape:** three maps, built once per run and never written: `defaults` (key to default), `labels` (key to label), `envNames` (key to env name). The settings key joins all three.
- **Boundary:** reads six files under the repo root, resolved from the script's own location. No writes, network or plugin code execution.
- **Two kinds of failure**
  - *Structural:* an expected declaration, heading or table is missing, empty or has an unsupported shape. `throw` at once, since later comparisons would mean nothing.
  - *Drift:* add to `problems` and continue, so one run lists everything.
  - Both print without a stack trace and exit 1.
- **Finding tables:** by section heading **and** exact header row, so renaming either one fails.

**Alternatives not used**
- *Import the modules:* `shared/settings.ts` loads the Paseo SDK, and the field arrays are private to a React Native file.
- *Regex over TypeScript:* breaks on formatting changes and can silently match nothing.
- *Generate the tables:* loses the hand-written Purpose text.
- *Markdown parser:* a new package for two simple tables.

## Flow

1. **Entry:** `npm run check:docs` runs `node scripts/check-docs.mjs`.
2. **Load:** read the three TypeScript sources, README, OVERVIEW and manifest. An unreadable file exits 1.
3. **Validate structure:** build the maps and tables. Anything missing, empty or unsupported exits 1 and names the file and item.
4. **Compare:** settings, env names, OVERVIEW, Paseo version, then leftovers in the other direction.
5. **Success:** print a line such as `Docs match the code: 18 settings, 7 environment variables, Paseo >=0.20.0.` and exit 0.
6. **Drift:** print every problem and exit 1. The developer edits the docs or code and runs it again.

There is no state, persistence, cancellation or cleanup.

**Current**

```mermaid
flowchart TD
    settings["shared/settings.ts<br>jiraSettings schema: keys and defaults"]
    screen["client/settings-screen.tsx<br>SettingsField arrays: CONNECTION_FIELDS, QUERY_FIELDS, WORKTREE_FIELDS"]
    env["server/env.ts<br>ENV_NAMES"]
    plugin["paseo-plugin.json<br>requirements.paseo"]
    tables["README.md<br>settings and environment tables"]
    overview["OVERVIEW.md"]
    reqs["README.md Requirements"]
    drift["Drift ships unnoticed"]

    settings -->|"used by"| screen
    settings -->|"used by"| env
    settings -->|"copied by hand"| tables
    screen -->|"copied by hand"| tables
    env -->|"copied by hand"| tables
    env -->|"copied by hand"| overview
    plugin -->|"copied by hand"| reqs
    tables --> drift
    overview --> drift
    reqs --> drift
```

**Target**

```mermaid
flowchart TD
    run["npm run check:docs"]
    script["scripts/check-docs.mjs"]
    sources["Parse with ts.createSourceFile:<br>shared/settings.ts via readSchemaDefaults<br>client/settings-screen.tsx via readFieldLabels<br>server/env.ts via readEnvNames"]
    plugin["JSON.parse of paseo-plugin.json"]
    docs["Read README.md tables via readTable,<br>README Requirements section,<br>OVERVIEW.md text"]
    found{"Expected declaration or table found?"}
    missing["Print file and missing item, exit 1"]
    compare["Compare both directions, collect problems"]
    problems{"Any problems?"}
    fail["Print every problem with its file, exit 1"]
    pass["Print counts checked, exit 0"]

    run --> script
    script --> sources
    script --> plugin
    script --> docs
    sources --> found
    plugin --> found
    docs --> found
    found -->|"no"| missing
    found -->|"yes"| compare
    compare --> problems
    problems -->|"yes"| fail
    problems -->|"no"| pass
```

## Files

| Path | Action | Symbols | Why |
| --- | --- | --- | --- |
| `scripts/check-docs.mjs` | Create | `readSchemaDefaults`, `readFieldLabels`, `readEnvNames`, `readSection`, `readTable`, `problems` | The guard |
| `package.json` | Edit | `scripts["check:docs"]` | Entry point: `node scripts/check-docs.mjs` |
| `README.md` | Edit | `## Development` | Add the command to the block, plus one sentence on when to run it and that it runs by hand |
| `docs/plans/2026-12-22-docs-sync-check.md`, `.context.md` | Create | none | This plan |

Read by the script but **not edited**: `shared/settings.ts`, `client/settings-screen.tsx`, `server/env.ts`, `paseo-plugin.json`, `OVERVIEW.md`. `package-lock.json` and `tsconfig.json` do not change.

**Reuse**
- `typescript` devDependency: `ts.createSourceFile`, `ts.isVariableStatement`, `ts.isAsExpression`, `ts.isCallExpression`, `ts.isStringLiteral`.
- `node:fs` and `node:url`. No existing repo helper applies.

**Read first**
- `shared/settings.ts`: `jiraSettings`, `defineSettings({ schema: z.object({ ... }) })`
- `client/settings-screen.tsx`: `SettingsField`, `CONNECTION_FIELDS`, `QUERY_FIELDS`, `WORKTREE_FIELDS`
- `server/env.ts`: `ENV_NAMES`, wrapped in `as const`
- `README.md`: `## Requirements`, `## Setup`, `## Environment defaults`, `## Development`

## Chunks

| # | Title | Goal | Files | Symbols | Verify | Depends |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Add the check | Working script, npm entry and README mention | `scripts/check-docs.mjs`, `package.json`, `README.md` | All script symbols, `check:docs` | `npm run check:docs` exits 0 and reports 18 settings and 7 env names | none |
| 2 | Prove it fails | Every drift case exits 1 with a useful message | Scratch copy only; fix the script if a case passes | `problems`, structural errors | Mutation matrix under Verification | 1 |
| 3 | Gate and open the PR | Clean, reviewed, pushed PR | Diff from chunks 1 and 2, plus plan files | none | All gates pass before and after `/simplify`; PR targets the fork's `main` | 2 |

## Implementation steps

**Chunk 1**
1. Resolve the root with `new URL("..", import.meta.url)`, so a copied script checks its own copy.
2. `readSchemaDefaults`: find `jiraSettings`, its `schema`, then the `z.object` literal. Require each property to end in `.default(<string literal>)`.
3. `readFieldLabels`: read every top-level constant typed `SettingsField[]`. Require literal `field` and `label`; reject duplicate fields and labels.
4. `readEnvNames`: find `ENV_NAMES`, unwrap `as const`, require string values.
5. `readSection(heading)`: return the lines up to the next `## ` heading. Throw if the heading is absent.
6. `readTable(heading, columns)`: find the exact header row in that section and return its rows. Throw if the header is absent, there are no rows, or a row has the wrong cell count. Split on unescaped pipes only.
7. Compare as listed under What, then print and set the exit code.
8. Add the npm script and the README note.

**Chunk 2**
1. Make a new temporary directory outside the repo. Copy the needed files and link `node_modules` so `typescript` resolves.
2. For each case: start from a fresh copy, apply one edit, **confirm the edit changed the file**, run the script, and record exit code and message.
3. Run the unmodified copy first and last; both must pass.

**Chunk 3**
1. Run the gates, then `/simplify` on the diff, then the gates again. If the script changed, repeat the mutation matrix.
2. Commit as `chore: NO-TICKET: add docs sync check`, with any attribution the system context requires.
3. Push and run `gh pr create --repo dinhmai74/paseo-jira --base main --head chore/7-docs-sync-check`. The body has `Closes #7`, says the check runs by hand because the repo has no CI, and lists what was not verified. Do not merge.

## TODO

1. [ ] Add `scripts/check-docs.mjs`, the `check:docs` npm script and the README Development note.
2. [ ] Run the mutation matrix in a scratch copy and fix any case that passes or gives a vague message.
3. [ ] Run the gates, `/simplify`, the gates again, then commit, push and open the PR.

## Edge cases / security concerns

- **Escaped pipes:** `\|` inside a cell is not a column break and is unescaped before comparing.
- **Similar env names:** match whole words, so `JIRA_EMAIL` is not satisfied by a longer name.
- **Repeated text:** Purpose cells also mention env names. Only the environment table's first column counts as a row.
- **Other tables:** Naming and Development have their own tables. Section plus header row keeps them out.
- **Non-string settings:** a future boolean or number fails as unsupported instead of being skipped.
- **Known gap:** an env name removed from code but left in `OVERVIEW.md` prose is not caught. The brief asks for the reverse check on README rows only.
- **Security:** reads tracked files only. It never reads `.env`, stored settings or the process environment, so it cannot print a token.

## Verification / tests

**Gates**

```bash
npm run typecheck
npx tsc --noEmit --noUnusedLocals
npm run check:docs
git diff --check
```

**Mutation matrix** (scratch copy; each must exit 1)

| Case | Message must name |
| --- | --- |
| Remove a README settings row | `README.md`, the label and settings key |
| Change a README default | `README.md`, the label, expected and actual values |
| Remove a README env row | `README.md` and the env name |
| Remove an env name from OVERVIEW | `OVERVIEW.md` and the env name |
| Add a schema key with no field | `client/settings-screen.tsx` and the key |
| Change the README Paseo version | `README.md`, `paseo-plugin.json` and both versions |
| Rename the `## Setup` heading | `README.md` and the missing heading |
| Rename a settings table column | `README.md` and the missing header row |
| Add an unknown settings row, then an unknown env row | `README.md` and the leftover row |
| Map an env row to the wrong setting | `README.md`, the env name and expected label |
| Rename `ENV_NAMES` | `server/env.ts` and the missing declaration |

**Not covered:** live Paseo behaviour, since no plugin code changes, and the oldest Paseo version actually exercised.

## Success criteria

- `npm run check:docs` passes on the real docs and reports non-zero counts.
- Every matrix case exits 1 with a message naming the file and item.
- All gates pass after `/simplify`.
- The diff has only the files listed above, with no new packages or lockfile change.
- A PR that closes #7 is open against `dinhmai74/paseo-jira` `main`, unmerged.
