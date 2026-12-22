# Context: `check:docs` guard for README, OVERVIEW and manifest drift (issue #7)

Full plan: `docs/plans/2026-12-22-docs-sync-check.md`

## Task
Add a hand-run `npm run check:docs` that fails when the docs drift from the code. Issue #7, option 2. Worktree branch: `chore/7-docs-sync-check`. **Implementation needs the user's go-ahead.**

## Current behavior
- README tables, OVERVIEW env names and the README Paseo version restate code by hand. Nothing checks them.
- At `2c0664f` they all agree: 18 settings, 7 env names, Paseo `>=0.20.0`.

## Target behavior
- `npm run check:docs` prints counts and exits 0 when everything agrees.
- On drift it prints every problem with its file and exits 1.
- A missing declaration, heading or table also exits 1.

## Architecture decision
One ESM script, `scripts/check-docs.mjs`, parses source with the existing `typescript` devDependency and compares three maps, joined by settings key, with the Markdown tables. Structural errors throw; drift collects in `problems`. Tables are found by section heading and exact header row.

## Start here
- `shared/settings.ts`
- `client/settings-screen.tsx` (field arrays at the top)
- `server/env.ts` (`ENV_NAMES`)
- `README.md`: Requirements, Setup, Environment defaults, Development

## Key symbols
- Existing: `jiraSettings`, `SettingsField`, `CONNECTION_FIELDS`, `QUERY_FIELDS`, `WORKTREE_FIELDS`, `ENV_NAMES`, `requirements.paseo`
- New: `readSchemaDefaults`, `readFieldLabels`, `readEnvNames`, `readSection`, `readTable`, `problems`

## Reuse map
- Parsing: `ts.createSourceFile` and the `ts.is*` guards
- Files and paths: `node:fs`, `node:url`
- No existing repo helper applies

## Chunk checklist
- [x] 1 Add the script, npm entry and README Development note
- [x] 2 Prove each drift case fails in a scratch copy
- [x] 3 Gates, `/simplify`, gates again, commit, push, open PR

## Scout notes
- Files were read directly; no scout was needed.
- `ENV_NAMES` is an `AsExpression` because of `as const`; unwrap it first.
- Every schema entry is `z.string().default("<literal>")`.
- Table headers: `| Setting | Default | Purpose |` under `## Setup`, `| Variable | Setting |` under `## Environment defaults`.
- `Paseo` followed by a backticked version appears once in the README, under `## Requirements`.
- `tsconfig.json` includes only `.ts` and `.tsx`, so the script is not typechecked.
- `npm ci` has run in this worktree and left it clean.

## Do not
- Edit source, or docs beyond the README Development note, unless the check finds drift.
- Add packages, CI or a test runner; bump the version; commit lockfile changes.
- Touch the `paseo-jira-dev` plugin, the Paseo daemon or Jira.
- Use em dashes in code or docs. Merge the PR. Omit `--repo dinhmai74/paseo-jira` from `gh`.

## Scope boundaries
- Checks tables, env names in OVERVIEW and the Paseo version. Does not check prose, Purpose text or hints.
- Issues #3, #4 and #6 are in sibling worktrees; leave their areas alone.

## Open questions
1. Fix "both queries" in README Setup? Default: no, note it in the PR.
2. Commit these plan files? Default: yes, as with the existing plan.

## Residual risks
- A sibling PR that adds a setting without docs fails this check after merge.
- With no CI, the check helps only when someone runs it.
- An env name removed from code can linger in OVERVIEW prose.
- The oldest Paseo version actually exercised stays unverified.

## Verification quick ref
```bash
npm run typecheck
npx tsc --noEmit --noUnusedLocals
npm run check:docs
git diff --check
```
Then run the mutation matrix from the plan in a scratch copy outside the repo.
