# Plan: Jira List Views (Sprint / My Tasks), Workflow Tabs, Story Points & Branch-Key Fix

**Plan sizing:** ~463 lines added, ~144 lines removed, net ~+319 lines. Complexity: **more complex** (adds Current Sprint and My Tasks scopes, Jira pagination, 5 workflow tabs, story points, and list/detail status transitions, partially offset by deduplicating transition UI across popover, list, and detail).

## Scope

Migrate Feature 1 from `jira.nvim` (`:Jira sprint_issues`, `:Jira tasks`, 5 workflow tabs, story points, quick transitions, URL scheme normalization, and `_`-delimited branch key detection) into `paseo-jira`.

**In scope:**
- Three scopes on `IssuesScreen`: **Current sprint** (default), **My tasks**, and **Search all**.
- Full `nextPageToken` pagination for **Current sprint** and **My tasks**; single-page `maxResults: 50` preserved for **Search all** and exact key lookup.
- Local substring search (`key`, `summary`, `context`) on **Current sprint** and **My tasks**, with automatic direct Jira lookup when typing an exact issue key (`ABC-123`). Remote JQL search preserved on **Search all**.
- Five workflow filter tabs matching `jira.nvim`: `General`, `Backlog`, `In Development`, `Ready For Review`, `Other` (replacing the 3 generic `statusCategory` chips).
- Scope-specific sorting: Bug > Story > Task > other + workflow status priority on **Current sprint**; newest `updatedAt` first on **My tasks**.
- Story points support: configurable `storyPointsField` setting (default `customfield_10206`, env `JIRA_STORY_POINTS_FIELD`, fallbacks `customfield_10016`, `customfield_10026`, `storyPointEstimate`), displayed in `IssuesScreen` and `IssueDetailModal`.
- Quick status transitions from `IssuesScreen` rows (via modal) and inline inside `IssueDetailModal`, sharing transition query/mutation UI with `TicketStatusPopover`.
- Hermes-safe branch issue-key matching supporting `jira.nvim`'s `feat/CORE-123_slug` underscore separator, plus host-only `siteUrl` normalization (`https://`).

**Out of scope (later features or explicitly excluded):**
- Full ticket detail body (ADF description, comments, attachments) and `:Jira current` workspace detail view (Feature 2).
- Story tasks and branch story tasks (Feature 3).
- Bulk create from Markdown, sprint picker, image upload, bulk linking (Feature 4).
- Changing `suggestWorktreeNames` branch format from `<prefix>/<KEY>-<slug>` to `_` (existing `featureBranchPrefix` setting already lets the user pick `feat`).
- Editing `README.md`, `OVERVIEW.md`, or adding/editing test files.

## Assumptions / unknowns / risks

- **Assumptions:**
  - Jira Cloud `POST /rest/api/3/search/jql` accepts `nextPageToken` in the JSON body and returns `nextPageToken` / `isLast` (standard Jira Cloud v3 enhanced search contract).
  - Keeping `jiraSettings` at `version: 1` with Zod `.default(...)` on new fields (`sprintJql`, `storyPointsField`) lets existing stored host settings in `~/.paseo` load without resetting saved credentials.
  - Existing users who already saved `myIssuesJql` in `~/.paseo` will keep their saved string until they edit or clear it; fresh/empty configs receive the new default (`assignee = currentUser() AND statusCategory != Done`).
  - **Deviation from `jira.nvim` (decided after review):** the My tasks scope keeps `statusCategory != Done` rather than `jira.nvim`'s narrower `status in ("Backlog", "In Development", "Blocked")`. The narrow JQL silently dropped 27 of 122 assigned tickets on a real site (Ready For Review, Icebox, To Do, QA Failed, Ready For Testing), so the broad query wins and `Current sprint` stays the default opening scope for focus.
- **Unknowns:**
  - Whether any custom Jira statuses on the user's site fall outside `jira.nvim`'s keyword rules (`blocked`, `on hold`, `waiting`, `in review`, `under review`, `ready for review`, `code review`, `peer review`, `review`, `development`, `progress`, `backlog`, `support`, `todo`, `to do`). Unmatched statuses fall back cleanly to `statusCategory` or `Other`.
  - Whether `paseo-jira` will be verified under a side-by-side dev runtime ID (`paseo-jira-dev`) or by replacing the currently installed managed registry plugin (`plugins.paseo.sh/tranhuywin/jira`).
- **Risks:**
  - **Managed plugin install pitfall:** `paseo plugin ls` shows `paseo-jira` is currently a managed registry install (`plugins.paseo.sh/tranhuywin/jira`). Running `paseo plugin reload paseo-jira` will NOT load edits from `/Users/dinhmai/workspace/paseo-stuff/plugins/jira`, and running `paseo plugin remove paseo-jira` deletes saved host settings (must ask user first).
  - **Hermes compatibility:** Paseo mobile/desktop runs Hermes. Never use `Array.prototype.toSorted` or regex lookbehind `(?<!...)` in `shared/` or `client/`.
  - **Nested modals on React Native:** Opening a transition `Modal` on top of `IssueDetailModal` can break overlay/focus on mobile. Transitions inside `IssueDetailModal` must render inline, not in a second `Modal`.
  - **JQL with `ORDER BY`:** If a user pastes JQL containing `ORDER BY ...` into `sprintJql`, `myIssuesJql`, or `searchScopeJql`, wrapping it in `(...) AND ... ORDER BY updated DESC` causes a Jira 400 syntax error unless trailing `ORDER BY` is split out first.

## Executive snapshot

| Dimension | Current (`paseo-jira`) | Target (after Feature 1) |
| --- | --- | --- |
| Scopes | 2 (`Assigned to me`, `Search all`) | 3 (`Current sprint` default, `My tasks`, `Search all`) |
| Pagination | Single page, hard cap 50 | Full `nextPageToken` paging (`maxResults: 100`) for `sprint` and `mine`; 50-item single page for `all` |
| Search | Remote JQL on all scopes | Instant local filter on `sprint` and `mine` (exact key still hits Jira); remote JQL on `all` |
| Status filters | 3 `statusCategory` chips (`In progress`, `To do`, `Done`) | 5 workflow tabs (`General`, `Backlog`, `In Development`, `Ready For Review`, `Other`) |
| Sorting | Status category only | `sprint`: Bug > Story > Task + status priority; `mine`: newest `updatedAt` desc |
| Story points | Not fetched or shown | Configurable `storyPointsField` (`customfield_10206` + fallbacks), shown in list + detail |
| Transitions | Workspace header popover only | Header popover + clickable row `StatusBadge` modal + inline toggle in `IssueDetailModal` |
| Branch key regex | Misses `feat/CORE-123_slug` (`\b` breaks on `_`) | Matches `-` and `_` delimiters, Hermes-safe (no lookbehind) |

## What

1. **Extend shared contracts and settings** (`shared/jira.ts`, `shared/settings.ts`, `server/env.ts`):
   - Add `"sprint"` to `issueScopeSchema` and `storyPoints: z.number().nullable()` to `jiraIssueSchema`.
   - Fix `findIssueKey` and `findLeadingBranchIssueKey` in `shared/jira.ts` to match `_`-delimited keys without regex lookbehind.
   - Add `sprintJql` (default `assignee = currentUser() AND sprint in openSprints()`, env `JIRA_SPRINT_JQL`) and `storyPointsField` (default `customfield_10206`, env `JIRA_STORY_POINTS_FIELD`), and update `myIssuesJql` default to `assignee = currentUser() AND statusCategory != Done`.
2. **Upgrade Jira search client** (`server/jira-client.ts`):
   - Prepend `https://` to host-only `siteUrl`.
   - Safely split any user-supplied trailing `ORDER BY` clause before parenthesizing JQL filters.
   - Request and resolve story points (preserving `0` as a valid number).
   - Loop `nextPageToken` pagination for `sprint` and `mine` scopes (deduplicating keys and stopping on repeated token or `isLast: true`).
3. **Add pure workflow-tab and sorting module** (`shared/issue-list.ts`):
   - Port `jira.nvim`'s 5 workflow tabs, exact status-classification precedence, counts, local query filter (`key`, `summary`, `context`), sprint sort, and updated-time sort.
4. **Upgrade `IssuesScreen` and `JiraSettingsScreen`** (`client/issues-screen.tsx`, `client/settings-screen.tsx`):
   - Add **Current sprint** (default), **My tasks**, and **Search all** tabs.
   - Replace status category chips with the 5 workflow tabs (wrapping cleanly on compact viewports).
   - Filter locally on `sprint`/`mine` unless the query matches `ISSUE_KEY_PATTERN`.
   - Show story points column on wide layout and inline `· {sp} SP` on compact layout.
   - Expose `Sprint JQL` and `Story points field` in Settings.
5. **Share status transition UI across header popover, list, and detail** (`client/issue-transitions.tsx`, `client/ticket-status-popover.tsx`, `client/issues-screen.tsx`, `client/issue-detail-modal.tsx`):
   - Extract `useIssueStatusTransitions` and `IssueTransitionList`, plus `StatusTransitionModal`.
   - Refactor `TicketStatusPopover` to use them.
   - Make each row's `StatusBadge` open `StatusTransitionModal`.
   - Add `Story points` row and clickable `StatusBadge` -> inline `InlineIssueTransitions` inside `IssueDetailModal`.

## How

**Architecture decision:**
- **Ownership & boundaries:**
  - `shared/jira.ts`: Zod RPC contracts and branch-key parsing only.
  - `shared/issue-list.ts`: Pure, side-effect-free workflow tab classification, counting, filtering, and sorting (no React, no Node APIs, Hermes-safe).
  - `server/jira-client.ts` + `server/env.ts`: All Jira REST calls, `.env`/env fallback, URL normalization, JQL composition, story-point extraction, and `nextPageToken` pagination.
  - `client/issue-transitions.tsx`: Owns transition query/mutation hook (`useIssueStatusTransitions`), pure transition list (`IssueTransitionList`), and list-level modal (`StatusTransitionModal`).
  - `client/issues-screen.tsx`, `client/issue-detail-modal.tsx`, `client/ticket-status-popover.tsx`: Keep their own layout/ownership and compose the shared transition pieces instead of duplicating RPC mutations or merging unrelated components.
- **Why not alternatives:**
  - **No client-side pagination buttons (`n`/`p` 10-per-page like `jira.nvim`):** Paseo renders a virtualized `FlatList`; scrolling beats manual 10-row paging while total counts stay visible on the `General` tab.
  - **No separate RPC per scope:** Reusing `searchIssuesRpc` with `scope: "sprint" | "mine" | "all"` keeps one server entry point and one TanStack Query cache namespace (`["issues", scope, remoteQuery]`).
  - **No stacked modal inside `IssueDetailModal`:** Inline `InlineIssueTransitions` mounted only when toggled avoids React Native nested-modal glitches and avoids fetching `/transitions` unless the user asks to move the ticket.
  - **No automatic closing of `IssueDetailModal` on status move:** Keeping `statusOverride` local inside `IssueDetail` (keyed by `issue.key`) updates the badge immediately even if the moved ticket leaves the current JQL scope after background refetch.

## Flow

**End-to-end steps:**
1. **Entry & load:** User opens the Jira screen. Default scope is `"sprint"` (`Current sprint`), workflow tab is `"general"`, query is `""`. `useQuery(["issues", "sprint", ""])` calls `searchIssuesRpc`.
2. **Server fetch:** `index.server.ts` resolves settings via `withEnvironmentDefaults`, calls `searchIssues`. `buildSearchJql` splits any trailing `ORDER BY`, wraps the filter clause, and appends `ORDER BY`. For `"sprint"` / `"mine"`, `searchIssues` loops `POST /rest/api/3/search/jql` with `maxResults: 100` until `nextPageToken` is absent or `isLast === true`, mapping `storyPoints` from the configured custom field + fallbacks.
3. **Search & tab filtering:**
   - On `"sprint"` / `"mine"`: non-key text filters `allIssues` locally (key, summary, context) with zero network latency; workflow tab counts update from the filtered list. Typing an exact key (`CORE-123`) sets `remoteQuery = "CORE-123"` and fetches `key = CORE-123` directly.
   - On `"all"`: debounced query runs remote JQL (`(searchScopeJql) AND text ~ "..."` or `key = ...`), 50 results max.
4. **Sorting:** `"sprint"` sorts via `sortSprintIssues`; `"mine"` sorts via `sortIssuesByUpdated`; `"all"` keeps Jira's `updated DESC` order.
5. **Transition from list:** Clicking a row's `StatusBadge` calls `event.stopPropagation()` and opens `StatusTransitionModal`. `useIssueStatusTransitions` fetches `getIssueStatusRpc`. Selecting a target status runs `transitionIssueRpc`, invalidates `["issue-status", key]` and `["issues"]`, shows a success toast, and closes the modal.
6. **Detail & inline transition:** Clicking a row opens `IssueDetailModal`, showing `Story points` alongside metadata. Clicking the modal's `StatusBadge` toggles `InlineIssueTransitions`, which lazily queries transitions, runs `transitionIssueRpc`, updates local `statusOverride`, collapses the transition list, invalidates `["issues"]`, and toasts.
7. **Errors & cancellation:** Jira auth/JQL/transition errors render inline (with "Open Jira settings" link on list errors). Closing modals or switching scopes resets transient filter/override state cleanly.

### Current flow

```mermaid
flowchart TD
  U1["User opens Jira screen"] --> S1["IssuesScreen (scope: mine | all)"]
  S1 --> Q1["useQuery searchIssuesRpc (every query hits Jira)"]
  Q1 --> J1["server/jira-client.ts searchIssues (single page max 50)"]
  J1 --> F1["IssuesScreen filters 3 statusCategory chips"]
  F1 --> D1["Click row -> IssueDetailModal (metadata + worktree only)"]
  W1["Workspace branch/title"] --> R1["findIssueKey (/\\b...\\b/ misses KEY_slug)"]
  R1 --> P1["Header TicketStatusPopover (only place to move status)"]
```

### Target flow

```mermaid
flowchart TD
  U2["User opens Jira screen"] --> S2["IssuesScreen (scope: sprint | mine | all)"]
  S2 --> K2{"Exact key or scope == all?"}
  K2 -- "Yes" --> Q2A["searchIssuesRpc (remote JQL, single page max 50)"]
  K2 -- "No (sprint / mine)" --> Q2B["searchIssuesRpc (query '', paged nextPageToken)"]
  Q2B --> L2["shared/issue-list.ts local filter + 5 workflow tabs + sort"]
  Q2A --> L2
  L2 --> ROW["Row shows Key, Title, SP, clickable StatusBadge, Updated, Estimate, Start"]
  ROW -- "Click StatusBadge" --> TM["StatusTransitionModal -> useIssueStatusTransitions"]
  ROW -- "Click row" --> DM["IssueDetailModal (shows SP + clickable StatusBadge)"]
  DM -- "Click StatusBadge" --> IT["InlineIssueTransitions (lazy fetch) -> statusOverride"]
  W2["Workspace branch/title"] --> R2["findIssueKey (matches - and _ without lookbehind)"]
  R2 --> P2["TicketStatusPopover -> useIssueStatusTransitions + IssueTransitionList"]
```

## Files

| Path | Action | Symbols | Why |
| --- | --- | --- | --- |
| `shared/jira.ts` | Modify | `issueScopeSchema`, `jiraIssueSchema`, `EMBEDDED_ISSUE_KEY_PATTERN`, `LEADING_ISSUE_KEY_PATTERN`, `findIssueKey`, `findLeadingBranchIssueKey` | Add `"sprint"` scope, `storyPoints` field, and Hermes-safe `_` branch-key matching |
| `shared/issue-list.ts` | Create | `WorkflowTab`, `WORKFLOW_TABS`, `getIssueWorkflowTab`, `countIssuesByWorkflowTab`, `filterIssuesByQuery`, `filterIssuesByWorkflowTab`, `sortSprintIssues`, `sortIssuesByUpdated` | Pure workflow-tab rules, local search, and scope sorting ported from `jira.nvim` |
| `shared/settings.ts` | Modify | `jiraSettings` | Add `sprintJql`, `storyPointsField`, update `myIssuesJql` default |
| `server/env.ts` | Modify | `ENV_NAMES`, `withEnvironmentDefaults` | Add `JIRA_SPRINT_JQL` and `JIRA_STORY_POINTS_FIELD` `.env`/env fallbacks |
| `server/jira-client.ts` | Modify | `DEFAULT_SCOPE_JQL`, `getSiteUrl`, `splitTrailingOrderBy`, `extractStoryPoints`, `buildSearchJql`, `searchIssues` | Normalize host-only URL, safe `ORDER BY` handling, story points fields, `nextPageToken` pagination |
| `client/settings-screen.tsx` | Modify | `QUERY_FIELDS` | Expose `Sprint JQL` and `Story points field` settings, update `My issues JQL` hint |
| `client/issue-transitions.tsx` | Create | `MovedStatus`, `useIssueStatusTransitions`, `IssueTransitionList`, `StatusTransitionModal` | Shared transition query/mutation hook, presentational list, and row-triggered modal |
| `client/ticket-status-popover.tsx` | Modify | `TicketStatusPopover` | Reuse `useIssueStatusTransitions` and `IssueTransitionList` |
| `client/issues-screen.tsx` | Modify | `SCOPE_TABS`, `COLUMN_WIDTHS`, `IssuesScreen` | 3 scopes, 5 workflow tabs, local search on `sprint`/`mine`, SP display, clickable row status modal |
| `client/issue-detail-modal.tsx` | Modify | `InlineIssueTransitions`, `IssueDetail` | Show `Story points` row and toggleable inline status transitions on `StatusBadge` |

**Reuse:**
- `getIssueStatusRpc`, `transitionIssueRpc`, `searchIssuesRpc`, `ISSUE_KEY_PATTERN` from `shared/jira.ts`
- `withEnvironmentDefaults`, `ENV_NAMES` from `server/env.ts`
- `StatusBadge`, `STATUS_CATEGORY_ICONS`, `getStatusColor`, `IssueTypeIcon`, `AssigneeAvatar`, `EstimateSummary` from `client/issue-visuals.tsx`
- `Modal`, `ExternalLink`, `Icon`, `ScrollView`, `useToast` from `@getpaseo/plugin/client/ui`

**Read first:**
- `shared/jira.ts`
- `shared/settings.ts`
- `server/env.ts`
- `server/jira-client.ts`
- `client/issues-screen.tsx`
- `client/ticket-status-popover.tsx`
- `client/issue-detail-modal.tsx`
- `client/settings-screen.tsx`

## Chunks

| # | Title | Goal | Files | Symbols | Verify | Depends |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Contracts, settings, env & Jira search client | Add `sprint` scope, `storyPoints`, `_` branch-key fix, `sprintJql`/`storyPointsField` settings + env, URL normalization, safe `ORDER BY`, and `nextPageToken` pagination | `shared/jira.ts`, `shared/settings.ts`, `server/env.ts`, `server/jira-client.ts` | `issueScopeSchema`, `jiraIssueSchema`, `findIssueKey`, `findLeadingBranchIssueKey`, `jiraSettings`, `ENV_NAMES`, `withEnvironmentDefaults`, `DEFAULT_SCOPE_JQL`, `buildSearchJql`, `searchIssues` | `npm run typecheck` | none |
| 2 | Workflow-tab model, IssuesScreen views & Settings UI | Port `jira.nvim` 5 workflow tabs + sorters + local search, add `Current sprint`/`My tasks`/`Search all`, render Story Points, expose new settings inputs | `shared/issue-list.ts`, `client/issues-screen.tsx`, `client/settings-screen.tsx` | `WORKFLOW_TABS`, `getIssueWorkflowTab`, `countIssuesByWorkflowTab`, `filterIssuesByQuery`, `filterIssuesByWorkflowTab`, `sortSprintIssues`, `sortIssuesByUpdated`, `IssuesScreen`, `QUERY_FIELDS` | `npm run typecheck` + `rg` client DOM audit | 1 |
| 3 | Shared transitions UI, list/detail moves & detail Story Points | Extract shared transition hook/list/modal, refactor header popover, add clickable row `StatusBadge` modal, add `Story points` row and inline transition toggle in detail modal | `client/issue-transitions.tsx`, `client/ticket-status-popover.tsx`, `client/issues-screen.tsx`, `client/issue-detail-modal.tsx` | `useIssueStatusTransitions`, `IssueTransitionList`, `StatusTransitionModal`, `TicketStatusPopover`, `IssuesScreen`, `InlineIssueTransitions`, `IssueDetail` | `npm run typecheck` + `rg` client DOM audit + live Paseo plugin check | 2 |

## Implementation steps

### Chunk 1: Contracts, settings, env & Jira search client
1. **`shared/jira.ts`**:
   - Add `storyPoints: z.number().nullable()` to `jiraIssueSchema`.
   - Update `issueScopeSchema` to `z.enum(["sprint", "mine", "all"])`.
   - Replace `EMBEDDED_ISSUE_KEY_PATTERN` with `/(?:^|[^A-Za-z0-9])([A-Z][A-Z0-9]+-\d+)(?![A-Za-z0-9])/` and update `findIssueKey` to return `text.match(EMBEDDED_ISSUE_KEY_PATTERN)?.[1] ?? null`.
   - Replace `LEADING_ISSUE_KEY_PATTERN` with `/^[a-z][a-z0-9]+-\d+(?=[-_]|$)/i`.
2. **`shared/settings.ts`**:
   - Add `sprintJql: z.string().default("assignee = currentUser() AND sprint in openSprints()")`.
   - Update `myIssuesJql` default to `'assignee = currentUser() AND statusCategory != Done'`.
   - Add `storyPointsField: z.string().default("customfield_10206")`.
   - Keep `version: 1`.
3. **`server/env.ts`**:
   - Add `sprintJql: "JIRA_SPRINT_JQL"` and `storyPointsField: "JIRA_STORY_POINTS_FIELD"` to `ENV_NAMES`.
   - Populate `sprintJql` and `storyPointsField` in `withEnvironmentDefaults`.
4. **`server/jira-client.ts`**:
   - Update `getSiteUrl`: trim, strip trailing slashes, prepend `https://` if non-empty and not starting with `http://` or `https://`.
   - Update `DEFAULT_SCOPE_JQL`:
     - `sprint: "assignee = currentUser() AND sprint in openSprints()"`
     - `mine: 'assignee = currentUser() AND statusCategory != Done'`
     - `all: "updated >= -20d"`
   - Add `splitTrailingOrderBy(jql: string)` to split a trailing top-level `ORDER BY ...` clause (`/^(.*?)\s+(ORDER\s+BY\s+.+)$/is`) so `buildSearchJql` wraps only the filter expression in `(...)` and appends the preserved `ORDER BY` (or defaults to `ORDER BY updated DESC`).
   - Add `STORY_POINT_FALLBACK_FIELDS = ["customfield_10016", "customfield_10026", "storyPointEstimate"]`, compute deduplicated `searchFields(settings)` including `settings.storyPointsField.trim() || "customfield_10206"`, and add `extractStoryPoints(fields, configuredField)` returning the first finite `number` (allowing `0`) or `null`.
   - Update `JiraSearchResponse` to include `nextPageToken?: string`, `isLast?: boolean`, and `[field: string]: unknown` on `fields`.
   - Update `searchIssues`: when `scope === "all"` or `ISSUE_KEY_PATTERN.test(query.trim())`, fetch a single page (`maxResults: 50`); otherwise (`sprint` / `mine`) loop `POST /rest/api/3/search/jql` with `maxResults: 100` and `nextPageToken` until `!response.nextPageToken || response.isLast === true` (stopping early if a token repeats), deduplicating by `key`.

### Chunk 2: Workflow-tab model, IssuesScreen views & Settings UI
1. **Create `shared/issue-list.ts`** (no code comments, no `toSorted`):
   - Define `WorkflowTab` and `WORKFLOW_TABS`:
     - `{ id: "general", label: "General" }`
     - `{ id: "backlog", label: "Backlog" }`
     - `{ id: "in_development", label: "In Development" }`
     - `{ id: "ready_for_review", label: "Ready For Review" }`
     - `{ id: "other", label: "Other" }`
   - Implement `getIssueWorkflowTab(issue)` matching `jira.nvim`'s exact precedence:
     1. `statusCategory === "done"` -> `"other"`
     2. status matches `blocked`, `on hold`, `waiting` -> `"backlog"`
     3. status matches `in review`, `under review` -> `"in_development"`
     4. status matches `ready for review`, `code review`, `peer review`, or `review` -> `"ready_for_review"`
     5. status matches `development`, `progress`, or `statusCategory === "indeterminate"` -> `"in_development"`
     6. `statusCategory === "new"` or status matches `backlog`, `support`, `todo`, `to do` -> `"backlog"`
     7. else `"other"`
   - Implement `countIssuesByWorkflowTab(issues)`, `filterIssuesByQuery(issues, query)` (case-insensitive substring match against `key`, `summary`, `context`), `filterIssuesByWorkflowTab(issues, tab)`.
   - Implement `sortSprintIssues(issues)` (Bug=1, Story=2, Task=3, else=4; Bug status: backlog=1, development=2, review=3, else=4; non-Bug status: development/progress/indeterminate=1, new/backlog/support/todo/to do=2, done=3, else=4; tie-break `key` ascending) and `sortIssuesByUpdated(issues)` (`updatedAt` desc, tie-break `key` desc).
2. **Update `client/issues-screen.tsx`**:
   - Change `SCOPE_TABS` to `sprint` ("Current sprint"), `mine` ("My tasks"), `all` ("Search all"). Default `scope` state to `"sprint"`.
   - Replace `statusFilter` (`StatusFilter`) with `workflowTab` (`WorkflowTab`, default `"general"`). Reset to `"general"` when switching scope.
   - Compute `trimmedQuery = query.trim()`, `debouncedTrimmed = debouncedQuery.trim()`, `isKeyLookup = ISSUE_KEY_PATTERN.test(debouncedTrimmed)`, and `remoteQuery = scope === "all" ? debouncedQuery : isKeyLookup ? debouncedTrimmed : ""`.
   - Query `["issues", scope, remoteQuery]` calling `searchIssues({ scope, query: remoteQuery })`.
   - Derive `searchedIssues = scope === "all" || isKeyLookup ? allIssues : filterIssuesByQuery(allIssues, trimmedQuery)`.
   - Derive `countsByTab = countIssuesByWorkflowTab(searchedIssues)` and `filteredIssues = filterIssuesByWorkflowTab(searchedIssues, workflowTab)`.
   - Sort `visibleIssues`: `scope === "sprint" ? sortSprintIssues(filteredIssues) : scope === "mine" ? sortIssuesByUpdated(filteredIssues) : filteredIssues`.
   - Allow toolbar chip rows to wrap (`flexWrap: "wrap"`) so 5 tabs fit cleanly on compact screens.
   - Add `sp: 44` to `COLUMN_WIDTHS`; render `SP` header + cell (`item.storyPoints !== null ? String(item.storyPoints) : "-"`) in wide mode, and append `· ${item.storyPoints} SP` to the compact subtitle when `item.storyPoints !== null`.
3. **Update `client/settings-screen.tsx`**:
   - Add `sprintJql` and `storyPointsField` entries to `QUERY_FIELDS`, and update the `myIssuesJql` hint to document the new default.

### Chunk 3: Shared transitions UI, list/detail moves & detail Story Points
1. **Create `client/issue-transitions.tsx`** (import Paseo UI from `@getpaseo/plugin/client/ui`):
   - Export `MovedStatus = { status: string; statusCategory: StatusCategory }`.
   - Export `useIssueStatusTransitions({ issueKey, onMoved })`: runs `useQuery({ queryKey: ["issue-status", issueKey], queryFn: () => getIssueStatus({ key: issueKey }) })`, deduplicates transitions by `toStatus`, runs `useMutation` for `transitionIssueRpc`, invalidates `["issue-status", issueKey]` and `["issues"]`, and invokes `onMoved({ status: option.toStatus, statusCategory: option.toStatusCategory })`.
   - Export `IssueTransitionList({ theme, issueKey, transitions, isLoading, loadError, isMoving, moveError, onSelect })`: renders `"MOVE TO"`, loading/empty/error states, and `ScrollView` of hoverable `TransitionRow`s.
   - Export `StatusTransitionModal({ theme, issue, onClose })`: renders a `Modal` showing issue type/summary, current `StatusBadge`, `ExternalLink`, and `IssueTransitionList`, toasting `Moved ${issue.key} to ${status}` and calling `onClose()` on success.
2. **Update `client/ticket-status-popover.tsx`**:
   - Replace inline query/mutation/`TransitionRow` code with `useIssueStatusTransitions` and `IssueTransitionList`, preserving popover width, header (`issueKey` + `ExternalLink` + `StatusBadge`), `onMoved(status)`, and `close()`.
3. **Update `client/issues-screen.tsx`**:
   - Add `transitionIssue` state (`JiraIssue | null`).
   - Wrap row `StatusBadge` in a `Pressable` with `onPress={(event) => { event.stopPropagation(); setTransitionIssue(item); }}`.
   - Render `<StatusTransitionModal theme={theme} issue={transitionIssue} onClose={() => setTransitionIssue(null)} />`.
4. **Update `client/issue-detail-modal.tsx`**:
   - Add `MetaRow` for `Story points` (`issue.storyPoints !== null ? String(issue.storyPoints) : "None"`).
   - Keep local `statusOverride: MovedStatus | null` and `showTransitions: boolean` inside `IssueDetail` (automatically reset per issue via `key={issue.key}`).
   - Wrap the header `StatusBadge` in a `Pressable` that toggles `showTransitions` (with a small `ChevronDown`/`ChevronUp` icon).
   - When `showTransitions` is true, mount `InlineIssueTransitions`, which calls `useIssueStatusTransitions` and renders `IssueTransitionList` inside a bordered `View`; on success updates `statusOverride`, closes the inline panel, and shows a toast.

## TODO

1. Implement Chunk 1: shared contracts, settings, env fallbacks, branch-key regex fix, and Jira search pagination + story points (`shared/jira.ts`, `shared/settings.ts`, `server/env.ts`, `server/jira-client.ts`).
2. Implement Chunk 2: pure workflow-tab/sort/filter model, `IssuesScreen` scopes/tabs/local search/story points, and `JiraSettingsScreen` fields (`shared/issue-list.ts`, `client/issues-screen.tsx`, `client/settings-screen.tsx`).
3. Implement Chunk 3: shared transitions hook/list/modal, `TicketStatusPopover` refactor, clickable row transitions, and `IssueDetailModal` story points + inline transitions (`client/issue-transitions.tsx`, `client/ticket-status-popover.tsx`, `client/issues-screen.tsx`, `client/issue-detail-modal.tsx`).

## Edge cases / security concerns

- **Story points equal to `0`:** Use `typeof value === "number" && Number.isFinite(value)` instead of truthiness so `0` story points render as `0`, not `-`.
- **Jira pagination loop safety:** Track seen `nextPageToken` values in a `Set<string>` and break if Jira returns a repeated token.
- **User JQL with `ORDER BY`:** `splitTrailingOrderBy` handles case-insensitive `ORDER BY` and avoids invalid `( ... ORDER BY ... ) ORDER BY updated DESC`.
- **Empty search vs whitespace:** Trim before checking `ISSUE_KEY_PATTERN` and local filtering so whitespace does not trigger remote calls or hide rows.
- **Duplicate transition targets:** Deduplicate transitions by `toStatus` (same rule `TicketStatusPopover` already uses).
- **Transitions requiring Jira screen fields:** Jira returns HTTP 400; surface `moveError.message` inline inside the modal/inline panel without closing it.
- **No credentials logged or leaked to client:** `siteUrl`, `email`, and `apiToken` stay daemon-side; `JIRA_SPRINT_JQL` and `JIRA_STORY_POINTS_FIELD` carry no secrets.
- **Cross-platform safety:** Zero DOM APIs, HTML tags, `toSorted`, or regex lookbehind in `shared/` or `client/`.

## Verification / tests

- **After every chunk:**
  - `npm run typecheck` (must exit 0 with zero errors).
- **After Chunks 2 and 3 (client platform audit):**
  - `rg -n "document\.|window\.|localStorage|navigator\.|<[a-z]+[ >]|className=|onClick=" client/` (must return no matches).
  - `rg -n "toSorted|\(\?<!" shared/ client/` (must return no matches).
- **Live Paseo verification (after Chunk 3):**
  - Because `paseo-jira` is currently installed from the managed registry (`plugins.paseo.sh/tranhuywin/jira`), do NOT remove it without asking the user (removing deletes saved settings). Either install side-by-side:
    ```bash
    paseo plugin install /Users/dinhmai/workspace/paseo-stuff/plugins/jira --id paseo-jira-dev
    paseo plugin ls
    paseo plugin logs paseo-jira-dev
    ```
    or ask the user before replacing `paseo-jira`.
  - Exercise in Paseo UI (wide desktop, compact window, dark theme):
    1. Open Jira screen: verify **Current sprint** loads by default, all 5 workflow tabs show counts, story points render, and local search filters immediately without refetching.
    2. Type an exact key (e.g. `CORE-123`) in **Current sprint** and verify direct lookup works; switch to **My tasks** (sorted newest first) and **Search all**.
    3. Click a row `StatusBadge`, move status, confirm toast + list refresh; open `IssueDetailModal`, confirm `Story points` row and inline status move.
    4. Open a workspace on a `feat/<KEY>_<slug>` branch and verify the header `TicketStatusPopover` appears and moves status.
- **Tests policy:** Do not create or edit test files unless the user explicitly asks for tests.

## Success criteria

- `IssuesScreen` opens on **Current sprint**, switches cleanly between **Current sprint**, **My tasks**, and **Search all**, and filters across all 5 `jira.nvim` workflow tabs with accurate counts.
- Story points display in both the ticket list and detail modal using `storyPointsField` (`customfield_10206` default) with fallbacks.
- Tickets can be transitioned directly from list rows, detail modal (inline), and workspace header popover without duplicated transition logic.
- Branches formatted as `feat/CORE-123_slug` and `fix/core-123_slug` are recognized by `findIssueKey` / `findLeadingBranchIssueKey` and show the workspace header status button.
- `npm run typecheck` passes cleanly, client DOM/Hermes audits return zero hits, and the plugin runs cleanly in Paseo.
