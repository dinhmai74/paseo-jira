# Context: Bulk create Jira issues (issue #4)

## Task
Port `:Jira create` from `/Users/dinhmai/workspace/nvim-dev/jira.nvim` (read-only) into this worktree, branch `feat/4-bulk-create-issues`. Plan: `docs/plans/2026-12-22-bulk-create-issues.md`. Implementation starts only on the user's go-ahead.

## Current behavior
- The plugin cannot create issues. Its only Jira write is `transitionIssue`.
- Nothing calls `/rest/agile/1.0`.
- `shared/wiki-text.ts` parses wiki markup for display. Nothing converts Markdown for Jira.

## Target behavior
- Pick None or an active/future sprint, write a Markdown draft, review, confirm.
- The daemon creates issues one at a time, uploads images, then adds the keys to the sprint.
- Results allow opening one, opening all, or linking all to a target ticket. The draft stays unchanged.

## Architecture decision
- The daemon runs one background job; the client polls it each second. Reason: Paseo's client rejects an RPC after 60 seconds.
- Descriptions are ADF through API v3, not wiki markup.
- `shared/issue-draft.ts` is the only draft grammar. The client uses it for the count, the daemon as the authority.
- The draft lives in a client in-memory session keyed by `host.id`. The latest job lives in daemon memory.
- Outcomes: 4xx is `failed`; 5xx, network error, timeout or missing key is `unknown`.

## Start here
1. `index.server.ts`
2. `server/jira-client.ts`: `requestJira`, `getSiteUrl`, `fetchAttachmentImage`
3. `client/issues-screen.tsx`: `useTicketEstimates`, toolbar
4. `client/issue-transitions.tsx`: `StatusTransitionModal`
5. `client/settings-screen.tsx`: `SettingsField` arrays

## Key symbols
- Contracts: `listCreateSprintsRpc`, `prepareCreateRpc`, `startCreateIssuesRpc`, `getCreateJobRpc`, `listLinkTypesRpc`, `startLinkCreatedRpc`, `createJobSchema`
- Shared: `parseIssueDraft`
- Server: `JiraRequestError`, `listCreateSprints`, `addIssuesToSprint`, `markdownToAdf`, `resolveImagePath`, `readDraftImage`, `uploadIssueImage`, `prepareDraft`, `createJobRunner`, `listLinkTypes`, `buildIssueLinkBody`, `linkCreatedIssues`
- Client: `CreateIssuesScreen`, `SprintPicker`, `DraftEditor`, `CreateReview`, `CreateResults`, `useCreateJob`, `LinkCreatedIssues`, `getCreateSession`
- Settings: `defaultProjectKey` (`""`), `defaultIssueType` (`"Task"`), `CREATE_FIELDS`

## Reuse map
| Need | Use |
| --- | --- |
| JSON requests and auth | `requestJira` |
| Site URL | `getSiteUrl` |
| Settings with env fallback | `readSettings` in `index.server.ts` |
| Story points field id | `storyPointsField` |
| Key validation | `ISSUE_KEY_PATTERN` |
| Start and poll | `useTicketEstimates` pattern |
| Dialog | `Modal`, as in `StatusTransitionModal` |
| Open a URL | `ExternalLink`, `openExternalUrl` |

## Chunk checklist
- [x] 1 Settings and sprints
- [x] 2 Draft and ADF
- [x] 3 Create job
- [x] 4 Create screen
- [x] 5 Link created issues
- [x] 6 Docs and live check

## Scout notes
**Jira calls, in order**
1. `GET /rest/agile/1.0/board?projectKeyOrId=&startAt=&maxResults=50`, reads `values[].id/name`, `isLast`
2. `GET /rest/agile/1.0/board/{id}/sprint?state=active,future&startAt=&maxResults=50`, reads `values[].id/name/state`, `isLast`
3. `GET /rest/api/3/myself`, reads `accountId`
4. `POST /rest/api/3/issue`, returns 201 with `key`
5. `POST /rest/api/3/issue/{key}/attachments`, header `X-Atlassian-Token: no-check`, multipart field `file`, returns 200 with an array. Do not set `Content-Type` by hand.
6. `POST /rest/agile/1.0/sprint/{id}/issue` with `{"issues":[...]}`, at most 50, returns 204 with no body
7. `GET /rest/api/3/issueLinkType`, reads `issueLinkTypes[].id/name/inward/outward`
8. `POST /rest/api/3/issueLink`, returns 201 with no body

**Lua behavior to keep**
- Sort: active, then future, then name. Label: `[active] Name`, plus ` - Board` when a name repeats.
- Assignee is always the current user.
- Navigator: `[site]/issues/?jql=` plus the encoded `issueKey in (A-1,A-2)`.
- The description shows `Image attachment: [name]`; it is not updated after the upload.
- An image is a whole line `![alt](path)`, or a bare path starting with `/`, `./` or `../` and ending in an image extension.

**Lua bugs to avoid**
- `markdown_to_adf.lua` lines 172-183: the inline scan stops at the first `nil`, so most bold, italic, strike and link markup stays literal.
- `parse_draft.lua` ignores fences.
- HTTP status is never read, so some failures look like success.
- Linking again relinks keys that already succeeded.

**Paseo**
- `DEFAULT_SESSION_RPC_TIMEOUT_MS = 60000` in `@getpaseo/client/dist/daemon-client-core.js`.
- Whether screen state survives navigation is not documented, hence the module-level session.
- `openScreen` is already a prop of `IssuesScreen` through `PluginScreenProps`.

## Do not
- Write code comments, use em dashes, or add test files. These are the user's standing rules.
- Write to Jira without the user naming a project and approving. Never comment on Jira issues.
- Print credentials or put private ticket content in the PR.
- Touch `jira.nvim`, sibling worktrees or the installed `paseo-jira-dev`.
- Add dependencies, bump the version, commit lockfile changes, or raise the settings `version`.
- Change the text of existing Jira errors, or the behavior of existing screens.
- Use `toSorted`, regex lookbehind, DOM globals, HTML tags, `className`, `onClick` or stacked modals.
- Retry a create automatically.

## Scope boundaries
No Sub-tasks, parent, labels, priority, other assignees, per-issue project or type, nested lists, clipboard paste, file picker, "retry failed only" or drafts that survive an app reload.

## Open questions
- Link direction: confirmed live on `TEST` (`TEST-1` linked to `TEST-2` via `2. Blocks`, `id: 10000`). Reading `TEST-1?fields=issuelinks` returned `TEST-2` under `outwardIssue` (`outward: "blocks"`), matching the UI label `TEST-1 blocks created issue (2. Blocks)`.
- Safe Jira project for live check: `TEST` on `https://hubblebuild.atlassian.net`.
- PR split: one PR (user chose "1 big boy PR").

## Residual risks
- A plugin restart in the middle of a job loses its record. The client keeps the last results it saw.
- An `unknown` outcome needs a manual check in Jira.
- Merge conflicts with `feat/3-story-branch-tasks` in the index files, `server/jira-client.ts`, `client/issues-screen.tsx` and the docs.
- `chore/7-docs-sync-check` compares settings with the README, so both new settings need README rows whose label and default match.

## Verification quick ref
```bash
npm ci
npm run typecheck
npx tsc --noEmit --noUnusedLocals
rg -n "document\.|window\.|localStorage|navigator\.|<(div|span|p|a|button|input|textarea)[ />]|className=|onClick=" client/
rg -n "toSorted|\(\?<[!=]" client/ shared/
git diff --check
git diff --stat -- package-lock.json
```
Mocked `fetch` checks run from a temporary folder outside the repo.
