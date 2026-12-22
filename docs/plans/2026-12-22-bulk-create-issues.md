# Plan: Bulk create Jira issues from a Markdown draft (issue #4)

**Plan sizing:** ~1,970 lines added, ~20 lines removed, net ~+1,950 lines. Complexity: **more complex** (adds Agile API board and sprint loading, Markdown-to-ADF conversion, local image upload validation, background create and link jobs, and a new Create screen with progress, results and linking).

## Scope

Port `:Jira create` from `jira.nvim` into this plugin: pick a sprint, write a Markdown draft, create the issues one at a time, add them to the sprint, then open or link them.

**In scope**
- Sprint picker over every board of a configured default project, with None for backlog.
- A draft editor with a live issue count and a locked target sprint.
- Review and confirm, then sequential create, image upload and bulk sprint add, with live progress.
- Results: open one issue, open all in the Jira navigator, link all to an existing ticket.
- Two settings: Default project key and Default issue type.

**Out of scope**
- Sub-tasks, parent, labels, priority, or an assignee other than the current user.
- Per-issue project or type, editing existing issues, undoing creation.
- A "retry failed only" button, clipboard image paste, a file picker, nested lists.
- Drafts that survive an app reload.

## Assumptions / unknowns / risks

**Assumptions**
- Issues are assigned to the current user, as `jira.nvim` always does. The review step says so.
- `Story points: 3` directly under a `##` line sets story points. The request does not mention this, but `jira.nvim` ships it and this plugin already has a Story points field setting.
- Image paths refer to the machine running the Paseo daemon, not the phone or laptop showing the UI.

**Confirmed**
- Paseo's client rejects a plugin RPC after 60 seconds (`DEFAULT_SESSION_RPC_TIMEOUT_MS` in `@getpaseo/client`). The public docs do not mention it.
- Jira moves at most 50 issues per sprint call and returns 204 with no body.
- Jira v3 descriptions must be Atlassian Document Format (ADF). ADF text nodes cannot be empty, and `code` combines only with `link`.
- Attachments need `X-Atlassian-Token: no-check` and a multipart field named `file`.

**Unknown, must be checked live**
- **Link direction.** `jira.nvim` sends `inwardIssue = target`, `outwardIssue = created` and labels it "target [outward] created". Atlassian's docs and community reports disagree on whether that is right. Chunk 6 checks it by reading a real link back.
- Kanban boards are reported to answer the sprint call with 400 "The board does not support sprints". The API reference does not document it.

**Risks**
- **Duplicates are the main danger.** A timeout during create does not prove that Jira created nothing.
- A plugin restart in the middle of a job loses the daemon's record of it.
- Branch `feat/3-story-branch-tasks` plans edits to `index.client.tsx`, `index.server.ts`, `server/jira-client.ts`, `client/issues-screen.tsx`, `README.md` and `OVERVIEW.md`. New code goes in new files to keep conflicts small.

## Executive snapshot

| | Current | Target |
| --- | --- | --- |
| Create issues | Not possible | Many at once from one Markdown draft |
| Jira writes | Status transitions only | Also create, attach, sprint add and link |
| Agile API (`/rest/agile/1.0`) | Unused | Boards, sprints, sprint add |
| Markdown | Reads wiki markup for display | Also writes Markdown as ADF |
| Long work | Estimate: start RPC, then poll | Same pattern for create and link |
| Failed or unclear results | Not applicable | Each issue is created, failed or unknown |
| Settings | 18 | 20 |

## What

1. **Pick a sprint.** The Create screen loads active and future sprints. The user picks None or a sprint. Leaving the picker opens no draft.
2. **Write the draft.** Each `## Summary` is one issue. The target sprint is a fixed line above the editor, so it cannot be edited by accident.
3. **Review.** The daemon validates the draft and every image, then the screen shows site, project, type, assignee, sprint, issue count, summaries and image paths.
4. **Create.** The daemon creates issues in order, uploads each issue's images, then adds the created keys to the sprint.
5. **Results.** They appear beside the draft on wide layouts and below it on compact ones. The draft is never changed.
6. **Follow up.** Open one issue, open all, or link all to a target ticket.

## How

**Decision: the daemon runs each submission as a background job, and the client polls it.** This is the plugin's existing Estimate pattern (`startEstimateRpc`, `listEstimatesRpc`, `refetchInterval`).

**Ownership**

| Part | Owner |
| --- | --- |
| Draft text, chosen sprint, last seen job | Client, in a per-host in-memory session |
| Draft grammar | `shared/issue-draft.ts`, used by the client for the count and by the daemon as the authority |
| Validation, creation, uploads, sprint add, linking | Daemon |
| Job state | Daemon memory, latest job only |

**Job shape and lifecycle**
- `phase`: `authenticating`, `creating`, `adding-to-sprint`, `done`, or `failed` (authentication failed, nothing created).
- `results[]`: `line`, `summary`, `storyPoints`, and an `outcome` of `created` (key, url, notes), `failed` (error) or `unknown` (error).
- `sprintAssignment`: `null`, `skipped` (None selected or nothing created), or `finished` with added keys, failed keys and error.
- `link`: `null`, or `running` / `done` with target key, label, linked keys and failures.
- `navigatorUrl`: set once at least one issue exists.

**Outcome rules**
- 4xx means `failed`: Jira refused it.
- 5xx, a network error, a timeout, or a success with no key means `unknown`. The UI says "May exist in Jira. Check before retrying."
- Any single failure continues with the next issue, as in `jira.nvim`. Nothing is retried automatically.

**Duplicate protection**
- The client sends a `submissionId`. Starting the same id twice returns the existing job.
- Only one job runs at a time. The daemon reserves the slot before its first `await`.
- Start repeats the reviewed site, project and type. If settings changed since the review, it refuses.
- If the draft still contains summaries that were already created, the review step lists them as a warning.

**Alternatives rejected**
- *One long RPC:* fails at 60 seconds while Jira keeps creating, which invites a duplicate resubmit.
- *`defineSubscription`:* its signal aborts on unmount or disconnect and it does not replay events. The state would need a poll anyway.
- *Jira's bulk create endpoint:* the request is for one at a time, and per-issue outcomes and images are clearer that way.
- *API v2 wiki markup*, suggested in the GitHub issue: it needs escaping for every special character. ADF is a tree, so user text cannot turn into markup.
- *A Markdown library:* the supported subset is small, and a new dependency is not justified.
- *Copying the Lua inline parser:* it has a bug that leaves bold, italic, strike and links as literal text in most lines.

**Deliberate differences from `jira.nvim`**

| `jira.nvim` | Here | Why |
| --- | --- | --- |
| `##` inside a code fence starts an issue | Stays in the description | Prevents accidental tickets |
| HTTP status ignored | Status decides the outcome | Avoids false success |
| One sprint call for all keys | Batches of 50 | Jira's documented limit |
| Board failures always hidden | Only 400 is skipped silently; others show a warning | A missing sprint is explained |
| Linking again relinks everything | Skips keys already linked to that target and type | Avoids duplicate links |
| Images only under the working directory or temp | Any path, but listed in the review and checked to be an image | The daemon has no meaningful working directory |

## Flow

1. **Entry.** "Create issues" on the Jira screen, or Command Center "Jira: create issues", opens screen `create`.
2. **Loading.** `listCreateSprintsRpc` pages the project's boards, then their sprints, five boards at a time.
3. **Picker.** None comes first, then active before future, then by name. Sprints are deduplicated by id. Names that repeat get a board suffix.
4. **Load errors.** A missing project key or a failed board list shows the error, Retry and Open Jira settings. No draft opens.
5. **Draft.** The client parses as the user types and shows "3 issues" or the first error with its line number.
6. **Review.** `prepareCreateRpc` validates again on the daemon. Any error blocks the submission before a single write.
7. **Cancel.** Cancel in the review returns to the draft. Nothing is created.
8. **Start.** `startCreateIssuesRpc` revalidates, stores the job and returns at once. The client polls `getCreateJobRpc` every second while it runs.
9. **Create.** Get the current user, then for each issue: create it, then upload its images. An upload failure becomes a note and the issue still counts as created.
10. **Sprint add.** Created keys go in batches of 50. On failure the results say the issues exist outside the sprint and warn against resubmitting the draft.
11. **Finish.** Results stay, the draft stays, and the `["issues"]` query is invalidated so the lists refresh.
12. **Link.** Enter a target key, choose a relationship, review the sentence, confirm. The daemon links one at a time as part of the same job.
13. **Leaving.** Closing the screen does not stop the job. Coming back shows its current state.
14. **Lost job.** If the daemon no longer has the job, the last seen results stay on screen with a warning to check Jira.
15. **Discard.** Discard draft asks first when there is text, then returns to the picker. There is no edit or removal of created issues.

### Current flow

```mermaid
flowchart TD
  user["User"] --> screen["IssuesScreen - client/issues-screen.tsx"]
  screen -->|"searchIssuesRpc, getIssueRpc"| handlers["index.server.ts"]
  screen -->|"transitionIssueRpc"| handlers
  handlers --> client["requestJira - server/jira-client.ts"]
  client --> platform["Jira /rest/api/3 and /rest/api/2"]
  user -.->|"wants to create a ticket"| gap["No screen, RPC or Jira call exists"]
```

### Target flow

```mermaid
flowchart TD
  entry["Create issues button or Command Center"] --> picker["SprintPicker - client/create-issues-screen.tsx"]
  picker -->|"listCreateSprintsRpc"| sprints["listCreateSprints - server/jira-sprints.ts"]
  sprints --> agile["Jira /rest/agile/1.0"]
  picker -->|"None or a sprint"| draft["DraftEditor"]
  draft -->|"live count"| parser["parseIssueDraft - shared/issue-draft.ts"]
  draft -->|"prepareCreateRpc"| prepare["prepareDraft - server/create-job.ts"]
  prepare --> parser
  prepare --> adf["markdownToAdf - server/markdown-to-adf.ts"]
  prepare --> images["readDraftImage - server/draft-images.ts"]
  prepare --> review["CreateReview: cancel or confirm"]
  review -->|"cancel"| draft
  review -->|"startCreateIssuesRpc"| job["Create job - server/create-job.ts"]
  job -->|"create, then attach"| platform["Jira /rest/api/3"]
  job -->|"add keys, 50 per call"| agile
  results["CreateResults - client/create-results.tsx"] -->|"getCreateJobRpc every second"| job
  review --> results
  results -->|"startLinkCreatedRpc"| links["linkCreatedIssues - server/issue-links.ts"]
  links --> platform
  results -->|"openExternalUrl"| browser["Jira in the browser"]
```

## Files

| Path | Action | Symbols | Why |
| --- | --- | --- | --- |
| `shared/settings.ts` | Edit | `defaultProjectKey` (`""`), `defaultIssueType` (`"Task"`) | Create target. Keep `version: 1`; Zod defaults cover stored settings |
| `client/settings-screen.tsx` | Edit | `CREATE_FIELDS: SettingsField[]`, new "Create issues" section | Edit the two settings |
| `shared/jira-create.ts` | Create | `createSprintSchema`, `createTargetSchema`, `createJobSchema`, `linkTypeSchema` and the six RPCs below | All create contracts, apart from the busy `shared/jira.ts` |
| `shared/issue-draft.ts` | Create | `parseIssueDraft`, `DraftIssue`, `DraftError` | One grammar for client and daemon |
| `server/jira-client.ts` | Edit | Export `requestJira`, `getSiteUrl`, `storyPointsField`; add `JiraRequestError`, optional `timeoutMs`, `jiraAuthorization` | Outcomes need the HTTP status |
| `server/jira-sprints.ts` | Create | `listCreateSprints`, `addIssuesToSprint` | Agile API |
| `server/markdown-to-adf.ts` | Create | `markdownToAdf`, `AdfNode`, `DraftImage` | Description converter |
| `server/draft-images.ts` | Create | `resolveImagePath`, `readDraftImage`, `uploadIssueImage` | Image checks and upload |
| `server/create-job.ts` | Create | `prepareDraft`, `createJobRunner` | Validation, job state, sequencing |
| `server/issue-links.ts` | Create | `listLinkTypes`, `buildIssueLinkBody`, `linkCreatedIssues` | Linking, with the direction in one function |
| `index.server.ts` | Edit | Six `server.handle` calls | Registration |
| `client/create-session.ts` | Create | `getCreateSession`, `updateCreateSession`, `clearCreateSession` | Keeps the draft when the screen unmounts, keyed by `host.id` |
| `client/create-issues-screen.tsx` | Create | `CreateIssuesScreen`, `SprintPicker`, `DraftEditor`, `CreateReview` | Main screen |
| `client/create-results.tsx` | Create | `CreateResults`, `useCreateJob` | Progress and results |
| `client/link-created-issues.tsx` | Create | `LinkCreatedIssues` | Link form |
| `index.client.tsx` | Edit | `CREATE_SCREEN_ID`, `addScreen`, `create-issues` command, sidebar active state | Entry points |
| `client/issues-screen.tsx` | Edit | "Create issues" button in the scope toolbar, using the `openScreen` prop | Entry point |
| `README.md`, `OVERVIEW.md` | Edit | Features, settings table, security, limits | Docs match behavior |

**RPCs**, all in `shared/jira-create.ts`:

| RPC | Input | Output |
| --- | --- | --- |
| `listCreateSprintsRpc` | `{}` | `{ projectKey, sprints, warnings }` |
| `prepareCreateRpc` | `{ draft }` | `{ target, issues: [{ line, summary, storyPoints, imagePaths }] }` |
| `startCreateIssuesRpc` | `{ submissionId, draft, sprint, target }` | `{}` |
| `getCreateJobRpc` | `{}` | `{ job }`, or `{ job: null }` |
| `listLinkTypesRpc` | `{}` | `{ linkTypes: [{ id, name, outward }] }` |
| `startLinkCreatedRpc` | `{ submissionId, targetKey, linkTypeId }` | `{}` |

`sprint` is `{ id, name, state } | null`. `target` is `{ siteUrl, projectKey, issueType }`.

**Reuse**
- `requestJira`, `getSiteUrl`, `storyPointsField` (`server/jira-client.ts`); `readSettings` (`index.server.ts`).
- `ISSUE_KEY_PATTERN` (`shared/jira.ts`) for the link target.
- Start-and-poll from `useTicketEstimates` (`client/issues-screen.tsx`).
- `Modal`, `TextInput`, `ScrollView`, `SettingsCard`, `SettingsSelect`, `SettingsInput`, `ExternalLink`, `Icon`, `useToast` (`@getpaseo/plugin/client/ui`).
- `openExternalUrl` (`@getpaseo/plugin/client`) for the navigator.
- `StatusTransitionModal` as the modal pattern; chip and button styles from `IssuesScreen`.
- Node's `fetch`, `FormData`, `Blob` and `AbortSignal.timeout`. No new dependency.

**Read first**
1. `index.server.ts`
2. `server/jira-client.ts`: `requestJira`, `getSiteUrl`, `fetchAttachmentImage`
3. `client/issues-screen.tsx`: `useTicketEstimates` and the toolbar
4. `client/issue-transitions.tsx`: `StatusTransitionModal`
5. `client/settings-screen.tsx`: `SettingsField` arrays

## Chunks

| # | Title | Goal | Files | Symbols | Verify | Depends |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Settings and sprints | The daemon lists target sprints | `shared/settings.ts`, `client/settings-screen.tsx`, `shared/jira-create.ts`, `server/jira-client.ts`, `server/jira-sprints.ts`, `index.server.ts` | `listCreateSprintsRpc`, `listCreateSprints`, `JiraRequestError` | Typecheck; mocked board and sprint cases | None |
| 2 | Draft and ADF | Markdown becomes issues and valid ADF | `shared/issue-draft.ts`, `server/markdown-to-adf.ts` | `parseIssueDraft`, `markdownToAdf` | Typecheck; parser and converter cases | None |
| 3 | Create job | The daemon creates, attaches and adds to the sprint | `server/draft-images.ts`, `server/create-job.ts`, `server/jira-sprints.ts`, `shared/jira-create.ts`, `index.server.ts` | `prepareDraft`, `createJobRunner`, `addIssuesToSprint` | Typecheck; mocked partial failure cases | 1, 2 |
| 4 | Create screen | The full flow works in the UI, without linking | `client/create-session.ts`, `client/create-issues-screen.tsx`, `client/create-results.tsx`, `index.client.tsx`, `client/issues-screen.tsx` | `CreateIssuesScreen`, `CreateResults`, `useCreateJob` | Typecheck; client audit grep | 3 |
| 5 | Link created issues | Created issues link to a target ticket | `server/issue-links.ts`, `server/create-job.ts`, `shared/jira-create.ts`, `index.server.ts`, `client/link-created-issues.tsx`, `client/create-results.tsx` | `buildIssueLinkBody`, `linkCreatedIssues`, `LinkCreatedIssues` | Typecheck; mocked link cases | 4 |
| 6 | Docs and live check | Ready for review | `README.md`, `OVERVIEW.md` | None | All gates; live run with the user's approval | 5 |

Chunks 1 to 4 are a complete feature and can ship alone. Chunk 5 can be a second PR.

## Implementation steps

**1. Settings and sprints**
- Run `npm ci`; this worktree has no `node_modules`.
- `JiraRequestError` carries `status` and the full response body, and keeps today's message format so existing screens do not change.
- Boards: `GET /rest/agile/1.0/board?projectKeyOrId=&startAt=&maxResults=50`. Sprints: `GET /rest/agile/1.0/board/{id}/sprint?state=active,future&startAt=&maxResults=50`.
- Stop paging on `isLast` or an empty page. Throw if `startAt` does not advance.
- A 400 on a board's sprints means no sprint support, so skip it. Any other failure adds "Could not read sprints from [board]" to `warnings`.
- An empty project key throws "Set the Default project key in Settings, Plugins, Jira."

**2. Draft and ADF**
- `parseIssueDraft(text)` returns `{ issues, error }`. Each issue has `line`, `summary`, `storyPoints` and `descriptionLines` with their line numbers.
- An issue starts at `## ` in column 0, outside a fence. Outside fences, skip lines starting with `<!--` and strip `<tasks>` wrappers.
- Errors with line numbers: text before the first heading, empty summary, invalid story points, unclosed fence. No headings at all is also an error.
- Story points count only on the line right after the heading and must match `^\d+(\.\d+)?$`.
- Blocks, in order: fence, image line, heading, bullet (`-`, `*`, `+`), number (`1.`, `1)`), quote, blank, paragraph. Each non-blank text line is its own paragraph.
- Inline: code, links, bold, strike, italic, bare URLs. Parse recursively so marks can nest. An unclosed marker stays literal. Only `http` and `https` become links.
- Never emit an empty text node. Never combine `code` with anything except `link`.
- An image line becomes the paragraph `Image attachment: [file name]` and is returned in `images` with its line.

**3. Create job**
- Image paths: absolute, `~/`, or relative to the Default project path setting. A relative path without that setting is an error, and so is a remote URL.
- An image must be a regular file of at most 20 MB, with a png, jpg, jpeg, gif, webp or bmp extension and matching leading bytes.
- `prepareDraft` checks connection fields, project key, issue type, the draft and all images before returning.
- Create body: `project.key`, `issuetype.name`, `summary`, `description`, `assignee.accountId`, plus the story points field when set.
- Timeouts: 30 seconds per JSON request, 2 minutes per upload.
- Show Jira's `errorMessages` and `errors` as readable text, not raw JSON.
- A failed sprint batch does not stop the later batches.

**4. Create screen**
- The session holds the sprint, text, `submissionId` and last seen job. `undefined` sprint means "not chosen"; `null` means None.
- Build `submissionId` from the time and `Math.random`, because Hermes may lack `crypto.randomUUID`.
- The review freezes the text it validated and sends exactly that text on confirm.
- Submit is disabled while a job runs. The editor stays usable.
- If the start call fails without a clear answer, poll the job before offering another attempt.

**5. Link created issues**
- `GET /rest/api/3/issueLinkType` fills the picker with "[TARGET] [outward] created issue ([name])".
- `buildIssueLinkBody` returns `{ type: { id }, inwardIssue: { key: target }, outwardIssue: { key: created } }`, as in `jira.nvim`.
- The daemon takes the created keys from its own job, never from the client.
- One failure does not stop the rest. Results show "Linked 2 of 3" and each error.

**6. Docs and live check**
- README: feature, two settings rows, create and link behavior, image rules, duplicate warning. OVERVIEW: the same, shorter.
- Correct any text that implies the plugin only reads issues and moves statuses.
- Do the live check only after the user names a safe project.

## TODO

1. [x] Settings and sprints
2. [x] Draft and ADF
3. [x] Create job
4. [x] Create screen
5. [x] Link created issues
6. [x] Docs and live check

## Edge cases / security concerns

- **Local files leave the machine.** A draft pasted from elsewhere can name any image path. The review lists every full path, and leading bytes must prove it is an image.
- **Token.** Credentials stay in the daemon and go only to the configured site. No RPC returns them.
- **Paths and ids.** Encode the project key, issue keys and ids in URLs. Validate the target key with `ISSUE_KEY_PATTERN`.
- **Links.** Only `http` and `https` links are created from Markdown.
- **All issues fail.** Skip the sprint add, and hide Open all and Link.
- **Sprint closes before submit.** Issues exist, the sprint add fails, and the results say so.
- **No sprints.** The picker still offers None and says none were found.
- **Two windows.** The second start is refused while a job runs.
- **Wrong issue type or required custom field.** Every issue fails with Jira's message and nothing is created.
- **Draft edited during a run.** The job uses its own copy.
- **Long navigator URL.** Hundreds of keys may exceed a browser limit. Accepted, as in `jira.nvim`.

## Verification / tests

No test files are added, following the user's standing rule. Checks run from a temporary folder outside the repo with a mocked `fetch`.

| Area | Cases |
| --- | --- |
| Sprints | Several pages, duplicate sprint, repeated name, board with 400, board with 500, no boards, stalled paging |
| Draft | Two issues, text before the first heading, empty summary, `##` and `<!--` inside a fence, unclosed fence, story points `0`, `3.5` and `abc` |
| ADF | Every block, nested marks, unclosed markers, `2 * 3 * 4`, code inside bold, empty fence, `javascript:` link |
| Images | Missing, renamed text file, over 20 MB, remote URL, `~/`, relative with and without a project path |
| Job | All created, one 400, one timeout, one 500, failed upload, failed sprint add, 51 keys in two batches, 401 on the user call |
| Guards | Same `submissionId` twice, two starts at once, settings changed after review |
| Links | Exact body, one failure, retry skips linked keys, malformed target |

**Gates**
- `npm run typecheck` and `npx tsc --noEmit --noUnusedLocals`
- Client grep for DOM globals, HTML tags, `className` and `onClick`; grep for `toSorted` and regex lookbehind in `client/` and `shared/`
- Grep added lines for em dashes and code comments
- `git diff --check`, and no change to `package-lock.json`

**Live check, needs the user's approval**
- The installed `paseo-jira-dev` points at the main checkout, so this worktree needs its own install id.
- In a safe project: create two issues in a sprint with one image, then link both to a target.
- Read the target back with `GET /rest/api/3/issue/{key}?fields=issuelinks`. The created issue must appear under `outwardIssue`. If not, swap the two fields in `buildIssueLinkBody`.
- Save screenshots of the picker, draft, review and results.

## Success criteria

- A draft with N headings creates exactly N issues, in order, assigned to the current user.
- Cancelling at the picker or the review writes nothing to Jira.
- An invalid draft or image is rejected before any write.
- A run longer than 60 seconds finishes and reports correctly.
- A failed sprint add states that the issues exist outside the sprint and warns against resubmitting.
- Unclear outcomes are shown as unknown, never as failed or created.
- Bold, italic, strike, inline code and links appear formatted in Jira.
- The link sentence in the review matches what Jira shows on the target ticket.
- Existing screens and settings behave as before, and all gates pass.
