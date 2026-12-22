# paseo-jira

![version](https://img.shields.io/github/package-json/v/tranhuywin/paseo-jira)

A [Paseo](https://paseo.sh) plugin that lists your Jira Cloud tickets and creates a worktree workspace from any of them, with the branch, worktree name and title suggested from the ticket.

![Jira ticket list with sample issues](assets/ticket-list.png)

## Features

- **Jira screen** in the sidebar: a table of tickets with key, title, context (parent epic or project), assignee, status and last update.
- **Two scopes**: *Assigned to me* and *Search all*. Type a key such as `ABC-123` to jump to that ticket, or any text for a full-text search.
- **Status filter chips** with counts (In progress, To do, Done), grouped by Jira status category, so custom workflow names still get the right colour.
- **Start →** on every row creates a workspace in one click using the suggested names and opens an empty agent chat in it.
- **Ticket detail**: open a ticket to review its metadata, edit the branch, worktree name, title, base ref and project, pick the agent's model, thinking level and mode, and turn off *Start agent* to only create the workspace.
- **Estimate** on every row: a read-only agent maps the change in the default project and shows a size range in changed lines, the files it expects to touch, and the count of Blocker and High open questions. The ticket detail lists every open question by rank, the work outside the repo and the files. It runs only when pressed, takes about a minute, and keeps results until the plugin restarts.
- **Command Center**: `Jira: worktree from ticket` opens the screen from ⌘K.
- **Ticket status button**: a workspace whose branch (or title) contains a key such as `ABC-123` gets a header button. It lists the transitions Jira allows from the current status and moves the ticket in one click, with an *Open in Jira* link to the ticket.

## Requirements

- Paseo `>=0.12.0-beta.1` with plugins enabled (Settings → Plugins → Enable plugins).
- A Jira Cloud site and an [Atlassian API token](https://id.atlassian.com/manage-profile/security/api-tokens).
- The target project registered in Paseo as a git project.

## Install

```bash
git clone https://github.com/tranhuywin/paseo-jira.git
cd paseo-jira
npm install
paseo plugin install "$PWD"
paseo plugin ls   # paseo-jira should be running
```

## Setup

Open Settings → Plugins → Jira, fill in the fields below, press **Save**, then **Test**. The Site URL, Email, API token and both queries also read the environment or a `.env` file when their setting is empty.

| Setting | Default | Purpose |
| --- | --- | --- |
| Site URL | empty | `https://your-site.atlassian.net`. Empty reads `JIRA_WORKSPACE_URL` |
| Email | empty | Atlassian account email. Empty reads `JIRA_EMAIL` |
| API token | empty | Atlassian API token. Empty reads `JIRA_API_TOKEN` |
| My issues JQL | `assignee = currentUser() AND statusCategory != Done` | Query for *Assigned to me*. Empty reads `JIRA_MY_ISSUES_JQL` |
| Search scope JQL | `updated >= -20d` | Query for *Search all*: only tickets updated in the last 20 days. Jira requires a bounded query, for example `project in (ABC)`. Empty reads `JIRA_SEARCH_SCOPE_JQL` |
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

## Environment defaults

A setting left empty reads the process environment, then a `.env` file. The matching process variable wins over the file, and a filled setting always wins over both.

| Variable | Setting |
| --- | --- |
| `JIRA_WORKSPACE_URL` | Site URL |
| `JIRA_EMAIL` | Email |
| `JIRA_API_TOKEN` | API token |
| `JIRA_MY_ISSUES_JQL` | My issues JQL |
| `JIRA_SEARCH_SCOPE_JQL` | Search scope JQL |

The daemon reads `.env` from the working directory and its parents, the plugin directory and the Paseo home (`${PASEO_HOME:-~/.paseo}`). The nearest file wins, `export` prefixes, quotes and `#` comments are accepted, and unquoted line breaks end the value. So a global Jira token works for every project:

```bash
JIRA_WORKSPACE_URL=https://your-site.atlassian.net
JIRA_EMAIL=you@example.com
JIRA_API_TOKEN=your-token
```

Nothing from the environment is stored; only the resolved values reach your Jira site.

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
- Jira requests run in the daemon process and go only to the configured Jira site, through the Jira Cloud REST API v3.
- **Start** opens an agent chat without sending anything; nothing reaches the agent provider until you send a message.
- **Estimate** sends the ticket key, type, summary, parent summary and description to the estimate model, which reads the default project's code in plan mode.
- With a *Naming prompt* set, the prompt and the ticket key, type and summary go to the naming model when you open a ticket or press **Start →**.

## Limits

- Jira Cloud only; Jira Server and Data Center use a different search API.
- Each query returns the 50 most recently updated tickets, and *Search all* keeps only tickets updated in the last 20 days unless the Search scope JQL or `JIRA_SEARCH_SCOPE_JQL` says otherwise.

## Development

```bash
npm install
npm run typecheck
paseo plugin reload paseo-jira
paseo plugin logs paseo-jira
```

| Path | Runtime |
| --- | --- |
| `index.client.tsx`, `client/` | Paseo app: screen, settings, ticket detail |
| `index.server.ts`, `server/` | Daemon subprocess: Jira REST calls |
| `shared/` | Both: RPC contracts, settings schema, naming rules |
