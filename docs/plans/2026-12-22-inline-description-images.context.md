# Context: Render embedded images in ticket text (issue #6)

Plan: `docs/plans/2026-12-22-inline-description-images.md`

## Task
Implement issue #6 of `dinhmai74/paseo-jira` in this worktree, on `feat/6-inline-description-images`. **Wait for the user's go-ahead before changing source.** This replaces the earlier instruction to implement without plan approval.

## Current behavior
- `parseWikiMarkup(markup)` turns anything between two `!` marks into `[image]`, including `Stop! Now!`.
- Image attachments render only in the list at the top of the ticket, at 96 px or 280 px tall.

## Target behavior
- A reference that matches an image attachment renders as that image, in reading order.
- Unknown names and external URLs show as text. Ordinary exclamation marks stay as written.
- Expanded images use their own aspect ratio, up to their natural width and the available width.

## Architecture decision
- `parseWikiMarkup(markup, attachments)` matches attachments and returns `parts: InlinePart[]` on prose blocks. The client only draws them.
- Images are parts inside a block, not top-level blocks, so bullets and quotes keep their structure.
- Bytes reuse `["attachment-image", contentPath]`. Natural size uses `["attachment-image-size", contentPath]`.

## Start here
1. `shared/wiki-text.ts`
2. `client/issue-ticket-content.tsx`
3. `client/issue-detail-modal.tsx`, lines 281 to 380

## Key symbols
- `shared/wiki-text.ts`: `TextBlock`, `Replacement`, `replaceInline`, `resolvePlaceholders`, `inlineText`, `parseWikiMarkup`; new `InlinePart`, `IMAGE_REFERENCE`, `findImageAttachment`, `inlineParts`
- `client/issue-ticket-content.tsx`: `WikiBlocks`, `AttachmentThumbnail`, `IssueTicketContent`; new `InlineContent`, `startsFull`
- `shared/jira.ts`: `JiraAttachment` (`id`, `filename`, `mimeType`, `sizeBytes`, `contentPath`), `getAttachmentImageRpc`

## Reuse map
| Need | Use |
| --- | --- |
| Image bytes, path check, 5 MB cap | `getAttachmentImageRpc`, `fetchAttachmentImage` |
| Loading and error captions, press to toggle | `AttachmentThumbnail` |
| Protecting inline markup while scanning | Private-use placeholders in `replaceInline` |

## Chunk checklist
- [ ] 1 Parse and place images (`shared/wiki-text.ts`, `client/issue-ticket-content.tsx`)
- [ ] 2 Size by aspect ratio (`client/issue-ticket-content.tsx`)
- [ ] 3 Docs, checks, PR (`README.md` line 117, `OVERVIEW.md` line 25)

## Scout notes
- `npm ci` succeeded without `--legacy-peer-deps`. The tree was clean afterwards.
- Node 26 can import `shared/wiki-text.ts` directly, so throwaway tests need no build step.
- `parseWikiMarkup` is called only from `WikiBlocks`.
- Placeholders resolve oldest first, so nested markup leaks a private-use character. Resolve newest first: a later replacement can only contain earlier ones.
- The desktop app 0.22.3 uses react-native-web. `Image.getSize` takes callbacks only, and `onLoad` has no `source` dimensions. If an image has no dimensions, `getSize` may never answer, so the 96 px fallback must not depend on it.
- Prototype rule, run in memory on 26 cases:
  `\{\{[^}\n]+\}\}|!(?!\s)(https?:\/\/[^\s!|]+|[^!|\n]+\.(?:png|jpe?g|gif|webp|bmp|svg|heic|heif|avif|tiff?|ico|jfif)|[^!|\n]*[^!|\s](?=\|(?:thumbnail\b|\w+=)))(?:\|[^!\n]*)?!` with flags `gi`.
  Change the first branch to `[^{}\n]+`. As written it took 192 ms on 20,000 characters of `{{`; the other oversized inputs took under 1 ms. The changed form has not been timed.
- Every image attachment is already fetched for the list, so embedded images add no Jira requests.

## Do not
- Change `server/`, the RPC contract, `package.json`, the lockfile or the version.
- Write to Jira, look for tokens, or reload the `paseo-jira-dev` plugin or the daemon.
- Use `toSorted`, regex lookbehind, DOM globals, lowercase JSX tags, `className`, `onClick` or em dashes.
- Add a test runner, tidy unrelated code, create worktrees, or merge the PR.

## Scope boundaries
- Out: saving or opening non-image attachments, external image fetches, honoring wiki width options, unrelated parser gaps.

## Open questions
1. Embedded images start large and the attachment list keeps thumbnails. Proposed default: yes.
2. Whether to commit these two plan files with the PR. Proposed default: no, to keep the diff tight, although earlier plans were committed.

## Residual risks
- `Done!see shot.png!` with no space after the first mark loses its marks.
- Same-name attachments cannot be told apart from the text; the newest is a guess.
- Jira's escaping of unusual filenames is unverified. A miss shows the filename.
- README and OVERVIEW may conflict with issue #7.

## Verification quick ref
- Throwaway tests outside the repo, against `git show origin/main:shared/wiki-text.ts` and the new file
- `npm run typecheck`
- `npx tsc --noEmit --noUnusedLocals`
- Forbidden-construct greps, `git diff --check`, `git status --short`
- `/simplify`, then all checks again
- UI appearance: list as unverified
