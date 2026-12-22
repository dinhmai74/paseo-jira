# Plan: Render embedded images in ticket text (issue #6)

**Plan sizing:** about 170 lines added and 60 removed across 4 files, estimated. Complexity: **moderate**. No new RPC, dependency, setting or server change.

## Scope

**In scope**
- `!file.png!` and `!file.png|width=300!` in a description or comment render as the image, in reading order, including inside bullets, ordered items, quotes, panels, table rows and headings.
- Ordinary exclamation marks stay as written (`Stop! Now!`).
- An expanded image uses its own aspect ratio, bounded by the available width, instead of a fixed 280 px height.
- The one README line and one OVERVIEW sentence that describe the `[image]` placeholder.

**Out of scope**
- Saving or opening non-image attachments. The PR will say so.
- Fetching external image URLs, writing to disk, or changing `server/`.
- Honoring wiki size options (`width=`, `thumbnail`). They are recognized and ignored; the image fits its container.
- Existing parser gaps unrelated to images, such as text before `{code}` on the same line being dropped.
- Version bump, test runner, lockfile changes.

## Assumptions / unknowns / risks

**Checked while planning**
- The current parser turns `Stop! Now!` into `Stop[image]`. It also does this across a line break, because paragraph lines are joined first.
- The current parser loses nested markup. `*bold !a.png! x*`, `[!a.png|thumbnail!|https://x.y]` and even `*[t|https://x.y]*` print a stray private-use character, because placeholders resolve oldest first. An image inside bold or a link needs this fixed.
- The installed desktop app (0.22.3) renders through react-native-web. Its `Image.getSize` accepts callbacks only and returns no promise, and its `onLoad` event has no `source.width`. Sizing must therefore use the callback form of `Image.getSize`.
- `IssueTicketContent` already fetches every image attachment for the list at the top of the ticket. Embedded images share that query key, so they add no Jira requests.

**Assumptions**
- Wiki markup names an attachment by filename only, so two attachments with the same filename cannot be told apart from the text. The plan picks the newest.
- Jira attachment ids increase over time, so the highest numeric id is the newest. `JiraAttachment` has no created date.

**Unknowns**
- The exact text Jira Cloud emits for unusual filenames (backslash escapes, HTML entities, Unicode normalization). Not checked against a real ticket. If a name does not match, the user sees the filename, not a broken image.

**Risks**
- Prose with no space after the mark and ending in an image name, such as `Done!see shot.png!`, still reads as a reference. It shows `see shot.png` without the marks. Rare, and no words are lost.
- Issue #7 edits README and OVERVIEW and may conflict on the lines changed here. Issue #3 may touch the detail view.

## Executive snapshot

| | Current | Target |
| --- | --- | --- |
| `!shot.png!` with a matching attachment | Text `[image]` | The image, at its position in the text |
| Two images on one line | Two `[image]` words | Both images, with the text between them |
| No matching attachment | `[image]` | `shot.png` as text |
| `!https://host/a.png!` | `[image]` | The URL as text, never fetched |
| `Stop! Now!` | `Stop[image]` | `Stop! Now!` |
| Image inside bold or a link | Stray character | The image |
| Expanded image | Full width, 280 px tall | Full width up to its natural width, own aspect ratio |

## What

**Current behavior**
- `parseWikiMarkup(markup)` returns blocks holding a flat `text: string`, and `replaceInline` replaces anything between two `!` marks with `[image]`.
- Attachments render separately through `AttachmentThumbnail`, with no link to the text.

**Desired behavior**
- A user opening a ticket sees each screenshot where the author placed it. Pressing it toggles between full size and thumbnail.
- The attachment list at the top of the ticket stays as it is, with 96 px thumbnails.

## How

**Decision: match attachments inside the parser and return ordered inline parts.**

`parseWikiMarkup(markup, attachments)` gets the attachments that `fetchIssueDetail` already returns. Each prose block replaces `text` with `parts`:

```ts
export type InlinePart =
  | { kind: "text"; text: string }
  | { kind: "image"; attachment: JiraAttachment };
```

- **Ownership:** `shared/wiki-text.ts` decides what is an image, which attachment it is, and what falls back to text. `client/issue-ticket-content.tsx` only draws parts. All the rules can then be tested without React Native.
- **Difference from the brief:** the brief says "emit an image block". Images become parts inside a block instead of separate top-level blocks. A top-level block would split `* before !a.png! after` into two bullets, or lose the indent and quote border after the image. The visible result is what the brief asks for.
- **State:** no new state store. Bytes stay in the `["attachment-image", contentPath]` query. The natural size goes in a second query, `["attachment-image-size", contentPath]`, which runs only when an image is shown large.
- **Data lifecycle:** `WikiBlocks` recomputes blocks when `markup` or `attachments` changes.

**Reference rule (`IMAGE_REFERENCE`)**
- The name cannot start with a space, so `Stop! Now!` never matches.
- The name must be an `http(s)` URL without spaces, end in a known image extension, or be followed by `|thumbnail` or `|key=value` options. The options case covers names without an extension.
- `{{...}}` is matched first and left alone, so an image in inline code stays literal. `{code}` and `{noformat}` bodies never reach this step.
- No lookbehind, so it runs on Hermes. The `{{` branch excludes `{` from its body, because the first prototype was quadratic there (192 ms on 20,000 characters).

**Attachment match (`findImageAttachment`)**
1. Consider only attachments whose type starts with `image/`.
2. Compare the name exactly as written.
3. If nothing matches, compare the percent-decoded name. Malformed encoding keeps the original name.
4. If several match, take the highest numeric id.

**Alternatives rejected**
- Matching in the client: unmatched names would need to be merged back into the surrounding text there.
- Splitting on images before other markup: bold or link text around an image would show stray `*` and `[`.
- Reading sizes from `onLoad`: the web host does not provide them.
- Returning sizes from the daemon: needs image header parsing and an RPC change.

## Flow

1. The user opens a ticket. `getIssueDetailRpc` loads the description, comments and attachments, unchanged.
2. `WikiBlocks` passes the markup and attachments to `parseWikiMarkup`.
3. A matched reference becomes an image part. An unmatched name or URL becomes text. Everything else stays as written.
4. `InlineContent` draws text parts as `Text` and image parts as `AttachmentThumbnail` with `startsFull`.
5. While bytes load, the existing `filename loading…` caption shows. On failure, including images over 5 MB, the existing error caption shows and the rest of the text still renders.
6. Once bytes arrive, `Image.getSize` reads the natural size. Until it answers, or if it fails, the image shows at 96 px.
7. Pressing the image toggles its size. Nothing is submitted or saved.

**Current**

```mermaid
flowchart TD
    A["IssueTicketContent<br/>client/issue-ticket-content.tsx"] --> B["getIssueDetailRpc to fetchIssueDetail<br/>server/jira-client.ts"]
    B --> C["Jira REST v2"]
    C --> D["description and comment bodies"]
    C --> E["attachments with image/* type"]
    D --> F["WikiBlocks"]
    F --> G["parseWikiMarkup(markup)<br/>shared/wiki-text.ts"]
    G --> H["replaceInline image regex"]
    H --> I["Text shows literal &quot;image&quot; placeholder<br/>Also turns &quot;Stop! Now!&quot; into &quot;Stop&quot; plus placeholder"]
    E --> J["AttachmentThumbnail"]
    J --> K["getAttachmentImageRpc to fetchAttachmentImage"]
    K --> L["Image at 96 px<br/>or 280 px tall when expanded"]
```

**Target**

```mermaid
flowchart TD
    A["Same issue detail fetch"] --> B["WikiBlocks<br/>markup and attachments"]
    B --> C["parseWikiMarkup(markup, attachments)"]
    C --> D{"IMAGE_REFERENCE match?"}
    D -->|"yes"| E{"findImageAttachment(name, attachments)"}
    D -->|"no: text as written"| H["InlineContent to Text<br/>no request made"]
    E -->|"match"| F["InlinePart image with attachment<br/>to InlineContent"]
    E -->|"no match or external URL"| G["InlinePart text<br/>filename or URL"]
    G --> H
    F -->|"startsFull"| J["AttachmentThumbnail"]
    A -->|"attachment list images"| J
    J --> K["Query &quot;attachment-image&quot; by contentPath<br/>getAttachmentImageRpc to fetchAttachmentImage"]
    K -->|"when expanded"| L["Query &quot;attachment-image-size&quot;<br/>Image.getSize callback"]
    K -->|"collapsed"| O["96 px thumbnail"]
    L --> M{"Natural size known?"}
    M -->|"yes"| N["Width 100%, maxWidth natural width<br/>own aspect ratio"]
    M -->|"pending or failed"| O
```

## Files

| Path | Action | Symbols | Why |
| --- | --- | --- | --- |
| `shared/wiki-text.ts` | Edit | `InlinePart`, `TextBlock`, `IMAGE_REFERENCE`, `findImageAttachment`, `Replacement`, `replaceInline`, `resolvePlaceholders` and `inlineText` (become `inlineParts`), `parseWikiMarkup` | Reference rule, matching, reading order, nested markup |
| `client/issue-ticket-content.tsx` | Edit | `WikiBlocks`, new `InlineContent`, `AttachmentThumbnail` | Draw parts, size images by aspect ratio |
| `README.md` | Edit line 117 | Limitations bullet | It describes the `[image]` placeholder |
| `OVERVIEW.md` | Edit line 25, one sentence | Limitations paragraph | Same |

**Reuse**
- `AttachmentThumbnail` and its `["attachment-image", contentPath]` query
- `getAttachmentImageRpc` and `fetchAttachmentImage`, with their path check, type check and 5 MB cap
- `JiraAttachment` from `shared/jira.ts`, as a type-only import
- The private-use placeholder scheme in `replaceInline`

**Read first**
1. `shared/wiki-text.ts`
2. `client/issue-ticket-content.tsx`
3. `client/issue-detail-modal.tsx`, lines 281 to 380, for the two layouts that hold this content

## Chunks

| # | Title | Goal | Files | Symbols | Verify | Depends |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Parse and place images | Embedded images appear in order; prose stays intact | `shared/wiki-text.ts`, `client/issue-ticket-content.tsx` | `InlinePart`, `IMAGE_REFERENCE`, `findImageAttachment`, `inlineParts`, `parseWikiMarkup`, `WikiBlocks`, `InlineContent` | Throwaway parser tests on old and new code; typecheck | None |
| 2 | Size by aspect ratio | Large images fit the pane and the dialog | `client/issue-ticket-content.tsx` | `AttachmentThumbnail`, `startsFull` | Typecheck; forbidden-construct greps | 1 |
| 3 | Docs, checks, PR | Docs match behavior; PR open | `README.md`, `OVERVIEW.md` | None | Full check list below, before and after `/simplify` | 1, 2 |

## Implementation steps

**Chunk 1: parse and place images**
1. Add `InlinePart`. Change `paragraph`, `heading`, `bullet`, `ordered` and `quote` from `text` to `parts`. Leave `code` alone.
2. Add `IMAGE_REFERENCE` and `findImageAttachment`.
3. In `replaceInline`, replace the image step. A match stores the attachment in its `Replacement`; an unmatched name stores the name as text; `{{...}}` returns unchanged.
4. Resolve text placeholders newest first, so nested ones resolve. Then split at image placeholders, trim each text part and drop empty ones.
5. Pass `attachments` through `parseWikiMarkup` and `WikiBlocks`, for the description and each comment.
6. Add `InlineContent`, which draws parts in a column. In bullets and ordered items, wrap it in a `View` with `flex: 1` and `minWidth: 0`. Images are never placed inside `Text`. Text-only blocks keep their current look.

**Chunk 2: size by aspect ratio**
1. Add the `startsFull` prop as the initial value of `wantsFull`. Embedded images pass it; the attachment list does not.
2. Add the `["attachment-image-size", contentPath]` query around the callback form of `Image.getSize`, enabled when bytes are loaded and the image is large. Reject on failure or a zero dimension.
3. When the size is known, wrap the image in a `View` with `width: "100%"` and `maxWidth` set to the natural width. Give the image `width: "100%"` and its `aspectRatio`. Otherwise use the 96 px style.
4. Remove the 280 px style and its comment.

**Chunk 3: docs, checks, PR**
1. README line 117 becomes: "An image embedded in a description or comment renders inline when its filename matches an image attachment on the ticket. Otherwise its filename or URL shows as text. Images render up to 5 MB each."
2. The OVERVIEW sentence gets the same meaning. Nothing else in either file changes.
3. Run the checks, then `/simplify`, then the checks again.
4. Commit as `feat: NO-TICKET: render embedded images in ticket text`, push, and open the PR against `dinhmai74/paseo-jira` `main` with `Closes #6`. Do not merge.

## TODO

1. [ ] Parse and place images
2. [ ] Size by aspect ratio
3. [ ] Docs, checks, PR

## Edge cases / security concerns

| Case | Result |
| --- | --- |
| `!a.png!!b.png!` | Two images |
| `!my shot.png!`, `!my%20shot.png!` | Both match `my shot.png` |
| An attachment really named `a%20b.png` | The exact match wins |
| Same filename twice | Newest image; both stay in the attachment list |
| Name matches a PDF or video | Filename as text |
| `!a.png`, `a.png!`, `! a.png!` | As written |
| `!clip.mp4!` without options | As written |
| Image inside `{code}`, `{noformat}` or `{{...}}` | As written |
| Image larger than 5 MB | Existing error caption |
| Small icon | Not enlarged past its natural width |
| Very tall screenshot | Full height at the available width; press to shrink |

**Security**
- Text from a ticket only selects among attachments Jira returned for that ticket. It never forms a URL or path.
- The daemon still validates `contentPath` before sending the API token. That code does not change.

## Verification / tests

**Throwaway parser tests, outside the repo**
- Run one case table against `origin/main` and the new parser. `Stop! Now!` must fail on the original and pass on the new one.
- Cover options, several images on a line, adjacent images, bullets, ordered items, quotes, headings, table rows, bold, links, unknown names, external URLs, duplicate names, percent-encoded and malformed names, spaces, ordinary and unbalanced marks, code blocks, and inline code.
- Time oversized input: long runs of `!`, `!a|`, `{{` and `!a.png!`.

**Repo checks, before and after `/simplify`**
- `npm run typecheck`
- `npx tsc --noEmit --noUnusedLocals`
- Greps for `toSorted`, regex lookbehind, DOM globals, lowercase JSX tags, `className`, `onClick` and em dashes in added lines
- `git diff --check`, and no change to `package-lock.json`

**Not verifiable here**
- Appearance in the pane and the dialog, on desktop or mobile. The PR and final report will list it as unverified.
- Behavior on a real ticket, unless Jira credentials are already in the environment.

## Success criteria

- Matching embedded images render in reading order in descriptions and comments.
- Unknown names and external URLs show as text and cause no request.
- `Stop! Now!` stays as written.
- By layout rules, an expanded image cannot be wider than its container, and no fixed 280 px height remains.
- All repo checks pass, only the four listed files change, and the PR states what is out of scope and unverified.
