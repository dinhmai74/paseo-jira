# Context: Story Tasks and Branch Tasks (issue #3)

## Task
Port `:Jira story_tasks [KEY]` and `:Jira branch_tasks` from `/Users/dinhmai/workspace/nvim-dev/jira.nvim` (read-only) into this worktree, branch `feat/3-story-branch-tasks`. Plan: `docs/plans/2026-12-22-story-branch-tasks.md`. Implementation starts only on the user's go-ahead.

## Current behavior
- The ticket pane lists children only, through `parent = "KEY"`.
- `Jira: current ticket` opens `IssuesScreen` with `params.issue`. With no key it opens the plain list.
- The branch key lookup is written twice: `index.client.tsx` and `client/ticket-status-buttons.tsx`.

## Target behavior
- A Story tasks section in the pane, with the resolved Stories, Only me / All assignees (default Only me), and loading, error, empty and nothing-resolved states.
- `Jira: branch tasks` opens the branch's ticket with that section above the description, or a message when there is no key.

## Architecture decision
- One RPC, `{ key, onlyMine }` to `{ storyKeys, issues }`. The daemon owns the rule and the JQL.
- `IssueDetailBody` takes `storyTasks?: ReactNode` and `storyTasksFirst?: boolean`. Use an element, not a component built during render, or the toggle resets on every parent render.
- Shared rows and chip live in `client/related-issues.tsx`.

## Start here
1. Lua `discovery_jql`, `story_jql`, `load_story_tasks` in `lua/jira/issues/list/init.lua`
2. `server/jira-client.ts`: `collectAllPages`, `toUniqueIssues`, `listChildIssues`
3. `client/child-issues-section.tsx`, `client/issue-detail-pane.tsx`
4. `client/issues-screen.tsx`: `issueKeyFromParams`, `requestedIssue` and its effect, the `IssueDetailPane` call

## Key symbols
- New: `resolveStoryTasksRpc`, `findWorkspaceIssueKey`, `resolveStoryTasks`, `resolveStoryKeys`, `buildStoryDiscoveryJql`, `buildStoryTasksJql`, `requireIssueKey`, `RelatedIssueList`, `RelatedIssueChip`, `StoryTasksSection`, `STORY_TASKS_VIEW`
- Changed: `ChildIssuesSection`, `IssueDetailPane`, `IssueDetailBody`, `IssuesScreen`, `addTicketStatusButtons`

## Reuse map
| Need | Use |
| --- | --- |
| Paging and repeated-token guard | `collectAllPages` |
| Dedupe and mapping | `toUniqueIssues` |
| Key validation | `issueKeySchema`, `ISSUE_KEY_PATTERN` |
| Row order | `sortIssuesByUpdated` |
| Row visuals | `IssueTypeIcon`, `StatusBadge`, `AssigneeAvatar` |
| Open and Back | `onOpenChild`, `onBack` in `IssuesScreen` |

## Chunk checklist
- [ ] 1 Resolution RPC
- [ ] 2 Story tasks section
- [ ] 3 Branch tasks command
- [ ] 4 Docs, checks and PR

## Scout notes
- The Lua sends any parent key to discovery and lets `issuetype = "Story"` filter it. It pages discovery, sorts Story keys, and excludes Stories first and the source last.
- The Lua row search has no `ORDER BY`; sorting happens after loading.
- `IssueDetailPane` recreates `ChildrenSection` on every render, so Children state resets. Existing bug: report it, do not fix it here.
- Paseo command contexts expose `openScreen` but no toast. Screen params are string values kept in the URL.
- `npm ci` succeeded without `--legacy-peer-deps`. The lockfile is unchanged.
- `JIRA_WORKSPACE_URL`, `JIRA_EMAIL` and `JIRA_API_TOKEN` are set in the shell. Never print their values.

## Do not
- Edit `jira.nvim`, sibling worktrees, the `paseo-jira-dev` plugin or the daemon.
- Write to Jira, add a dependency or test runner, bump the version, or commit lockfile changes.
- Use `toSorted`, regex lookbehind, DOM globals, lowercase JSX tags, `className`, `onClick` or em dashes.
- Change how Children behaves, or tidy unrelated code.
- Put private ticket content in the PR. Do not merge.

## Scope boundaries
Pane only, not the narrow dialog. No row shortcut, local search, tabs or multi-level Back.

## Open questions
- Should the two plan files be part of the PR? Default: leave them out to keep the diff tight, although earlier plans are tracked in the repo.

## Residual risks
- Merge conflicts with #4 in the index files, and possibly #7 in the README.
- Running the command twice with identical params after closing the pane may not reopen it if the screen stays mounted. `Jira: current ticket` has the same limit.
- UI appearance is unverified.

## Verification quick ref
- `npm run typecheck`
- `npx tsc --noEmit --noUnusedLocals`
- `git diff --check`
- Mocked `fetch` tests in a temp directory outside the repo; assert exact JQL and request counts
- `/simplify` on the diff, then repeat the checks
