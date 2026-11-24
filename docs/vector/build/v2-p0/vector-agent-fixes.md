# vector-agent-fixes: BT08A-OBS, 26, BT07A-14, BT08B-1, BT13-2, BT05-12

Branch `vector-agent-fixes`, cut from origin/main `edbc4a8c3`. It covers six Vector v2 leftover @vector items. This
note also replaces the planned `vector-mention-copy.md` (BT13-2) and `vector-fd3-probe.md` (BT05-12). Every switch
stays off: `VECTOR_GITHUB_BRAIN_ENABLED` is unset (so brain-download answers 503 and no live run has a Brain key), the
@vector GitHub App is unregistered, and CLI changes reach users only in a release. No draft PR for this branch.

Not edited, by rule: `packages/core/src/review/workflow.ts` (VectorScope; BT08A-OBS (a) `mintEnv` stays blocked with
V24-carries), `packages/engine/src/session/posting.ts`, `session/prompt.ts` and core `brain/brain.ts` (#73),
`github.publish.ts` (only its test is edited), `github.sandbox.ts` (native-isolation-qual) and
`github.run-helpers.ts`.

The drafter of this branch did not hold the Bun turn: no test, typecheck or mutation was run while drafting. Each item
below names the proving test, the source files to revert for the red-before run, and the mutation to run; the runs
themselves and their sha256 checks are for the holder of the Bun turn, and their results go in this note.

## 2026-11-21: BT08A-OBS (d), one shared session fixture

`artifactZip` and the archive builder existed as drifting copies in `github.agents-journey.test.ts`
(`sessionArchive`, `artifactZip`) and `github.agent-codium.test.ts` (`artifactZip`, and `archiveShare`'s builder).
New `packages/engine/test/cli/github.session-fixture.ts` exports `artifactZip` and `sessionArchive` (the real
SessionArchive over the test runtime's database, projects resolving to the instance's own). Both files import it;
codium's `archiveShare` keeps its share wrapper (every method but the archive's export and import dies) around
`sessionArchive()`. It stays out of `github.agent-fixture.ts`, whose module graph is heavier. The new module is a
test helper, not a test file (no `.test.` in its name), and no other open PR or wave-B branch names it.

- Kept on purpose: the BT05 case "the default export is the session archive's ..." builds its own archive with a project
  service whose every method dies ("An export resolves no project."). It is stricter than the shared builder, whose
  `resolve` answers, so it is not a drifting copy and is left as it is.
- Acceptance: after this commit `git grep -n "function artifactZip"` finds one definition (the fixture's), and no
  `sessionArchive` is defined outside it. No case was added, removed or renamed in either file, and no assertion
  changed.
- Imports that only the removed copies used are gone from both files (journey: `Context`, `Layer`, `ZipWriter`,
  `EventV2`, `ProjectV2`, `InstanceRef`, `EventV2Bridge`; codium: the zip.js import and `InstanceRef`).
- Check for the Bun-turn holder: both files' case counts unchanged and green (`bun test --timeout 30000
  test/cli/github.agent-codium.test.ts`, then the journey file, from `packages/engine`; the journey's follow-up cases
  run on Linux only).

## 2026-11-21: BT08A-OBS (b), `messageOf` no longer prints "[object Object]"

**The gap** (deviations BT08a item 1, second observation). `messageOf` in `github.agent.ts` was
`cause instanceof Error ? cause.message : String(cause)`. Own key's `reportError` gets an assistant turn's stored
session error, a `{name, data}` object (`MessageV2.fromError(...).toObject()`), so the line read
"Agent error: [object Object]"; the next line (`errorLine`) still carried the message.

**The fix.** `messageOf` (now exported, for its unit test) keeps an Error's message; for any other object it answers
its `data.message`, else its `message`, else its `name` (each only when a non-empty string), else `String(cause)`.
P6 is unchanged: on Codium `errorLine` replaces gateway text with the reason line, and `reportError` is a no-op.

**Tests** (`packages/engine/test/cli/github.agent-phase.test.ts`, CI lane: this file starts `bun -e` through the
shell tool):

- "an own-key turn's stored error logs the provider's message, never [object Object]" (describe "refusals"): a
  writer's own-key dispatch whose model answers 400 `{error: {message: "boom", code: "MODEL_PLAN_RUN_LIMIT"}}` (the
  same body shape the case above it pins as "APIError: limit"). It logs `error: Agent error: boom` and no line holds
  "[object Object]".
- "messageOf reads a stored session error's own words, never [object Object]" (describe "routing, models and the
  command line"): `data.message`, then `message`, then `name`, an Error, a string, and `{}` falling back to String().
- Red-before: put back main's body of `messageOf` in `packages/engine/src/cli/cmd/github.agent.ts`
  (`return cause instanceof Error ? cause.message : String(cause)`) and keep the `export`, or the test file cannot
  import it. Both cases fail. That is also the mutation ("revert to `String(cause)`"); record its sha256 after the
  restore.

## 2026-11-21: BT08A-OBS (c), plain evidence in the v3 bundle body

**The gap** (deviations BT08a item 1, first observation). `buildEvidenceBody` writes each check as `<details>`,
`<summary>`, `<code>` and a backtick fence. The v3 publisher sanitizes the whole bundle body as model text
(`github.publish.ts` `sanitizeModelText`: `<` and `>` become entities, every backtick becomes `'`), so a v3 pull
request showed literal `&lt;details&gt;` and `'''text` lines.

**Lead ruling (recorded here and in the lane's deviations log):** drop the markup in the bundle path only. V21 ("bundle
text is untrusted") is unchanged: the publisher still sanitizes every byte of the body.

**The fix** (`packages/engine/src/cli/cmd/github.evidence.ts`, `github.agent.ts`):

- `EvidenceInput.plain`. In plain mode each check is one list line, `- ✅ <command> (exit 0)` (the icon and status as
  before), with its output under it as an indented code block. The command is text, never a code span: whitespace
  runs, line breaks included, become one space so a multi-line command cannot end its list item, and a backtick
  becomes `'`. The changes table leaves out the code span around each file name (`escapeCell` already turns a backtick
  in a name into `'`). Compacting and truncation run the same way in both modes.
- The output block is indented six spaces, not four: the list item's content starts at column 2, and CommonMark needs
  four more for a code block inside it (four spaces would fold the output into one paragraph). Blank lines stay blank
  inside the block.
- Only `github.agent.ts` `work()` (the v3 bundle path) passes `plain: true`. `github.run-helpers.ts`'s legacy own-key
  path, which posts the body itself, keeps the markup (its file is unchanged).
- Known limit, for the lead: inside the code block GitHub does not decode entities, so an output line with `<`, `>` or
  `&` shows `&lt;`, `&gt;` or `&amp;` there, and a backtick in output shows as `'`. That is the cost of V21's
  sanitizing, which this ruling keeps.

**Tests:**

- `packages/engine/test/cli/github.evidence.test.ts`, "plain mode writes no HTML and no backtick: one line per check,
  its output indented under it": no `<details>`, `<summary>` or `<code>`, no backtick anywhere, the file cell without
  a code span, each check's line and its six-space-indented output (a blank output line kept), and the default (no
  option) still has the markup.
- `packages/engine/test/cli/github.publish.test.ts`, "plain evidence publishes with no escaped markup or broken fence,
  where the markup form would show both": `sanitizeModelText` of the markup body has `&lt;details&gt;` and `'''text`
  (the bug); the plain body published through the real `publishBundle` has the list line and indented output and none
  of `&lt;details&gt;`, `&lt;summary&gt;`, `&lt;code&gt;` or `'''`.
- Wiring: `github.agent-codium.test.ts` (the BT06 follow-up case's first run) now expects
  `- ✅ echo lint-run-one (exit 0)` and no `<details>`, `<summary>` or `<code>` in the bundle body, where it expected
  `<code>echo lint-run-one</code> (exit 0)`. That is the new contract, equally strict, not a loosening. The journey's
  follow-up case (`github.agents-journey.test.ts`, Linux) now expects the list line in the published pull request
  body and no `&lt;details&gt;` or `'''`, where it checked only the command and "(exit 0)".
- Red-before: revert `packages/engine/src/cli/cmd/github.evidence.ts` (the evidence and publish cases fail: the
  former on a missing option, which the markup ignores, the latter on `&lt;details&gt;`), and separately drop
  `plain: true` from `github.agent.ts` `work()` (the codium and journey assertions fail).
- Mutation: make plain mode fall through to the markup branch (delete the `if (plain) { ... continue }` block in
  `formatChecks`); the evidence and publish cases must fail. Record the sha256 after the restore.

## 2026-11-21: v2 item 26 (B08-PROPOSALS), a desktop Brain run's drafts return for review

**The gap** (deviations BT07b item 2). B08 promises that drafts return for review (`codium-build-spec.md` B08), but a
desktop Brain run never wrote `brain/proposals.json`: every memory write of a GitHub run is held as `quarantined`
(its task text is outside content), while `CloudBrain.proposals` and core's `BrainRunProposals.select` kept only
`proposed` records, and `github.agent.ts` never called `CloudBrain.proposals`. The desktop's returned-proposals preview
refuses an artifact without that file, so the Brain-key artifact had no production reader.

**Lead ruling (recorded here and in the lane's deviations log):** build it. Drafts return as proposals, unpinned, and
any failure drops only the drafts, never the save.

**The fix:**

- `packages/core/src/brain/run-proposals.ts`: `select` accepts `proposed` or `quarantined` repository records created
  at or after the run's start, not private, no file mirror (archived, active and every other status stay home). `pack`
  writes every packed entry and skill with `status: "proposed"` and `pinned: false`, so nothing arrives active,
  approved or pinned; the codec (`run-proposals-codec.ts`) is unchanged and still refuses any other status on decode.
  Skills stay off for a public repository.
- `packages/engine/src/brain/run-bundle.ts` `CloudBrain.proposals`: the same widening in both list filters (memory
  and skills); `place.held` still answers nothing, and the `SessionPosting.check` screen is unchanged.
- `packages/engine/src/cli/cmd/github.agent.ts`: `writeConversation`, on a desktop Brain run only (the save under the
  Brain key its download gave it), packs the run's drafts with `CloudBrain.proposals` (new `returnedDrafts`) and seals
  them as the `brain/proposals.json` attachment beside the session and the approved bundle. `startedAt` is the
  phase's start by the wall clock (Brain records are stamped with `Date.now()`; `AgentClock.now` is faked by tests for
  the deadline). The skills decision is public when either the approval or the event says public (stricter than the
  approval's view alone). The budget is the least of what the session and the bundle leave of the save's size bound
  (`sessionBytes - SESSION_HEADROOM`, the same bound the "too large" check uses) and the codec's combined 512 KiB for
  the bundle and the drafts. Any failure drops only the drafts: an error or refusal from `CloudBrain.proposals`
  (caught), no room (nothing packed), and a seal that refuses the drafts (the save seals again without them). The
  Brain module graph is imported only on that path. `SessionSave.encrypt` gains the optional `proposals` field the
  codec already accepted. The header and `saveConversation`/`writeConversation` docblocks are updated.
- The Brain-key save stays (deviations BT07b items 3 and 10, option 2): with drafts returning it has a production
  reader. Its stored-data inventory line is in the lane's deviations log (internal docs; the Privacy page is not
  touched).

**Tests:**

- `packages/core/test/brain/run-proposals.test.ts`, "quarantined repository drafts of this run return as unpinned
  proposals; older, private, personal, mirrored and archived ones stay home": a quarantined draft and skill of the run
  pack as `proposed`, unpinned (from a pinned fixture), and the others do not; a public repository packs the entry and
  no skill. Red on main (nothing packs).
- `packages/engine/test/cli/github.agent-codium.test.ts`, describe "the Brain history (B08, BT07b)":
  - "a desktop Brain run returns its held repository drafts in brain/proposals.json under the Brain key" replaces
    BT07b's "a memory write in a desktop Brain run is held for review, never proposed, so the saved conversation
    carries no returned drafts", whose last assertions pinned the gap this item closes (a tripwire the ruling flips,
    not a loosening). The fake model's `memory` `add` is still stored `quarantined` with hold `web` at home; the save,
    under the Brain key with no request beyond brain-download and the settle, lists `session.json`,
    `brain/bundle.json` and `brain/proposals.json`, the bundle as approved, the drafts with kind `brain-proposals`
    and this run's origin and no approval, and the drafts open through `RunProposalsCodec.parse` (as the desktop
    opens them, as public) as one `proposed`, unpinned repository lesson and no skill. Red on main.
  - "a non-Brain Codium run writes no proposals, though its agent wrote a repository draft": a ticket dispatch with an
    empty upload id saves under the ordinary key with only `session.json`. Green on main as well: it guards the Brain
    run condition (mutation: call `returnedDrafts` on every save).
  - Unchanged and still expected to hold: K1's "no proposals" (its model writes no memory).
- `packages/desktop/src/main/github-agents-brain.test.ts`, "a desktop Brain run's held drafts, sealed as its save now
  writes them, preview as proposals and import unapproved once" (BT07b item 14's deferred desktop case): drafts stored
  `quarantined`, packed by core's `BrainRunProposals.pack` (the function `CloudBrain.proposals` delegates to) and
  sealed beside the approved bundle under the run's Brain key, preview through `previewReturned` as `proposed`,
  unpinned records and import once through `importReturned` (a second import is refused). Red on main: the fixture's
  pack returns nothing ("Fixture drafts did not pack"). The engine's own `CloudBrain.proposals` over a real runner
  Brain is covered by the codium case above; the desktop test does not load the engine's runtime.
- Red-before: revert `packages/core/src/brain/run-proposals.ts` (core, codium and desktop cases fail), and separately
  `packages/engine/src/brain/run-bundle.ts` or the `returnedDrafts` call in `github.agent.ts` (the codium case fails).
- Mutation: keep `status === "proposed"` only in `select`; the core case must fail. Record the sha256 after the
  restore.
- Risk noted for the Bun-turn holder: every Brain-key save now runs `CloudBrain.proposals` (a local Brain read and the
  posting check, no network). If a codium Brain case other than the two above fails on a new `brain/proposals.json`,
  its run created a repository draft (for example through the skill learner, which pure mode turns off in production)
  and the case needs reading, not loosening.

## 2026-11-22: BT07A-14, a desktop Brain run's output is screened against the approved context it was shown

**The gap** (deviations BT07a items 14 and 5). A desktop Brain run's model is shown the Brain context its owner
approved, and a reply can quote it. `record()` screens title, body and comment with `SessionPosting.headless`, which
checks against the runner's own Brain, and that Brain deliberately never holds the approved context, so a quote was
printed in the job log and posted. Separately, `ensureTitle` (`session/prompt.ts`) sends the first 1,500 characters of
the first non-synthetic user text to the title helper, so the start of the `<brain_context>` block reached it.

**Lead ruling (recorded here and in the lane's deviations log):** a match is dropped the way the posting check drops
repeated memory (the whole sentence goes; an empty title becomes the fallback title and an empty body or comment
`WITHHELD`), on every repository, whenever the model was shown the approved context. For the title helper: **the fixed
title**, not the synthetic part. A synthetic part would change what reaches the model (the task would arrive as two
text parts instead of one), and sending it needs `GithubRunHelpers.chat` in `github.run-helpers.ts`, which is not
this branch's file. The session that gets the block is created with a set title instead, which leaves the task text
exactly as before.

**The fix:**

- New `packages/engine/src/cli/cmd/github.brain-screen.ts` (pure; it imports nothing, so neither core's Brain graph
  nor `session/posting.ts`, which is in #73, is loaded). `approvedScreen(approved)` decodes the exact approved bytes
  (the run bundle JSON the block is built from), collects the prose of every memory entry (`text`) and skill (`text`,
  `skill.description`, `skill.procedure`), and splits it and each screened text into sentences (a sentence ends at a
  line break, or after `.`, `!` or `?` before whitespace). Sentences are compared with whitespace runs as one space, no
  leading list or quote marker, no closing mark, in lower case. A screened sentence goes when it contains an approved
  sentence of at least `MATCH_CHARS` (24) characters, or equals a shorter one. A skill's name, checks and commands and
  the insight rows are left out of the match: they are identifiers, command lines and figures that a run's own evidence
  repeats legitimately. Bytes that do not decode as a run bundle fail closed: every text comes back empty.
  `screenApproved(parts, approved)` applies it to a run's title, body and comment (an absent part stays absent).
- `github.agent.ts`:
  - `readBrain` now answers the block's text with the exact approved bytes it was built from; `work()` takes the
    approved bytes from this run's block, or from the kept Brain context when a restored history already holds the
    block (the same bytes, by the restore's digest check), and passes them to `record()` as `Result.approved`.
  - The job log's `clean` (the session events `subscribeSessionEvents` prints) runs the screen after the credential
    redaction, so a reply's repeat never reaches a public log.
  - `record()`, after `SessionPosting.headless`, runs `screenApproved` over title, body and comment when
    `Result.approved` is set (new `withoutApproved`): an empty title becomes the fallback (the existing `title?.trim()
    || fallback` rule), a body or comment that had text and is left empty becomes `WITHHELD`, and one fixed line
    (`BRAIN_CONTEXT_REMOVED`: "Vector removed text that repeated the Brain context approved in the Vector app.") says
    that something was removed, never what (P6 and INV-H1 clean). The run still publishes.
  - The session that gets the block is created with the thread title or `FALLBACK_TITLE`. `ensureTitle` titles only a
    session whose title is still the default, so it sends no title request at all for that session. A restored session
    already holds an earlier real task, so `ensureTitle` titles none of its later requests either (unchanged).
- Not edited: `session/prompt.ts` and `session/posting.ts` (#73).
- The new module and its unit test are recorded here as new files beside listed ones; no other wave-B branch or open
  PR names either (the other wave-B specs list `github.brain-screen.ts` only as this branch's file).

**Tests:**

- `packages/engine/test/cli/github.agent-codium.test.ts`, describe "the Brain context (B08, BT07a)", "a desktop Brain
  run's reply that quotes approved memory loses those sentences in its title, body, comment and log and still
  publishes, and the title helper never gets the block": the fake model's reply quotes the approved lesson's first
  sentence and its summary turn (the bundle's title) answers only that sentence. The run publishes (`changes`, the
  patch holds `NOTES.md`); `summary.json`'s title is `FALLBACK_TITLE`, its comment is the reply without the quoted
  sentence and its body starts with it; no log line or summary field holds the lesson's marker or its words; the
  removal line is logged once; the session was created with `FALLBACK_TITLE`; and no title helper request holds
  `brain_context`. A second run whose reply and title quote nothing posts both unchanged and logs no removal line.
  `brainRun` gains a `title` option (the summary turn's answer). Red on main: the title is the quote, the comment holds
  it, and the session's title is not the fallback.
- `packages/engine/test/cli/github.brain-screen.test.ts` (new, pure): the long and short matching rules and the kept
  layout; a skill's prose matches, its name, checks, commands and the insight rows do not; absent parts; five kinds of
  undecodable bytes fail closed; and a text's spans join back to the whole text.
- Red-before: revert `packages/engine/src/cli/cmd/github.agent.ts` to the previous commit (the codium case fails on the
  title, the comment, the log and the session title). The unit test fails without
  `packages/engine/src/cli/cmd/github.brain-screen.ts` (new file: its import fails).
- Mutations: (1) skip the screen (`record()` uses `posted` as it is, and `clean` stays `deps.credentials.redact`): the
  codium case must fail on the comment, body, title and log; (2) drop the fixed title (create the session with
  `{ permission: NO_QUESTIONS }` only): the codium case must fail on the session title, and on the title request when
  the Codium catalog serves a title helper. Record each and the sha256 after the restore.

## 2026-11-22: BT08B-1, no workflow version bump (docs-only lead ruling)

**The question** (deviations BT08b item 1, progress "BT08b" deferred list). The BT08b fix added `VECTOR_PROMPT` to the
v3 publish step without bumping `GithubAgents.WORKFLOW_VERSION`, so the CLI's reinstall check, which compares only the
version, would not flag a v3 file written before that fix.

**Lead ruling (recorded here and in the lane's deviations log): no bump.** No v3 file without the publish step's
`VECTOR_PROMPT` can exist in the wild. The three facts, re-read on 2026-11-22:

1. `WORKFLOW_VERSION = "3"` and `MIN_CODIUM_WORKFLOW_VERSION = 3` (`packages/core/src/github-agents.ts`) first landed in
   3d9e2f6db on 2026-10-30. The newest published release is 1.99.110 (2026-10-24; 1.99.111 is a draft, per the
   repository's release list), and no release tag contains 3d9e2f6db (`git tag --contains 3d9e2f6db` is empty).
2. `buildAgentsWorkflow` refuses any CLI below `MIN_AGENTS_CLI = "1.99.121"` (same file), and the desktop is at 1.99.120
   (`packages/desktop/package.json`): no released or current CLI can be pinned by a v3 file.
3. The @vector GitHub App is not registered (owner item 21), so no repository was set up through the App.

A bump would only move the goldens (`github.workflow.test.ts`), `verify-github-app.ts`, `verify-sharing.ts` and mint's
`workflowUpdate` comparison in `api/_lib/cloud-agents-api.ts` (a file of open PR #75) for files nobody can have.
**Reopen** if the owner says a CLI at or above 1.99.121 was published to npm from a development branch: then bump
`WORKFLOW_VERSION` and `MIN_CODIUM_WORKFLOW_VERSION` together, with the goldens regenerated by the snapshot update.
No code change, so no test.

## 2026-11-22: BT13-2, the setup card no longer says "Reviews every pull request."

**The gap** (deviations BT13 items 2 and 5). `packages/app/src/features/github-agents/setup-card.tsx` rendered
"Reviews every pull request." for a current workflow with `options.autoReview`; INV-H1 bans "every pull request" in
cloud-agent copy, and the app had no copy guard beyond `ACTIONS_COPY` (`agents-model.test.ts`).

**The fix** (the string proposed in BT13 item 2, matching the setup checkbox "Review pull requests automatically"):

- `setup-card.tsx`: "Reviews every pull request." becomes "Reviews pull requests automatically."
- `packages/app/e2e/regression/vectorscope-changes-and-automatic-reviews.spec.ts` (not a VectorScope-owned path and in
  no open PR): the test is renamed "Vectorscope says the workflow reviews pull requests automatically instead of
  offering to set it up" and expects "Reviews pull requests automatically."; the comment-only case expects
  `not.toContainText("Reviews pull requests automatically")` (the checkbox label "Review pull requests automatically"
  has no "s" after "Review", so it does not satisfy that text); its comment now reads "Automatic reviews stay a choice
  in the workflow setup below." The spec runs in test.yml's full app e2e job (`test:e2e`, testDir `./e2e`).
- New `packages/app/src/features/github-agents/copy-guard.test.ts` (an app unit test: the app's `test:unit` runs every
  `*.test.ts` under `src`). It reads, as text, every component (`*.tsx`) of `features/github-agents/`,
  `features/scheduled/automations.tsx` and `components/settings-v2/github-agents.tsx`, and fails on any line matching
  `/every PR|every pull request|guarantee|24\/7|\bSLA\b|exclusive|hosted|cloud hours|cloud capacity|our cloud/i`.
  **Final word list:** `agents-model.test.ts`'s ACTIONS_COPY list without `compute` (the Automations card's "Run in
  GitHub Actions when this computer is off" contains it legitimately), with `guarantee` for `guaranteed` (it also
  catches "guarantees") and `\bSLA\b` as a word. Read on 2026-11-22: no other word of the list appears in the three
  places today, and "every pull request" appeared only at `setup-card.tsx:318`. The guard also checks that it read the
  setup card, the run dialog, the Automations card and the settings page (so it cannot pass on an empty list), and
  that the setup card carries the new string.

**Tests:**

- `packages/app/src/features/github-agents/copy-guard.test.ts`, "no GitHub agent surface promises every pull request,
  availability or capacity" and "a current workflow with automatic reviews says so without promising every pull
  request".
- `packages/app/e2e/regression/vectorscope-changes-and-automatic-reviews.spec.ts`, the two renamed or changed cases
  ("Vectorscope says the workflow reviews pull requests automatically instead of offering to set it up" and "Vectorscope
  says when the workflow only reviews on a /vector review comment"). Browser lane only (test.yml).
- Red-before: revert `packages/app/src/features/github-agents/setup-card.tsx` (both guard cases fail, the first naming
  `setup-card.tsx:318`; the e2e's first case fails on the missing text).
- Mutation: restore the old string in `setup-card.tsx`; the guard and the e2e must fail. Record the sha256 after the
  restore.

**For the lead (not edited, the redesign's files):** `docs/vector/design/signature/canvas/Connections.dc.html` (the
"Automatic reviews" service summary) and `docs/vector/design/signature/specs/3-screens.md` (the same row) still say
"Reviews every pull request in GitHub Actions". The redesign build should use "Reviews pull requests automatically"
there, and the copy guard will catch the phrase if a redesign component under the three guarded places carries it.

## 2026-11-23: the lane pointers the drafted items announced

The sections above for BT08A-OBS (c), item 26, BT07A-14 and BT13-2 say their ruling or pointer is "recorded here and in
the lane's deviations log", but the drafted commits wrote only BT08B-1's pointer there. The deviations log's section
"2026-11-22 v2 leftovers on branch vector-agent-fixes" now holds them too: item 2 (BT08a item 1: `messageOf`, the plain
evidence ruling with V21 unchanged, the shared fixture, and `mintEnv` still waiting with V24-carries), item 3 (BT07b
item 2 closed; items 3 and 10, option 2; the Brain-key artifact's stored-data inventory line, internal docs only),
item 4 (BT07a items 14 and 5) and item 5 (BT13 items 2 and 5, with the redesign files for the lead). Docs only, no
test.

**Lead ruling recorded with item 26 (BT07b item 3, the over-share choice):** keep the approved bundle in a Brain-key
save even when it was over the share and not attached to the task, as built. Dropping it would also need a new check
that a Brain-key restore requires `conversation.brain` (BT07b item 3), and with the drafts returning the artifact has a
production reader either way. The inventory line names that case.

## 2026-11-23: BT05-12, the sandbox probe asserts that no tool child holds the session proof descriptor (CI only)

**The gap** (deviations BT05 item 12). The hosted launcher opens FD3 onto the runner's private proof file with a plain
`exec 3>` (no close-on-exec), and `attestSessionArtifact` vouches for the session file only if no tool process could
write FD3 first. Local probes found that Node 22 marks the inherited fd 3 close-on-exec at startup and that Bun closes
it in its children, but the hosted path itself was never checked: the sandbox probe matrix did not assert it.

**The fix** (test fixtures only; no product file changes, no spawn hot-spot file):

- `packages/engine/test/fixture/sandbox-tool-probe.ts`: new exported `probeProofDescriptor`. It reads the parent's fd 3
  with `fstatSync(3)` and requires the runner's private regular file (a regular file not owned by this agent UID, as
  `attestSessionArtifact` checks it), then starts one reporter child, `node -e` with a fixed program and the proof's
  `dev:ino` as its argument, three ways: (1) through the actual ShellTool, in a session of its own; (2) through
  `node:child_process` `spawn` with stdio `["ignore", "pipe", "ignore"]`; (3) the positive control, the same spawn with
  `stdio[3] = 3`, as the npm wrapper hands fd 3 to the native engine. Each reporter lists every descriptor it holds
  whose file has the proof's device and inode (from `/proc/self/fd`, or the first 1,024 numbers where `/proc` is
  hidden) and what its fd 3 is. The control must hold the proof at fd 3, or the probe throws "The session proof
  descriptor's positive control did not hold it, so the check is broken". The ShellTool and spawn children must hold
  it on no descriptor, or the probe throws "A tool process holds the session proof descriptor (<case>)" with the
  child's report.
- `probeToolProcesses` runs it as phase `session-proof-descriptor`, right after the shared Effect spawn case and inside
  the same strict egress guard and ShellTool layer, only when `VECTOR_GITHUB_SESSION_PROOF` is `fd3` (the launcher sets
  it in every Codium cell: hosted, Codium, no sudo). The pid case's ShellTool call is now the local `actualShellTool`
  helper, which both cases use; its command, session title, ids, timeout and permission answer are unchanged.
- `packages/engine/test/fixture/sandbox-probe.ts`: the probe lifts the result out of the tool report and writes it to
  `summary.json` as `fd3: {shell, pty, spawn, control}`, before the Codium cell attests the proof (the probe also logs
  it as "Session proof descriptor check: ..." in the step's log). The `--assert` step now requires `fd3` with `shell`
  and `spawn` "clear" and `control` "held" in every Codium cell, and no `fd3` in an own-key cell, so the check cannot
  be skipped silently (for example by a renamed variable).

**The PTY case is not built (stopped by rule, for the lead).** The probe bundle carries no PTY library. Core's `Pty`
loads `#pty` lazily: under Node it resolves `@lydell/node-pty` with `createRequire` at run time, beside
`/opt/vector-sandbox-probe.mjs`, where nothing is installed (`build-node.ts` and the native-shell CI build both keep it
external, and the native-shell build notes "Optional PTY is never used"); under Bun it bundles `bun-pty`, which needs
its native library on disk. Shipping either is a change to `packages/engine/script/stage-sandbox-probe.ts` (an external
plus an installed package, or a bundled native asset), which is outside this branch's files. `summary.json` says
`pty: "not probed: the probe bundle has no PTY library"`. Lead item: add the PTY case with that staging change; the
local probes in deviations BT05 item 12 found that no `bun-pty` 0.4.10 child holds fd 3.

**Tests:** CI only, the `sandbox-probe` job of `.github/workflows/vector-at-mention.yml` (Linux, hosted; the
`packages/engine/test/fixture/sandbox-*.ts` path filter starts the lane). Never run locally. The six Codium cells
(success with Node and with Bun, bundle-refusal, cancelled, seal-refusal, session-replaced) run the check; the own-key
cell does not. Expected in every Codium cell: "Run the unprivileged probe" passes, its log has the line "Session proof
descriptor check: {"shell":"clear","pty":"not probed: ...","spawn":"clear","control":"held"}", and `summary.json`
(the assert step's `observed.json`) carries the same object as `fd3`.

- Red-before: there is no product fix to revert; the probe is the deliverable. Revert
  `packages/engine/test/fixture/sandbox-tool-probe.ts` alone (keep `sandbox-probe.ts`): the tool report then carries
  no `fd3`, so every Codium cell's assert step fails on "Missing session proof descriptor evidence" while the own-key
  cell passes (the typecheck lane also fails, on the destructuring in `sandbox-probe.ts`). The probe's own red is the
  mutation below.
- Mutation (from the spec): in `probeProofDescriptor`, start the ShellTool case's reporter as the control is started
  (`proofReport(await proofChild(input.node, target, ["ignore", "pipe", "ignore", 3]), "actual ShellTool child")` in
  place of the `input.shell(...)` call). Every Codium cell must then fail at "Run the unprivileged probe" with "A tool
  process holds the session proof descriptor (actual ShellTool)". Run it on a throwaway branch push, never locally;
  record the run and the sha256 of `sandbox-tool-probe.ts` after the restore.
- Risks for the run: if the ShellTool or spawn case reports the proof in CI, that is a real leak on the hosted path,
  not a probe fault, and its fix is a product change (the launcher in `github.sandbox.ts`, which belongs to
  native-isolation-qual, or the engine) for the lead; do not loosen the probe. If the control fails in the Bun cell
  only, Bun's `node:child_process` did not pass `stdio[3] = 3` through, and the check needs another control there.
