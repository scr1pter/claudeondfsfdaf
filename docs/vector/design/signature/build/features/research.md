# Research (U33)

Board `canvas/Research.dc.html` (`view=plan`, `running`, `report`); spec `specs/5-app-map.md` section 3.9; plan row U33. Panes and file order: [shared.md](shared.md). Behind `shell.signature`. Deep research works today; this gives it the new look, with no engine change. A path that is not on `redesign` yet is NEW.

- **Claim** U33, or one step (section 6). It waits for nothing.
- **By Dec 28:** U33.1 to U33.4 and U33.6. Drop U33.5 first.
- **Board lines** in `canvas/Research.dc.html`: chat rows 427 to 450, report card 455, plan card 508, pane 613 to 807, the report's toolbar 810 to 833 (built by U45.3), words 1211 to 1326.
- **Check:** `bun e2e/tools/signature-run.ts Research --state view=running --region 865,87,655,813 --url ... --out ...` (264 px sidebar).

## 1. What the person sees and does

The person asks a question in Deep research. Vector writes a **plan** above the message box: the question, its parts, sites to prefer and a time window. They edit it, reply with a change, or press **Start research**. While it runs, the chat shows a row for each researcher, and the **Sources** pane shows what a researcher's browser sees and every source read so far. At the end a **report** card appears in the chat. Open shows the full report with numbered citations; a number opens the source behind it.

## 2. What exists today

Paths are under `packages/app/src` unless they start with `packages/`.

| What | Where | Use |
|---|---|---|
| Plan card | `features/research/plan-card.tsx`: `ResearchPlanCard({ request, data, onSubmit })` | Replies with `client.question.reply({ requestID, answers: [[text]] })` |
| Sources pane | `features/research/sources-tab.tsx`: `ResearchSourcesTab({ sessionID, request?, onOpenInBrowser })` | Runs, sources, notes and browsers |
| Report card | `features/research/report-card.tsx`: `registerResearchReportCard`, `openSources` | Registers the app's renderer for `research_report` |
| Source text | `features/research/source-viewer.tsx`: `ResearchSourceViewer` | Kept, restyled only |
| Export | `features/research/report-download.ts`: `downloadResearch`, `ReportFormat` (`markdown`, `json`, `docx`, `pdf`) | Export menu |
| Rules and words | `features/research/research-model.ts`: `planCard`, `planPart`, `draftOf`, `site`, `planEdits`, `planProblem`, `planReply`, `searchLine`, `searchHelp`, `sessionRuns`, `reading`, `statusLabel`, `runChips`, `reportMarkdown`, `citedNote`, `chipTitle`, `confidenceOf`, `ownerOnly`, `scopeLabel`, `DEPTHS`, `GUEST`, `HELD`, `NO_SEARCH`, `VIEW_ONLY`, `OPEN_SOURCES`, type `OpenSources` | Reused, never copied |
| Shapes | `packages/schema/src/research.ts`: `Run`, `Source`, `Note`, `RunStatus` (`planned`, `running`, `done`, `stopped`, `failed`), event `research.updated` | Data |
| Routes | `packages/engine/src/server/routes/instance/httpapi/groups/memory.ts`; client `memory.research.list`, `get`, `keep`, `forget`, `export`, `source` | Repository owner only |
| Browsers | `window.api.researchWatch`: `list`, `snapshot(id)`, `stop(id)`, `onChange` (`packages/desktop/src/preload/types.ts`) | Desktop only. Pictures, not native views |
| Tool rows | `ToolRegistry` in `packages/session-ui/src/components/message-part.tsx` (`research_plan`, `research_search`, `research_read`, `research_note`, `research_report`, `research_browser`, `task`) | Re-registered from the app, as the report card does |
| Registration | `pages/session/session-registrations.ts` | One added line |
| Pane file | `signature/panels/sources.panel.tsx` | Exists; draws `ResearchSourcesTab` through a slot |
| Where the plan shows | `pages/session/composer/session-composer-region.tsx` | Draws `ResearchPlanCard` for a `research_plan` question |
| Recorded fakes | `packages/app/e2e/regression/deep-research.spec.ts` | Copy its shapes into the scenario |

Researchers are subagents with sessions of their own: `task` calls whose `subagent_type` is `researcher`. Vector itself starts the judge (`research-judge`) when the report is checked. No Artifacts pane exists yet (U45).

## 3. States

| State | Tweak | Appears when | Data |
|---|---|---|---|
| Plan waiting | `view=plan` | A question belongs to a `research_plan` call | `planCard(part.state.metadata)` |
| Reply open | plan, after "Reply to the plan" | Local | none |
| Running | `view=running` | Run is `running` | `memory.research.get`, tool parts, `researchWatch.list` |
| One researcher stopped | running, after Stop researcher | Its session was aborted from here | Local, plus the task part's end |
| Run stopped | running, after the composer's Stop | Run is `stopped` | `run.status` |
| Report | `view=report` | `research_report` completed and not refused | `get().report`, `run.kept` |
| Forgotten | report, after Forget | Forget succeeded, or `get` answers not found | Event status `forgotten` |

Board words, kept exactly:
- **Plan:** "Research plan", "Preview", "Deep: up to 4 researchers and a judge"; fields "Question", "Sub-questions", "Sites to prefer" ("Add a site, such as arxiv.org"), "Time window" ("Any time, or such as since 2023"); "Reply to the plan" / "Hide reply", "Tell Vector what to change in this plan", "Send reply", "Start research". After a cancel: "Research plan closed. Nothing was searched."
- **Running:** "Research run · 3 researchers", "Stop researcher", "Research browsers", "View only" (its tooltip is `VIEW_ONLY`), "Waiting for the page…", "Sources 12", "9 searches so far", "read · 3 notes", "reading", "stopped". Stopped: "Researcher 1 stopped" / "Its browser is closed. The other researchers keep going."; "Research stopped" / "You stopped the run. The sources read so far stay below."
- **Report:** "Research report", "Kept in brain", "12 sources", Open, Export, Forget; "Forget the report, its sources and notes?" with Keep it / Forget; "You forgot this research. Its report, sources and notes are gone."

- **Pane header after the run:** "Research run · stopped"; "Research run · the lead goes on alone" when every researcher was stopped; "Research run · done", then "Deep · Web and brain · done · 3 researchers and a judge" from the run's depth, reach, lanes and judge. "11 searches" once finished.
- **Around it (U33.5):** sidebar and Live line "Research plan waiting" through `provideLiveMarks`; work line "Codium · Researching".

| Not drawn | Behaviour |
|---|---|
| Focused plan | Header text is `DEPTHS`' Focused description. The button is still "Start research" |
| Plan has a problem | One quiet line in the footer from `planProblem`; Start disabled |
| Nothing can be searched, Vector Local on, or offline | `NO_SEARCH` and `searchHelp(card).text` as a quiet line. Start still works; it reads the brain and files |
| Cost estimate on a personal key | `data.estimate` as a quiet line, left of the footer buttons. For Codium show no line: percentages only, and none is supplied |
| Sites to avoid, scope or format in the proposal | One quiet line, such as "Avoids example.com · Web only". Reply changes them |
| Sources loading | "Reading sources…" |
| Read failed | "Vector could not read this research." and Try again |
| No sources yet | "No sources yet." |
| Skipped source | `statusLabel(source)` in place of "read" |
| Browser without a picture; web build; remote engine without a desktop | No "Research browsers" part; the sources list starts at the top |
| Run `failed` | Row "Research stopped"; sources stay |
| Report refused by the check | The plain row session-ui draws today; Vector writes it again |
| Older version of a report | The plain row; only the newest draws the card |
| Not kept | `HELD` under the summary as a quiet line; **Keep in brain** is a row in Export |
| Guest in a shared session | `GUEST` in the pane; the plain row in the chat |
| Signed out, any operating system | No difference |
| Engine without research | Not offered (`hasResearch`) |
| Several runs in one chat | The newest. A citation opens its own run |
| Window under 768 px | No side panel. Open expands the report inside the card |

## 4. Architecture

Everything is renderer code. Each exported component picks its look inside its own file, so shared files keep their imports:

```ts
// features/research/plan-card.tsx (also sources-tab.tsx)
export function ResearchPlanCard(props: PlanCardProps) {
  return useSignature()() ? <SignaturePlanCard {...props} /> : <LegacyPlanCard {...props} />
}
```

New files:

```ts
// features/research/use-research-run.ts: moved out of sources-tab.tsx, used by both looks
export function useResearchRun(input: {
  sessionID: () => string; runID: () => string | undefined
}): {
  runID: () => string | undefined
  detail: () => ResearchDetail | undefined
  guest: () => boolean
  failed: () => boolean
  pending: () => string[] // addresses being read now
  reload: () => void
}

// features/research/use-research-browsers.ts: also moved
export function useResearchBrowsers(runs: () => readonly string[], lead: () => string): {
  chips: () => BrowserChip[]
  selected: () => BrowserChip | undefined
  select(id: string): void
  picture: () => string | undefined
  stop(chip: BrowserChip): Promise<void>
}

// features/research/research-view.ts (pure)
export type Lane = {
  session?: string
  name: string // "Researcher 1"
  state: "queued" | "reading" | "searching" | "done" | "stopped" | "failed"
  host?: string
  subquestion: string
  sources: number
}
export function researcherLanes(tasks: readonly TaskPart[], partsOf: (session: string) => readonly Part[]): Lane[]
export type SourceRow = { id: string; number?: number; title: string; domain: string; meta: string; notes: readonly Note[] }
export function sourceRows(input: {
  sources: readonly Source[]; notes: readonly Note[]; pending: readonly string[]; stopped: boolean
}): SourceRow[]
export function reportSummary(input: {
  run: Run; lanes: number; sources: readonly Source[]; notes: readonly Note[]; finishedAt?: number
}): string // "3 researchers read 12 sources · a judge checked the notes"
export function reportHead(markdown: string): { title: string; summary: string }

// features/research/report-article.tsx: the report itself, wherever it is shown
export function ResearchReportArticle(props: {
  sessionID: string; runID: string; onCite(input: { source: string; note: string }): void
}): JSX.Element
```

`ResearchDetail` is the client's response type for `memory.research.get`.

**Plan.** Start sends `planReply({ action: "start", … , always: [] })`. Send reply sends the typed text itself as the answer: the engine reads any other text as a change request, and Vector plans again. Emptying a sub-question removes it (`planEdits` drops blanks). The board drops these controls of today's card: Scope, Format, Avoid, the "Always" boxes, Add and delete sub-question, Start deep, and Cancel. Do not add them back. The composer's Stop closes the plan.

**The message box under the plan.** The board keeps it visible, but today any question replaces it: `boxed()` in `session-composer-region.tsx` is false during a question. Change that one line so a research plan counts as boxed. A box on screen invites typing, and today such a message would try to steer a turn that is waiting for the plan's answer. So while a plan waits, a plain message from the box is sent as the plan's reply (`question.reply` with the text), the same as Send reply. A message with attachments, and one from a guest or anyone who cannot answer, queues instead: `asking()` in `prompt-input.tsx` counts a waiting research plan too.

**Chat rows.** `features/research/research-rows.tsx` wraps existing renderers through `ToolRegistry.render(name)` and `ToolRegistry.register`, the way the report card does. With the flag off, or for a `task` that is not a researcher, it returns the original.
- `research_plan`: "Research plan · Started · Deep · 3 sub-questions" and its time.
- `task` with `researcher`: one lane, "Researcher 1 · Reading github.com · Which limits confuse people most?" and "5 sources". Number the lanes in launch order. While one runs, load its messages with `sync().session.sync(child)` to know its site and count.
- Judge: "Judge · Checks the notes when the researchers finish" under a running Deep plan, until its session exists.
- When the run ends with a report, the lanes and the judge row become one row: "Research · 3 researchers read 12 sources · a judge checked the notes" and its time, from real counts, without the judge part when none ran. Expanding it shows the lanes.
- A stopped lane reads "Stopped by you"; every lane and the judge read "Stopped with the run" when the whole run was stopped.
- `research_search`, `research_read` and `research_note` of a lead working alone keep their normal rows.

**Sources pane.** Toolbar, then a 360 px browser area, then the list. One browser is selected at a time; the first is selected by itself. Pictures are read twice a second, only while the pane shows and the window is visible. A row expands to its notes; a citation opens and scrolls to its row. "Open in browser" and the saved page text stay available from the expanded row through `ResearchSourceViewer`.

**Stop researcher** keeps today's meaning: close that browser, then `session.abort` that researcher's own session. When the chip is the lead's, the label is "Stop browsing" and only the browser closes.

**Report.** The article renders `reportMarkdown(detail.report)` through the existing Markdown component and today's decoration step, so sections the board does not draw ("Where sources disagree", "Open questions", "Method") still appear. The decoration changes citations to source numbers and moves "High", "Medium" or "Low" beside its heading.

**Where Open goes.** `openReport({ sessionID, runID })` in `report-card.tsx`:
1. Call `openArtifact(ctx, "report:<runID>", "card")` (`artifacts.md`, U45.2). It returns false when that pane is missing. U45.3 imports `ResearchReportArticle` and draws the board's report toolbar.
2. Until then, dispatch `OPEN_SOURCES` with a new optional field, `view: "report"`. The Sources pane shows the article under a toolbar with the title and "Back to sources". The button's tooltip is then "Open the report", not "Open in Artifacts".
3. Under 768 px, expand the report in the card.

"Copy share link" follows `artifacts.md`. In the temporary Sources version the button is left out.

**Saved data and restart.** The engine keeps runs, sources and reports. The app keeps nothing new. After a restart an interrupted run shows its saved status.

**Events.** `research.updated` reloads the open run, at most twice a second. `forgotten` clears it.

## 5. Safety

- **Nothing is searched before Start research.** The card only answers a question the engine is already waiting on.
- **Everything read is untrusted:** page titles, addresses, quotes, notes and the report. Draw them as text, or through the existing Markdown component, whose input the engine has already made inert. Load no remote images or site icons; the globe glyph is the only icon.
- Only `http` and `https` addresses open, through the `onOpenInBrowser` the pane is given.
- Browser pictures are view only. No click or key is passed on.
- **Forget** always asks once, in place. **Export** writes a file through the normal download.
- What leaves the computer is unchanged: the engine's searches and page reads, under Vector Local's rules.

## 6. Work split

| Unit | Work and files | Depends on | Fake until then | Model, size |
|---|---|---|---|---|
| U33.1 | Move the two hooks out of `sources-tab.tsx` with no visible change; `research-view.ts` with tests | nothing | nothing | Strong, M (about 350 lines, half moved) |
| U33.2 | `signature-plan-card.tsx`, the switch, the `boxed()` line, the plain message as reply, `signature/i18n/research.ts`, the scenario and `signature-states/Research.ts`, `features/research/signature.css` | nothing | nothing | Fast, M (about 350 lines) |
| U33.3 | `signature-sources.tsx`: toolbar, browsers, list, report view | U33.1; U33.4 for the article; U07C for the orbit | An empty article | Strong, M (about 380 lines) |
| U33.4 | `report-article.tsx`, `signature-report-card.tsx`, `openReport` | U33.1 | nothing | Strong, M (about 380 lines) |
| U33.5 | `research-rows.tsx`, its line in `session-registrations.ts` | U33.1 | nothing | Fast, S (about 220 lines) |
| U33.6 | Browser spec, every state; `view=report` needs U45.3 | all above | nothing | Fast, M (about 350 lines) |

U33.1 and U33.2 start now against the merged frame.

## 7. Shared files and order

| File | Edit | Order |
|---|---|---|
| `pages/session/composer/session-composer-region.tsx` | The `boxed()` line only | Any time ([shared.md](shared.md) 6) |
| `components/prompt-input.tsx` | One branch in `asking()` and the reply | After U43A's edits if both are open |
| `pages/session/session-registrations.ts` | One line | Any time |
| `signature/i18n/index.ts`, `signature/styles.css` | One appended line each | Any time |
| `signature/registry/panels.ts`, `signature/session/panel-host.tsx` | None: the orbit on the Sources chip is `badge`'s `orbit` | U07C only |
| `pages/session/session-side-panel.tsx` | None. The slot already passes the request through | U34B only |

`message-part.tsx` is not edited. U45 imports from `features/research`; U33 reaches U45 only through `openArtifact`.

## 8. Tests

- **Unit:** `research-view.test.ts` (lanes with one, three and a stopped researcher; numbering; skipped and pending sources; summary with and without a judge; a report without a title). Keep `research-model.test.ts` green.
- **Browser spec** `packages/app/e2e/signature/research.spec.ts`, with the recorded shapes: unchanged Start sends `Start`; an edit sends only changed fields; a reply sends plain text; a message typed in the box is the reply, one with a picture queues; Stop closes the plan; stopping one researcher aborts only its session; a citation opens its source; Open with no Artifacts pane shows the report in Sources; Forget asks first; a guest sees `GUEST`; a title containing HTML shows as text. Run the existing `deep-research.spec.ts` with the flag off.
- **Gate:** `e2e/tools/signature-states/Research.ts`, scenario `research` (project vectordev.ai, session "Draft the Codium FAQ"). Mask the browser picture, and in `report` the Artifacts toolbar until U45 lands. Freeze the clock for "6m" and "11:14".
- **Owner only:** one real Deep run on the desktop: live pictures, stopping one researcher, and a PDF export.

## 9. Decisions

| Choice | Default and why |
|---|---|
| Controls the board drops | Dropped. Facts that matter before a yes (cost, no search, avoided sites) stay as quiet lines |
| "Wrap up" in the pane | Dropped. Typing "write the report now" in the chat does the same |
| Keep in brain, Save to repository, Keep this format | All three become rows in Export: the board's card has only Open, Export and Forget |
| Citation labels | Source numbers, as drawn, with the page and quote in the tooltip |
| Stop researcher with several browsers | Acts on the selected one, as its tooltip names |

Nothing here needs the owner.

## 10. If time runs short

Ship U33.1, U33.2, U33.4 and the report view inside Sources. Then the running pane. The chat lanes (U33.5) can wait: today's subagent rows are true, only plainer. If the Artifacts pane is late, keep Open pointing at Sources and never label it "Artifacts". Never show a count or a judge the data does not give.
