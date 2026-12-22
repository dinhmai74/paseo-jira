Lists your Jira Cloud tickets inside Paseo and creates a worktree workspace from one, with the branch, worktree name and title suggested from the ticket.

## Setup

Open Settings → Plugins → Jira and enter your Atlassian site URL, email and an API token from id.atlassian.com → Security → API tokens, then press Test. The token is stored as plain JSON in the daemon's Paseo home, readable by anyone with access to that machine account.

## What it does

- The Jira sidebar item opens a table of tickets showing key, title, context, story points, assignee, status and last update. Three scopes filter it: Current sprint, My tasks and Search all, each run from its own JQL. Typing a key such as ABC-123 looks that ticket up directly; on the first two scopes other text filters the loaded tickets locally, and Search all runs a Jira full-text query.
- Five workflow tabs carry counts: General, Backlog, In development, Ready for review and Other. A ticket is placed by its status name first and its status category second, so custom workflow names still land in the right tab.
- Start on a row creates a workspace with the suggested names and opens an empty agent chat in it. Opening a ticket shows its description, reporter, comments, image attachments and children, and lets you edit the branch, worktree name, title, base ref and project, pick the agent's model, thinking level and mode, or turn off Start agent to only create the workspace. The detail fills the screen, and the row's dialog button opens the narrow dialog instead.
- Children are the Sub-tasks under a Task or Story, and the Tasks and Stories under an Epic, with an Only mine filter. Opening a child keeps the parent, and Back returns to it.
- Story tasks resolve the open ticket to its Stories, then list their children and linked issues across all sprints, with an Only me or All assignees filter. A Story uses itself; other types search linked Stories and a Story parent one hop only.
- Story points come from one custom field, customfield_10206 by default, with three fallbacks. The field is a setting, so a site that stores points elsewhere still shows them.
- A Bug becomes `<bug prefix>/<KEY>-<slug>`, any other type `<other prefix>/<KEY>-<slug>`. The prefixes default to `fix` and `feature`. Set a Naming prompt to have a fast model write the branch, worktree and title instead.
- The Command Center items "Jira: worktree from ticket", "Jira: current ticket" and "Jira: branch tasks" open the screen. The ticket commands read the workspace branch or title; branch tasks also puts the Story tasks section in view.
- A workspace whose branch, or else title, contains a ticket key gets a header button labelled with that key. It shows the current status and the transitions your Jira workflow allows from it; picking one moves the ticket. The same move is available from a row's status badge and from the ticket detail. Open in Jira opens the ticket in the browser. Transitions that need extra fields on a Jira screen fail with the Jira error.
- Estimate is written by a read-only agent that maps the change in the default project and reports a size in changed lines, the files it expects to touch, and the open questions it found, ranked. It runs only when pressed.

## Data flow and limits

Jira requests go from the daemon to your Jira site only, through the Jira Cloud REST API v3, plus v2 for description and comment text, which that version returns as wiki markup. A setting left empty reads the environment or a .env file instead: JIRA_WORKSPACE_URL, JIRA_EMAIL, JIRA_API_TOKEN, JIRA_SPRINT_JQL, JIRA_MY_ISSUES_JQL, JIRA_SEARCH_SCOPE_JQL and JIRA_STORY_POINTS_FIELD. The .env file holds a real token, so it is ignored by git and should stay untracked.

Start opens an agent chat with the Agent prompt setting prefilled but not sent, so nothing reaches the agent provider until you send a message. With a Naming prompt set, the prompt and the ticket key, type and summary go to the naming model. Estimate sends the ticket key, type, summary, parent summary and description to the estimate model, which reads the default project's code in plan mode.

Current sprint and My tasks page through every result, 100 per request. Search all and an exact key lookup stop at the 50 most recently updated tickets, and Search all keeps only tickets updated in the last 20 days unless its JQL says otherwise. An image embedded in a description or comment renders inline when its filename matches an image attachment on the ticket, and otherwise its filename or URL shows as text; images render up to 5 MB. Jira Server and Data Center are not supported.
