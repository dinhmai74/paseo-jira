# Plan: Story Tasks and Branch Tasks (issue #3)

**Plan sizing:** roughly 300 lines added and 70 removed across 11 files, 2 of them new. Complexity: medium. The resolution rule and the screen-param handling carry the risk; the rest reuses existing code.

## Scope

Parity with `:Jira story_tasks [KEY]` and `:Jira branch_tasks` from `jira.nvim`.

**In scope**
- A daemon RPC that resolves a ticket to its Stories, then lists the tasks around those Stories.
- A Story tasks section in the full-width ticket pane, next to Children, with an Only me / All assignees toggle.
- A workspace Command Center item, `Jira: branch tasks`.
- The matching README and OVERVIEW lines.

**Out of scope**
- The narrow ticket dialog. It has no Children section today and gets no Story tasks either.
- A row shortcut like `R` in the sprint list. Opening the ticket already shows the section.
- Local search, workflow tabs or page controls inside the section.
- Multi-level Back. The pane keeps one parent today and that stays.
- Any Jira write, version bump, new dependency or test runner.

## Assumptions / unknowns / risks

**Assumptions**
- The Lua wins where it and the issue text differ (instruction in the brief).
- The section defaults to **Only me**, as the Lua does. Children keeps its own default of showing everyone.

**Unknowns to confirm during chunk 1, with a read-only probe**
- That `GET /rest/api/3/issue/<KEY>?fields=issuetype,parent` returns `fields.parent.key` on this site.
- That `issue in linkedIssues("KEY")` is accepted by `POST /rest/api/3/search/jql`. The Lua sends the same JQL by GET.
- Jira variables are set in this shell's environment. The probe would print counts and issue types only, never keys, summaries or the token.

**Differences between the Lua and the issue text or brief**

| Topic | Issue or brief | Lua | Plan |
| --- | --- | --- | --- |
| Discovery requests | One search, at most two requests to resolve | Pages discovery until no token remains | Page it. This is two requests unless a ticket links to more than 100 Stories |
| Parent check | Parent only when it is a Story | Sends any parent key; `issuetype = "Story"` in the JQL filters it | Same as the Lua, with no client-side type check |
| Toggle | Must not refetch everything | Reuses the resolved Stories | The approved `{ key, onlyMine }` input carries no Stories, so the first view of each mode resolves again. Returning to a mode shows its cached rows |

**Risks**
- Three sibling branches are open. #4 also edits `index.client.tsx`, `index.server.ts` and probably `shared/jira.ts` and `server/jira-client.ts`; #7 edits the README. Small additive edits keep conflicts simple.
- The UI cannot be seen from here, so its appearance stays unverified.

## Executive snapshot

| Dimension | Current | Target |
| --- | --- | --- |
| Related work in a ticket | Children only (`parent = KEY`) | Children, plus tasks around the resolved Stories |
| Linked issues | Not shown | One hop, through Stories only |
| Assignee filter | Children: Only mine switch | Same for Children; Story tasks: Only me / All assignees |
| Branch command | `Jira: current ticket` | Adds `Jira: branch tasks` |
| Branch without a key | Opens the plain list, no explanation | `Jira: branch tasks` opens the list with a message; `Jira: current ticket` is unchanged |
| Branch key lookup | Same expression written in two files | One shared function |

## What

**Current behavior**
- Opening a ticket shows `ChildIssuesSection`, which walks the parent tree only. A Task linked to a Story never shows its sibling work.
- `Jira: current ticket` finds the key in the branch, then the title, then a leading lowercase branch key, and opens `IssuesScreen` with `params.issue`.
- Known bug: `IssueDetailPane` builds `ChildrenSection` as a new component on every render. React then remounts it, so the Only mine switch and Show more reset whenever the screen re-renders.

**Desired behavior**
- The ticket pane shows `STORY TASKS (n)`, the resolved Story keys, the toggle, and the task rows.
- Loading, error, empty and nothing-resolved each have their own text.
- Clicking a row opens it in the pane, and Back returns to the ticket.
- `Jira: branch tasks` opens the branch's ticket with Story tasks above the description, so no scrolling is needed.

## How

**Architecture decision: resolve in the daemon behind one RPC, and render through a stable element slot in the existing ticket body.**

- **Ownership.** `server/jira-client.ts` owns the rule, the JQL and the exclusions. The client never sees or builds JQL.
- **Data shape.** `resolveStoryTasksRpc` takes `{ key, onlyMine }` and returns `{ storyKeys: string[], issues: JiraIssue[] }`. Empty `storyKeys` means nothing resolved. Non-empty `storyKeys` with empty `issues` means the Stories have no matching tasks.
- **State.** `StoryTasksSection` owns `onlyMine`. React Query owns the results under `["story-tasks", key, onlyMine]`. `IssueDetailBody` is keyed by ticket, so the toggle resets when another ticket opens.
- **Composition.** `IssueDetailBody` gains `storyTasks?: ReactNode` and `storyTasksFirst?: boolean`. An element keeps its state across renders, which avoids the remount bug above. `ChildrenSection` stays as it is, because the brief says Children must not change. The bug goes in the PR notes.
- **Shared rows.** The row, the Show more control and the toggle chip move out of `child-issues-section.tsx` into `client/related-issues.tsx`, and both sections use them.
- **In view.** Placing the section above the description beats scrolling to it, because the description and comments load later and would move the target.
- **No key.** Command contexts have no toast. The command opens the screen with `view` and no `issue`, and the screen shows the message.

**Not used**
- Extending `listChildIssues`: it is a different relation with a different default.
- A new screen: the pane already has Back, the ticket body and the starter.
- Discovery through `issuelinks` on the source issue: the Lua resolves through JQL, and this avoids a second rule.

**Exact JQL** (source `ABC-2`, parent `ABC-1`, resolved Stories `ABC-1` and `ABC-9`)

```text
issuetype = "Story" AND (issue in linkedIssues("ABC-2") OR key = "ABC-1")

((parent = "ABC-1" OR parent = "ABC-9") OR (issue in linkedIssues("ABC-1") OR issue in linkedIssues("ABC-9"))) AND key not in ("ABC-1", "ABC-9", "ABC-2") AND assignee = currentUser()
```

All assignees drops the last clause. A Story source excludes only itself.

## Flow

1. **Entry.** The user opens any ticket in the pane, or runs `Jira: branch tasks` in a workspace.
2. **Branch lookup.** `findWorkspaceIssueKey({ branch, title })` returns a key or null. With a key, the screen opens with `{ issue, view: "story-tasks" }`. Without one it opens with `{ view: "story-tasks" }` and shows "No Jira key in this workspace's branch or title."
3. **Loading.** The section shows "Loading story tasks…".
4. **Validation.** `issueKeySchema` checks the input and the daemon uppercases it. The parent key and every Story key from Jira are checked against `ISSUE_KEY_PATTERN` before they enter JQL. A bad key raises an error, so the list is never silently incomplete.
5. **Resolution.** A Story, matched without case, uses itself. Anything else runs discovery. No Stories means return early with no row search.
6. **Rows.** One paged search. The source, the resolved Stories and duplicates are dropped again after the response, as the Lua does.
7. **Success.** Rows show newest update first, 40 at a time with Show more.
8. **Toggle.** Switching mode changes the cache key and shows loading, so one mode's rows never appear under the other.
9. **Errors.** The Jira error appears inside the section. The rest of the ticket stays usable.
10. **Cancel.** Close or Back unmounts the section. Nothing is saved and nothing is written to Jira.

### Current

```mermaid
flowchart TD
  Cmd["index.client.tsx: Jira: current ticket"] -->|"params.issue"| Screen["IssuesScreen"]
  Row["Ticket row"] --> Screen
  Screen --> Pane["IssueDetailPane"]
  Pane --> Body["IssueDetailBody"]
  Body --> Children["ChildIssuesSection"]
  Children -->|"listChildIssuesRpc"| Server["listChildIssues"]
  Server -->|"parent = KEY"| Jira["Jira search/jql"]
  Children -->|"onOpenChild"| Screen
```

### Target

```mermaid
flowchart TD
  Cmd["index.client.tsx: Jira: branch tasks"] --> Find["findWorkspaceIssueKey"]
  Find -->|"key: issue + view"| Screen["IssuesScreen"]
  Find -->|"no key: view only"| Notice["No Jira key message"]
  Screen -->|"storyTasksFirst"| Pane["IssueDetailPane"]
  Pane --> Body["IssueDetailBody"]
  Body --> Children["ChildIssuesSection"]
  Body --> Tasks["StoryTasksSection"]
  Children --> Rows["related-issues.tsx"]
  Tasks --> Rows
  Rows -->|"onOpenChild"| Screen
  Tasks -->|"resolveStoryTasksRpc"| Resolve["resolveStoryTasks"]
  Resolve --> Source["GET issue: issuetype, parent"]
  Source -->|"is a Story"| Search["Paged row search"]
  Source -->|"other type"| Discover["Story discovery search"]
  Discover -->|"Stories found"| Search
  Discover -->|"none"| Empty["storyKeys is empty"]
```

## Files

| Path | Action | Symbols | Why |
| --- | --- | --- | --- |
| `shared/jira.ts` | Modify | `resolveStoryTasksRpc`, `findWorkspaceIssueKey` | Contract, and one branch lookup |
| `server/jira-client.ts` | Modify | `resolveStoryTasks`, `resolveStoryKeys`, `buildStoryDiscoveryJql`, `buildStoryTasksJql`, `requireIssueKey` | Resolution rule and row search |
| `index.server.ts` | Modify | handler for `resolveStoryTasksRpc` | Registration |
| `client/related-issues.tsx` | Create | `RelatedIssueList`, `RelatedIssueChip` | Rows, Show more and chip shared by both sections |
| `client/child-issues-section.tsx` | Modify | `ChildIssuesSection` | Uses the shared pieces; same text, default and query |
| `client/story-tasks-section.tsx` | Create | `StoryTasksSection` | Toggle, states and resolved Story line |
| `client/issue-detail-pane.tsx` | Modify | `IssueDetailPane`, prop `storyTasksFirst` | Builds the section with the existing `onOpenChild` |
| `client/issue-detail-modal.tsx` | Modify | `IssueDetailBody`, props `storyTasks`, `storyTasksFirst` | Slot in the ticket column |
| `client/issues-screen.tsx` | Modify | `STORY_TASKS_VIEW`, requested-issue effect, no-key message | Reads `params.view` |
| `client/ticket-status-buttons.tsx` | Modify | drops its local `findWorkspaceIssueKey` | Uses the shared lookup |
| `index.client.tsx` | Modify | `branch-tasks` item; `current-ticket` uses the shared lookup | Command |
| `README.md`, `OVERVIEW.md` | Modify | One feature line and the Command Center line in each | Docs |

**Reuse**
- Server: `requestJira`, `collectAllPages`, `toUniqueIssues`, `SEARCH_PAGE_SIZE`, `ISSUE_KEY_PATTERN`
- Shared: `issueKeySchema`, `jiraIssueSchema`, `findIssueKey`, `findLeadingBranchIssueKey`, `sortIssuesByUpdated`, `formatRelativeTime`
- Client: `IssueTypeIcon`, `StatusBadge`, `AssigneeAvatar`, `issueKeyFromParams`, and the `onOpenChild` / `onBack` navigation in `IssuesScreen`

**Read first**
1. `jira.nvim/lua/jira/issues/list/init.lua`: `discovery_jql`, `story_jql`, `load_story_tasks`
2. `jira.nvim/scripts/story_tasks_check.lua`: sections 1, 2, 9 to 9c and 10 give the expected JQL
3. `server/jira-client.ts`: `collectAllPages`, `toUniqueIssues`, `listChildIssues`
4. `client/child-issues-section.tsx` and `client/issue-detail-pane.tsx`

## Chunks

| # | Title | Goal | Files | Symbols | Verify | Depends |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Resolution RPC | The daemon returns Stories and tasks by the Lua rule | `shared/jira.ts`, `server/jira-client.ts`, `index.server.ts` | `resolveStoryTasksRpc`, `resolveStoryTasks` | Typecheck, mocked-`fetch` tests, read-only probe | None |
| 2 | Story tasks section | The section works in the ticket pane | `client/related-issues.tsx`, `client/child-issues-section.tsx`, `client/story-tasks-section.tsx`, `client/issue-detail-pane.tsx`, `client/issue-detail-modal.tsx` | `RelatedIssueList`, `RelatedIssueChip`, `StoryTasksSection`, `storyTasks` | Typecheck, forbidden-construct greps, before/after read of Children | 1 |
| 3 | Branch tasks command | The command opens the ticket with its tasks in view | `shared/jira.ts`, `index.client.tsx`, `client/ticket-status-buttons.tsx`, `client/issues-screen.tsx`, `client/issue-detail-pane.tsx` | `findWorkspaceIssueKey`, `STORY_TASKS_VIEW`, `storyTasksFirst` | Typecheck, throwaway lookup tests | 2 |
| 4 | Docs, checks and PR | Ready for review | `README.md`, `OVERVIEW.md` | None | All gates, `/simplify`, all gates again | 3 |

## Implementation steps

**Chunk 1**
- Add the RPC beside `listChildIssuesRpc`.
- Fetch the source with `fields=issuetype,parent`, then branch on the lowercased type name.
- Run discovery through `collectAllPages`, then validate, dedupe and sort the Story keys.
- Run the row search through `collectAllPages`, filter the excluded keys, and finish with `toUniqueIssues`.
- Register the handler next to the Children one.

**Chunk 2**
- Move the row, the 40-row limit, Show more and the chip styling into `related-issues.tsx`. Leave the Children query, text and default untouched.
- Build `StoryTasksSection` with two chips acting as a radio pair, the resolved Story line and the four states.
- Nothing resolved reads "No stories linked to KEY.", as in the Lua.
- Add the element slot to `IssueDetailBody`, after Children by default.

**Chunk 3**
- Move the lookup to `shared/jira.ts` with `{ branch, title }` input, and use it in both commands and the header button.
- Add the `branch-tasks` item after `current-ticket`.
- In `IssuesScreen`, read `params.view` and put the section first only while the requested ticket is the open one.
- Add `params.view` to the requested-issue effect, because the screen can stay mounted when only its params change. Clear `parentIssue` there too, so Back never points at an unrelated ticket.

**Chunk 4**
- Edit only the feature and Command Center lines.
- Run the gates, run `/simplify`, then run the gates again.
- Commit as `feat: NO-TICKET: <summary>`, push, and open the PR against `dinhmai74/paseo-jira` with `Closes #3`. Do not merge.

## TODO

1. Resolution RPC: contract, `resolveStoryTasks`, handler, mocked tests, probe.
2. Story tasks section: shared rows, new section, body slot, Children unchanged.
3. Branch tasks command: shared lookup, command, `view` param, no-key message.
4. Docs, checks and PR.

## Edge cases / security concerns

- A Story source must send no discovery search, even when it has a parent.
- A non-Story parent never reaches the row search.
- A Story outside the current sprint, or assigned to someone else, still resolves.
- Nothing resolved sends no row search, so an empty JQL list can never be built.
- The source or a Story can come back in the rows, and an issue can repeat across pages. Both are dropped.
- A lowercase input key is uppercased before it is used or compared.
- Every key is validated before it reaches JQL. The token stays in the daemon.
- Opening a row clears the tasks-first layout, because the open ticket is no longer the requested one. Back restores it.

## Verification / tests

**Mocked `fetch`, in a temp directory outside the repo.** Each case asserts the exact JQL and the request count.

| Case | Requests | Expect |
| --- | --- | --- |
| Story source, any letter case | 2 | No discovery |
| Task linked to a Story | 3 | Story resolved, sibling tasks listed |
| Parent is a Story | 3 | Parent key in discovery and resolved |
| Parent is not a Story | 3 | Parent key absent from the row search |
| Nothing resolved | 2 | Empty `storyKeys`, no row search |
| Stories without tasks | 3 | `storyKeys` set, `issues` empty |
| Duplicates, source and Stories in the rows | 3 | All dropped |
| Multiple row pages | 4 | Token sent, all rows kept |
| Multiple discovery pages | 4 | All Stories used |
| Only me and All assignees | 3 each | Assignee clause only in Only me |
| Malformed key from Jira | 1 or 2 | Error, and the key never reaches JQL |

`findWorkspaceIssueKey` gets its own cases: branch key, title fallback, lowercase leading key and no key.

**Gates**
- `npm run typecheck` and `npx tsc --noEmit --noUnusedLocals`
- Greps for `toSorted`, regex lookbehind, DOM globals, lowercase JSX tags, `className`, `onClick` and em dashes in the added lines
- `git diff --check`, and no lockfile change

**Not verifiable here:** appearance, touch behavior, and the command inside a running Paseo app. The `paseo-jira-dev` plugin and the daemon will not be touched.

## Success criteria

- Rows match the Lua rule for every case in the table.
- The UI separates "no Story resolved" from "Stories resolved, no tasks" and names the resolved Stories.
- Opening a row and pressing Back returns to the source ticket.
- `Jira: branch tasks` and `Jira: current ticket` resolve the same key.
- Children looks and behaves as before.
- All gates pass, and the PR targets `main` with `Closes #3`.
