# Context: Jira List Views (Sprint / My Tasks), Workflow Tabs, Story Points & Branch-Key Fix

## Task
Migrate Feature 1 from `/Users/dinhmai/workspace/nvim-dev/jira.nvim` into `/Users/dinhmai/workspace/paseo-stuff/plugins/jira`: Current Sprint and My Tasks scopes, 5 workflow tabs, story points, full pagination, local search, list/detail status transitions, URL scheme normalization, and `_`-delimited branch key detection.

## Current behavior
- `IssuesScreen` only has 2 scopes (`mine`, `all`), 3 `statusCategory` chips (`In progress`, `To do`, `Done`), and sends every search query to Jira remotely.
- `server/jira-client.ts` fetches a single page (`maxResults: 50`), does not fetch story points, does not prepend `https://` to host-only URLs, and wraps `scopeJql` blindly in `(...) ORDER BY updated DESC`.
- Status transitions only exist inside the workspace header `TicketStatusPopover`.
- `shared/jira.ts` regex `/\b[A-Z][A-Z0-9]+-\d+\b/` fails on `feat/CORE-123_slug` because `_` is a word char.

## Target behavior
- 3 scopes: `Current sprint` (default, Bug>Story>Task + status sort), `My tasks` (updated desc), `Search all` (remote JQL, 50 max).
- `sprint` and `mine` paginate via `nextPageToken` (`maxResults: 100`) and filter locally by key/summary/context (exact key `ABC-123` still jumps via Jira).
- 5 workflow tabs: `General`, `Backlog`, `In Development`, `Ready For Review`, `Other`.
- Story points (`customfield_10206` default + env `JIRA_STORY_POINTS_FIELD` + fallbacks) shown in list and detail modal.
- Shared transition hook/list powers header popover, clickable row `StatusBadge` modal, and inline toggle inside `IssueDetailModal`.
- `findIssueKey` and `findLeadingBranchIssueKey` match both `-` and `_` delimiters safely on Hermes.

## Architecture decision
- Keep one RPC (`searchIssuesRpc`) for all 3 scopes; add a pure `shared/issue-list.ts` for workflow tabs, sorting, and local filtering.
- Extract `useIssueStatusTransitions`, `IssueTransitionList`, and `StatusTransitionModal` into `client/issue-transitions.tsx`; reuse in `TicketStatusPopover`, `IssuesScreen`, and inline in `IssueDetailModal` (avoiding stacked React Native modals).
- Keep `jiraSettings` at `version: 1` with Zod defaults so stored host settings survive upgrades cleanly.

## Start here
- `shared/jira.ts`
- `shared/settings.ts`
- `server/env.ts`
- `server/jira-client.ts`
- `client/issues-screen.tsx`
- `client/ticket-status-popover.tsx`
- `client/issue-detail-modal.tsx`
- `client/settings-screen.tsx`

## Key symbols
- `shared/jira.ts`: `issueScopeSchema`, `jiraIssueSchema`, `searchIssuesRpc`, `getIssueStatusRpc`, `transitionIssueRpc`, `findIssueKey`, `findLeadingBranchIssueKey`, `ISSUE_KEY_PATTERN`
- `shared/issue-list.ts` (new): `WorkflowTab`, `WORKFLOW_TABS`, `getIssueWorkflowTab`, `countIssuesByWorkflowTab`, `filterIssuesByQuery`, `filterIssuesByWorkflowTab`, `sortSprintIssues`, `sortIssuesByUpdated`
- `shared/settings.ts`: `jiraSettings`, `JiraSettings`
- `server/env.ts`: `ENV_NAMES`, `withEnvironmentDefaults`
- `server/jira-client.ts`: `DEFAULT_SCOPE_JQL`, `buildSearchJql`, `searchIssues`, `getSiteUrl`, `splitTrailingOrderBy`, `extractStoryPoints`
- `client/issue-transitions.tsx` (new): `MovedStatus`, `useIssueStatusTransitions`, `IssueTransitionList`, `StatusTransitionModal`
- `client/issues-screen.tsx`: `IssuesScreen`, `SCOPE_TABS`, `COLUMN_WIDTHS`
- `client/issue-detail-modal.tsx`: `IssueDetailModal`, `IssueDetail`, `InlineIssueTransitions`
- `client/ticket-status-popover.tsx`: `TicketStatusPopover`
- `client/settings-screen.tsx`: `JiraSettingsScreen`, `QUERY_FIELDS`

## Reuse map
- Transition RPCs: `getIssueStatusRpc`, `transitionIssueRpc` (`shared/jira.ts`)
- Badges/icons/colors: `StatusBadge`, `STATUS_CATEGORY_ICONS`, `getStatusColor` (`client/issue-visuals.tsx`)
- Host UI primitives: `Modal`, `ExternalLink`, `Icon`, `ScrollView`, `useToast` (`@getpaseo/plugin/client/ui`)
- Env fallback helper: `withEnvironmentDefaults`, `ENV_NAMES` (`server/env.ts`)

## Chunk checklist
- [ ] 1 Contracts, settings, env & Jira search client (`shared/jira.ts`, `shared/settings.ts`, `server/env.ts`, `server/jira-client.ts`)
- [ ] 2 Workflow-tab model, IssuesScreen views & Settings UI (`shared/issue-list.ts`, `client/issues-screen.tsx`, `client/settings-screen.tsx`)
- [ ] 3 Shared transitions UI, list/detail moves & detail Story Points (`client/issue-transitions.tsx`, `client/ticket-status-popover.tsx`, `client/issues-screen.tsx`, `client/issue-detail-modal.tsx`)

## Scout notes
- Local repo is `/Users/dinhmai/workspace/paseo-stuff/plugins/jira`, HEAD is `344ad50` (1 commit ahead of `origin/main` `4a8f428`, adding `server/env.ts` `.env` fallback).
- Paseo CLI version is `0.22.1`. `paseo plugin ls` shows `paseo-jira` is currently installed from managed registry `plugins.paseo.sh/tranhuywin/jira` (NOT this local folder).
- User's Neovim config (`~/.config/nvim/lua/plugins/workflow/jira.lua`) points at `/Users/dinhmai/workspace/nvim-dev/jira.nvim` with `default_project = 'CORE'`, `default_issuetype = 'Task'`.
- Commit `fabd2e6` confirms Hermes runtime constraints (no `toSorted`). Avoid regex lookbehind `(?<!...)` in `shared/` and `client/` too.
- `@getpaseo/plugin/client/react-native` is deprecated in favor of `@getpaseo/plugin/client/ui`. Use `@getpaseo/plugin/client/ui` in new files.

## Do not
- Do not add code comments in new or modified files (user absolute ban unless asked).
- Do not use em dashes anywhere in code, docs, or chat.
- Do not create or edit test files unless explicitly asked.
- Do not edit `README.md` or `OVERVIEW.md` unless asked.
- Do not remove the managed `paseo-jira` installation (`paseo plugin remove paseo-jira`) without asking the user first (it deletes saved settings).
- Do not use `toSorted`, regex lookbehind `(?<!...)`, DOM globals, HTML tags, `className`, `onClick`, or stacked `Modal` components.
- Do not add default `useMemo`/`useCallback` in new code unless needed for stability or measured perf.

## Scope boundaries
- Feature 1 only. Defer full issue detail (description/comments/attachments + `:Jira current`), story tasks/branch tasks, and bulk create to separate plans.
- Keep `suggestWorktreeNames` format unchanged (`<prefix>/<KEY>-<slug>`).

## Open questions
- None blocking Chunk 1-3. For live Paseo verification, confirm whether user prefers side-by-side `--id paseo-jira-dev` or replacing the managed `paseo-jira` install.

## Residual risks
- Existing saved `myIssuesJql` in `~/.paseo` will override the new `myIssuesJql` default until cleared or updated by the user.
- Transitions that require extra Jira screen fields still fail with Jira's error message (same limit as `TicketStatusPopover`).

## Verification quick ref
```bash
npm run typecheck
rg -n "document\.|window\.|localStorage|navigator\.|<[a-z]+[ >]|className=|onClick=" client/
rg -n "toSorted|\(\?<!" shared/ client/
paseo plugin install /Users/dinhmai/workspace/paseo-stuff/plugins/jira --id paseo-jira-dev
paseo plugin ls
paseo plugin logs paseo-jira-dev
```
