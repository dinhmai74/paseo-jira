# paseo-jira

![version](https://img.shields.io/github/package-json/v/dinhmai74/paseo-jira)

A [Paseo](https://paseo.sh) plugin that lists your Jira Cloud tickets and creates a worktree workspace from any of them, with the branch, worktree name and title suggested from the ticket.

A fork of [tranhuywin/paseo-jira](https://github.com/tranhuywin/paseo-jira) that adds sprint and task views, workflow tabs, story points, a ticket detail view, child tickets and bulk issue creation. Behaviour ported from [jira.nvim](https://github.com/dinhmai74/jira.nvim) is MIT, see [License](#license).

![Jira ticket list with sample issues](assets/ticket-list.png)

## Features

- **Jira screen** in the sidebar: a table of tickets with key, title, context (parent epic or project), story points, assignee, status and last update.
- **Three scopes**: *Current sprint* (the default), *My tasks* and *Search all*, each driven by its own JQL setting. *Current sprint* and *My tasks* page through every Jira result, so search and tab counts cover your whole list rather than one page.
- **Five workflow tabs** with counts: *General*, *Backlog*, *In development*, *Ready for review* and *Other*. Tickets are placed by status name first and status category second, so custom workflow names still land in the right tab.
- **Search**: on *Current sprint* and *My tasks* the query filters the loaded tickets locally by key, summary or context, with no round trip. Typing an exact key such as `ABC-123` looks that ticket up directly on any scope, and *Search all* runs a Jira full-text query.
- **Start →** on every row creates a workspace in one click using the suggested names and opens an empty agent chat in it.
- **Ticket detail**: open a ticket to read its description, reporter, comments and image attachments, and to edit the branch, worktree name, title, base ref and project, pick the agent's model, thinking level and mode, or turn off *Start agent* to only create the workspace. The detail opens in a full width pane in the screen; the row's dialog button opens the narrow dialog instead.
- **Children**: the detail lists the children of the open ticket, meaning Sub-tasks under a Task or Story and the Tasks and Stories under an Epic, with an *Only mine* filter. Opening a child keeps the parent, and *Back* returns to it.
- **Story tasks**: the detail also resolves the open ticket to its Stories, then lists issues that are their children or link to them, across all sprints, with an *Only me* / *All assignees* filter. A Story uses itself; any other type searches linked Stories and a Story parent one hop only.
- **Status moves** from three places: a row's status badge, the ticket detail, and the workspace header button.
- **Estimate** on every row: a read-only agent maps the change in the default project and shows a size range in changed lines, the files it expects to touch, and the count of Blocker and High open questions. The ticket detail lists every open question by rank, the work outside the repo and the files. It runs only when pressed, takes about a minute, and keeps results until the plugin restarts.
- **Bulk create issues**: open the create screen from the **Create issues** button on the Jira screen or Command Center `Jira: create issues`.
  - **Sprint picker**: loads active and future sprints across every board of *Default project key* (skipping boards that return 400 / do not support sprints, and showing a warning on other board failures), with *None (Backlog)* listed first. Sprints are deduplicated by id; repeated names include the board name.
  - **Draft grammar**: start each issue with `## Summary` at the beginning of a line, optionally followed on the immediate next line by `Story points: <number>`. Lines starting with `<!--` and `<tasks>` / `</tasks>` wrappers are ignored outside fenced code blocks. Non-empty content before the first `##`, empty `##` summaries, invalid story points, unclosed fences and drafts with no headings are rejected with line numbers; `##` inside fenced code blocks stays in the description.
  - **Markdown to ADF and local images**: converts paragraphs, `#` to `######` headings, bullet and ordered lists, fenced code blocks, blockquotes, bold, italic, strike, inline code, `http`/`https` links and bare URLs to Atlassian Document Format (ADF). Image lines (`![alt](path)` or a standalone `/`, `./`, `../` or `~/` path ending in `.png`, `.jpg`, `.jpeg`, `.gif`, `.webp` or `.bmp`) resolve as absolute paths, `~/` paths, or paths relative to *Default project path*. Each must be a regular file up to 20 MB with matching magic bytes, is uploaded as an attachment after creation, and appears in the description as `Image attachment: <filename>`. An upload failure adds a warning note while keeping the issue marked created.
  - **Review step**: **Review & create** validates on the daemon and opens a review modal that freezes the draft text, site URL, project key, issue type, assignee (*Current user*), target sprint, issue count, summaries, story points and every full local image path that will leave the machine. If any summary was already created in the current session, the review warns about the duplicate. Starting refuses if Jira settings changed after review.
  - **Background create job and results**: confirmation starts a daemon job polled every second while running; leaving the screen does not stop it. Issues are created one at a time (a single failure does not stop the rest, and nothing is retried automatically), then created keys are added to the chosen sprint in batches of 50. Each issue is reported as `created`, `failed` (4xx from Jira), or `unknown` (5xx, network error, timeout, or missing key) with a warning not to resubmit blindly. Partial sprint add failures list added and failed keys and warn not to resubmit the whole draft. The draft stays unchanged; results let you open one issue or click **Open all in Jira** to open the issue navigator (`issueKey in (...)`).
  - **Link created issues**: after creation finishes, expand **Link created issues**, enter a target issue key, pick a relationship loaded from the site's issue link types, review the inline confirmation sentence, and confirm. Retrying for the same target and relationship skips already-linked keys, and per-key failures are reported without stopping the remaining links.
- **Command Center**: `Jira: worktree from ticket` opens the screen from ⌘K, `Jira: create issues` opens the bulk create screen, `Jira: current ticket` opens the ticket a workspace is named after, and `Jira: branch tasks` opens that ticket with its Story tasks in view. Both ticket commands read the key from the workspace branch or title.

## Requirements

- Paseo `>=0.20.0` with plugins enabled (Settings → Plugins → Enable plugins).
- A Jira Cloud site and an [Atlassian API token](https://id.atlassian.com/manage-profile/security/api-tokens).
- The target project registered in Paseo as a git project.

## Install

```bash
git clone https://github.com/dinhmai74/paseo-jira.git
cd paseo-jira
npm install
paseo plugin install "$PWD"
paseo plugin ls   # paseo-jira should be running
```

## Setup

Open Settings → Plugins → Jira, fill in the fields below, press **Save**, then **Test**. The Site URL, Email, API token and both queries also read the environment or a `.env` file when their setting is empty.

| Setting | Default | Purpose |
| --- | --- | --- |
| Site URL | empty | `https://your-site.atlassian.net`. A host without a scheme gets `https://` added. Empty reads `JIRA_WORKSPACE_URL` |
| Email | empty | Atlassian account email. Empty reads `JIRA_EMAIL` |
| API token | empty | Atlassian API token. Empty reads `JIRA_API_TOKEN` |
| Sprint JQL | `assignee = currentUser() AND sprint in openSprints()` | Query for *Current sprint*. Empty reads `JIRA_SPRINT_JQL` |
| My issues JQL | `assignee = currentUser() AND statusCategory != Done` | Query for *My tasks*. Empty reads `JIRA_MY_ISSUES_JQL` |
| Search scope JQL | `updated >= -20d` | Query for *Search all*: only tickets updated in the last 20 days. Jira requires a bounded query, for example `project in (ABC)`. Empty reads `JIRA_SEARCH_SCOPE_JQL` |
| Story points field | `customfield_10206` | Custom field id holding story points. `customfield_10016`, `customfield_10026` and `storyPointEstimate` are read as fallbacks. Empty reads `JIRA_STORY_POINTS_FIELD` |
| Default project path | empty | Root path of the Paseo project to branch from. Empty picks the first git project |
| Bug branch prefix | `fix` | Prefix for tickets of type Bug |
| Other branch prefix | `feature` | Prefix for every other type |
| Base ref | `main` | Ref the new branch starts from |
| Naming prompt | empty | Empty uses the prefixes. Otherwise the naming model gets this prompt with the ticket key, type and summary and returns the branch, worktree and title |
| Naming model | `claude/claude-haiku-5-5` | `provider/model` used for the naming prompt |
| Agent provider | `claude/claude-opus-5-5` | `provider/model` used when *Start agent* is on |
| Agent thinking | `high` | Thinking level for that agent. Empty uses the model default |
| Agent mode | `auto` | Permission mode for that agent. Empty uses the provider default |
| Agent prompt | `Work on Jira ticket {key}.` | Prefilled in the agent chat on Start, not sent; `{key}` becomes the ticket key, `{url}` its Jira link |
| Estimate model | `claude/claude-sonnet-5-5` | `provider/model` for **Estimate**. It runs in plan mode, so the provider must offer a read-only plan mode |
| Default project key | empty | Jira project key for creating issues, for example ABC |
| Default issue type | `Task` | Jira issue type for created issues, for example Task |
| Automatic triage | `false` | Check Jira every 5 minutes while the plugin is running; manual runs remain available in Jobs |
| Triage repository | empty | Absolute path to the repository triage agents work in |
| Additional triage repositories | empty | Optional absolute repository paths separated by colons, scanned for existing branches and worktrees |
| Primary triage schedule ID | empty | Paused Paseo schedule used for primary triage |
| Fallback triage schedule ID | empty | Optional paused schedule used after confirmed primary failure |
| Primary triage provider | `claude/claude-opus-5-5` | `provider/model` for primary triage |
| Fallback triage provider | `pi/9router/worker` | `provider/model` for fallback triage |
| Planning agent provider | `claude/claude-opus-5-5` | `provider/model` for dedicated planning agents |
| Triage prompt | empty | Prompt template used by the configured schedules. Empty uses the plugin's built-in template |
| Triage SQLite path | empty | Optional absolute database path. Empty uses `~/.paseo/plugin-data/paseo-jira-dev/triage.sqlite` |

## Environment defaults

A setting left empty reads the process environment, then a `.env` file. The matching process variable wins over the file, and a filled setting always wins over both.

| Variable | Setting |
| --- | --- |
| `JIRA_WORKSPACE_URL` | Site URL |
| `JIRA_EMAIL` | Email |
| `JIRA_API_TOKEN` | API token |
| `JIRA_SPRINT_JQL` | Sprint JQL |
| `JIRA_MY_ISSUES_JQL` | My issues JQL |
| `JIRA_SEARCH_SCOPE_JQL` | Search scope JQL |
| `JIRA_STORY_POINTS_FIELD` | Story points field |

The daemon reads `.env` from the working directory and its parents, the plugin directory and the Paseo home (`${PASEO_HOME:-~/.paseo}`). The nearest file wins, `export` prefixes, quotes and `#` comments are accepted, and unquoted line breaks end the value. So a global Jira token works for every project:

```bash
JIRA_WORKSPACE_URL=https://your-site.atlassian.net
JIRA_EMAIL=you@example.com
JIRA_API_TOKEN=your-token
```

Nothing from the environment is stored; only the resolved values reach your Jira site. A `.env` file holds a real API token, so it is ignored by git and should stay untracked.

## Naming

For `ABC-123` "Login fails when the password contains a quote" of type Bug:

| Field | Suggestion |
| --- | --- |
| Branch | `fix/ABC-123-login-fails-password-contains-quote` |
| Worktree | `abc-123-login-fails-password-contains-quote` |
| Title | `ABC-123 Login fails when the password contains a quote` |

The slug drops bracketed tags such as `[BE]`, strips accents, removes common stop words and keeps the first five words. Every field stays editable in the ticket detail.

With a *Naming prompt* set, a short-lived agent on the naming model writes the three names instead, from your prompt and the ticket key, type and summary. It runs once per ticket in the project root, takes a few seconds, and is archived as soon as it answers. If it fails, the ticket detail falls back to the prefix rules and **Start →** on a row shows the error.

## Security and data

- The API token is stored as plain JSON in the plugin settings under the daemon's Paseo home (`~/.paseo`). Anyone with access to that machine account can read it.
- Jira requests run in the daemon process and go only to the configured Jira site, through the Jira Cloud REST API v3 and Agile API (`/rest/agile/1.0`). In addition to reading issues and moving statuses, bulk create sends requests to create issues, upload local image files listed in the review, add issues to sprints, and create issue links.
- Local image paths in a bulk create draft are read from the daemon machine (not a remote client), checked to be regular image files up to 20 MB with matching magic bytes, and shown in full in the review modal before uploading.
- **Start** opens an agent chat without sending anything; nothing reaches the agent provider until you send a message.
- **Estimate** sends the ticket key, type, summary, parent summary and description to the estimate model, which reads the default project's code in plan mode.
- With a *Naming prompt* set, the prompt and the ticket key, type and summary go to the naming model when you open a ticket or press **Start →**.

## Limits

- Jira Cloud only; Jira Server and Data Center use a different search API.
- *Current sprint* and *My tasks* page through every result, 100 per request, so tab counts and search cover your whole list. *Search all* and an exact key lookup stop at the 50 most recently updated tickets, and *Search all* keeps only tickets updated in the last 20 days unless the Search scope JQL or `JIRA_SEARCH_SCOPE_JQL` says otherwise.
- Local search matches the loaded tickets only. It never merges a global Jira search into *Current sprint* or *My tasks*; type an exact key, or switch to *Search all*, to reach a ticket outside them.
- Story points read one custom field plus three fallbacks. A site that stores points elsewhere needs *Story points field* set to its field id.
- An image embedded in a description or comment renders inline when its filename matches an image attachment on the ticket; otherwise its filename or URL shows as text. Images render up to 5 MB each.
- Moving a status works only through the transitions Jira offers. A transition that needs extra fields on a Jira screen fails with the Jira error.
- Bulk create drafts live in memory per host and do not survive an app reload. Create and link jobs live in daemon memory until the plugin restarts; if a job is lost on restart, the last seen results stay on screen with a warning to check Jira.
- Bulk create does not support Sub-tasks, parent, labels, priority, assignees other than the current user, nested lists, clipboard image paste, a file picker, or undoing creation.
- An `unknown` create outcome may still exist in Jira and needs manual checking before retrying.
- **Open all in Jira** uses an issue navigator URL with `issueKey in (...)`, which may hit browser URL length limits for very large batches.

## License

MIT. This is a fork of [tranhuywin/paseo-jira](https://github.com/tranhuywin/paseo-jira) and keeps its copyright. Workflow tabs, the sprint ordering, the story task resolution rules and bulk issue creation are ported from [jira.nvim](https://github.com/dinhmai74/jira.nvim), which is MIT licensed, copyright jira.nvim contributors.

## Development

```bash
npm install
npm run typecheck
npm run check:docs
paseo plugin reload paseo-jira-dev
paseo plugin logs paseo-jira-dev
```

`check:docs` compares the settings and environment tables here, the Paseo version above and the environment names in `OVERVIEW.md` with the code, and fails on any row, default or name that drifts. It runs by hand; this repo has no CI.

Install side by side with the runtime id `paseo-jira-dev` while editing, so a managed `paseo-jira` install keeps its saved settings:

```bash
paseo plugin install "$PWD" --id paseo-jira-dev
```

| Path | Runtime |
| --- | --- |
| `index.client.tsx`, `client/` | Paseo app: screen, settings, ticket detail |
| `index.server.ts`, `server/` | Daemon subprocess: Jira REST calls |
| `shared/` | Both: RPC contracts, settings schema, naming rules |
