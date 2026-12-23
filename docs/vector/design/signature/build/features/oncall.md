# On-call (U47)

Board: `canvas/Oncall.dc.html`. Text: `specs/4-places.md` 2, 5.1 and 6.5. Paths starting `signature/`, `components/`, `features/`, `context/` or `pages/` are under `packages/app/src/`; `main/` is `packages/desktop/src/main/`.

## 1. What the person sees and does

On-call, the fourth sidebar verb, lists work other tools sent to Vector: Slack, Linear and Jira requests that run on this computer, GitHub mentions that run in GitHub Actions, and failed production checks. Pick one to see its words, plan, progress and result, then open or review the pull request, continue in a new session, start a fix run, stop, or dismiss. **Rules** sets hours, limits and projects; **Sources** shows what is connected. The **On call** switch decides whether this computer takes jobs.

## 2. What exists today

All of it sits behind switches that are off.

| Piece | Where, exact names |
|---|---|
| Settings and the on/off value | `packages/core/src/v1/config/everywhere.ts` `ConfigEverywhereV1.Info`, `.Defaults`. `enabled` **is** the duty switch; unknown keys are refused |
| Settings read and write | `platform.everywherePreferences` (`context/platform.tsx`: `read`, `update`, `onChange`); IPC `everywhere-preferences-read`, `-update`, event `-changed`. Turning on already asks in a main-process dialog |
| Settings view, job sessions | `components/settings-v2/everywhere-model.ts` `everywhereView`, `everywhereOffered`, `everywhereJobs`, `jobsLine`, `checksLine`, `continueEverywhereJob` |
| Running a job | `main/everywhere-runner.ts` `createEverywhereRunner` (`offer`, `stop`, `recover`); `main/everywhere-wiring.ts` `createEverywhereJobs`; `main/everywhere-ledger.ts` `createLedger` |
| Push and draft PR code, not wired | `main/everywhere-git.ts` `createEverywhereGit`; `main/everywhere-pr.ts` `openEverywherePr`, `repositoryPrivate` |
| Job marks | `packages/core/src/everywhere/frame.ts` `UNATTENDED_KEY`, `frameTask` |
| Wire rules | `packages/schema/src/everywhere.ts` `JOB_STATES`, `OUTCOMES`, `DECLINE_CODES`, `threadUrlAllowed`; `everywhere-policy.ts` `renderRefusal` |
| Hosted history | `api/_lib/everywhere/account-api.ts` `createAccountApi` (`history`), route `api/everywhere/history.ts` |
| GitHub runs | `features/github-agents/agents-model.ts` `agentsApi().runs()`, `agentListing`, type `AgentRun` |
| Production checks | `platform.ops.request`; `features/cloud/ops/ops-model.ts` `opsParts`, `decodeIncidents`, `decodeMonitors`, `canFix`, `opsErrorText` |
| Frame | `signature/registry/places.ts` `definePlace`; `signature/data/sidebar-facts.ts` `provideSidebarFacts`; `signature/data/live-items.ts` `useLiveItems`; `signature/sidebar/top/verbs.tsx`; `VxsRouteHeader`, `VxsSegmented`, `VxsSwitch` in `packages/ui/src/signature/recipes/` |

**Missing for this board**

- No hours or time zone, no per-job stop, no IPC that lists jobs, no local record of finished jobs.
- The desktop cannot read hosted history: `requireAccountUser` accepts a web sign-in, not the desktop token.
- History has no request words, channel or progress, and thread links for GitHub only. A teammate's refused request is never recorded for you, so the board's Declined Jira row has no data and is not shown.
- `AgentRun` has no title, issue or PR link.
- Laptop publishing is closed in `everywhere-wiring.ts` (`privateRepository` answers false, `openPr` nothing), so every changed job ends `held`.
- On macOS and Windows a job edits files but runs no commands, so "Testing" never appears there.

**Cannot work until the owner acts:** register the four platform apps; set the data key and offer signing keys and ship the public key in `OFFER_KEYS` (empty now, so every offer is refused); deploy the relay; turn on `VECTOR_EVERYWHERE_ENABLED` and the plan perk. Steps: `docs/vector/build/vector-everywhere-handoff.md`. vectordev.ai/everywhere is not live, so nothing links to it yet.

## 3. States

"This Mac" reads "This computer" on Windows and Linux.

| State | Tweak | Data | Unit |
|---|---|---|---|
| Working | default | journal row `running` | U47C, D, I |
| PR opened | `request=pr` | outcome `changes` with `prUrl` | U47D, I, L |
| Needs you | `request=needs` | open monitor incident, `canFix` true | U47D, G |
| Declined | `request=declined` | refused record; board example is fixture only | U47D, K |
| Off call | `duty=off` | `enabled` false, or outside hours | U47B, J |
| Rules, Sources | `view=rules`, `view=sources` | preferences, duty file, listings | U47E, F |
| Setup | `view=setup` | no source ready, no rows | U47B |
| No requests | `view=empty` | a source ready, no rows | U47C |
| Held branch, permission refused | not drawn; spec 2.3 | outcome `held`, `needs-approval` | U47D, I |

States no board draws. Unless noted, the line replaces the duty strip's left text; no new control.

| State | Behaviour and exact copy |
|---|---|
| Loading | Blank for 300 ms, then "Loading requests…" in the list |
| One feed failed | Other rows stay. "Some requests couldn't load. Vector tries again in a minute." |
| Offline | "You're offline. Showing what this Mac knows." |
| Signed out | Setup view; the primary button reads "Sign in" (`bridge.open.account()`) |
| Feature off | Setup view as in section 10 |
| Browser build | Setup view, no buttons: "On-call works in the Vector desktop app." |
| Vector Local on | "Vector Local is on, so this Mac takes no jobs." Switch keeps its value |
| Vector Remote off | "Jobs need Vector Remote, which is off on this Mac." |
| Company lock | Controls disabled. "Your company manages this setting, so this Mac takes no jobs." |
| macOS, Windows | Rules, under Where jobs run: `checksLine` text |
| Remote engine or guest | Same rows: they come from this computer, never the host. Words, plan and Continue need the built-in engine: "Switch to This Mac to see this request." |
| Job session deleted | Title "Slack request" or "Jira OPS-42"; "The request's words weren't kept." |
| Under 720 px | Subtitle and "Vector's servers never hold your code" hide (board rule); the list fills the stage, a pick shows the detail, Esc goes back |

## 4. Architecture

Four feeds become one list in the renderer. **No engine endpoint is added** (plan.md suggested one): the SDK already gives sessions, messages and to-dos, and the engine knows nothing of hosted or GitHub runs.

```ts
// signature/oncall/types.ts (renderer)
export type OncallSource = "github" | "slack" | "linear" | "jira" | "production"
export type OncallStatus = "picked" | "working" | "waiting" | "needs" | "pr" | "done" | "declined" | "failed"
export type OncallStep = { text: string; at: number; state: "done" | "running" | "stopped" }
export type OncallNeed =
  | { kind: "incident"; id: string }
  | { kind: "held"; why: "public" | "push-off" | "unconfirmed" }
  | { kind: "permission"; names: string[]; question?: string }
export type OncallRow = {
  key: string; source: OncallSource; title: string; status: OncallStatus
  place?: string; who?: "you" | "other"; at: number; endedAt?: number
  where?: "computer" | "actions"; repository?: string; branch?: string; base?: string
  request?: string; threadCount?: number; plan?: { title: string; state: "todo" | "running" | "done" }[]
  steps: OncallStep[]; need?: OncallNeed; reason?: string
  pr?: { url: string; number: number; title: string; draft: boolean; added?: number; removed?: number; files?: number }
  openUrl?: string; sessionID?: string; directory?: string; jid?: string
}
// signature/oncall/model.ts (pure)
export function oncallRows(input: { jobs: OncallJob[]; history: OncallHistory[]; runs: AgentRun[]; incidents: OpsIncident[]; words: Record<string, OncallWords>; dismissed: string[] }): OncallRow[]
export function oncallFacts(rows: OncallRow[], duty: DutyState): NonNullable<SidebarFacts["oncall"]>
export function oncallText(value: string, max: number): string
export function oncallView(input: OncallAvailability): "setup" | "inbox"
// signature/oncall/use-oncall.ts: polls, listens, joins; mounted once
export function useOncall(): { rows(): OncallRow[]; loading(): boolean; problem(): string | undefined; stop(jid: string): Promise<void>; dismiss(key: string): Promise<void>; startFix(id: string): Promise<string | undefined> }

// packages/core/src/everywhere/duty.ts (shared, pure)
export type DutyHours = { days: "weekdays" | "every" | number[]; from: string; to: string; zone?: string } // "09:00", IANA zone
export type DutyState = { open: boolean; until?: number; next?: number }
export function dutyAt(hours: DutyHours, now: number, localZone: string): DutyState
export function decodeDutyHours(value: unknown): DutyHours | undefined

// packages/core/src/everywhere/oncall.ts (types for main and renderer, with OncallHistory)
export type OncallJob = {
  jid: string; platform: PlatformId; self: boolean; repository: string; issueKey?: string; startedAt: number
  sessionID?: string; directory?: string; branch?: string; base?: string
  milestones: { name: Milestone; at: number; files?: number }[]
  outcome?: Outcome; endedAt?: number; prUrl?: string; needs?: string[]; heldFor?: "public" | "push-off" | "unconfirmed"; stoppedBy?: "you" | "switch"
}
// main/oncall-journal.ts
export function createOncallJournal(input: { read(): Promise<unknown>; write(value: unknown): Promise<void>; now(): number }): {
  list(account: string): Promise<OncallJob[]>; record(account: string, job: OncallJob): Promise<void>
  dismiss(account: string, key: string): Promise<void>; erase(): Promise<void>
}
// context/platform.tsx: oncall?: OncallPlatform
export type OncallPlatform = {
  read(): Promise<{ jobs: OncallJob[]; dismissed: string[]; hours: DutyHours; history: OncallHistory[] | "off" | "failed" }>
  setHours(hours: DutyHours): Promise<boolean>; stop(jid: string): Promise<boolean>
  dismiss(key: string): Promise<void>; onChange(callback: () => void): () => void
}
```

`OncallHistory` is `AccountJob` without `installation` and `summary`. `OncallWords` is `{ request?, threadCount?, plan? }` from the job's session. `OncallAvailability` is `{ desktop, signedIn, offered, github, production }`.

**Lifetime.** Hosted request text is sealed for at most 2 hours and erased when the job ends. This computer keeps a copy only as the first message of the job's session, until that session is deleted. The job's folder lasts 7 unused days. The journal (`userData/everywhere/oncall.json`, mode 0600, atomic, 200 rows, 30 days) holds ids, codes, times, branch, folder and repository names: **never request words, thread text or a summary**. Sign-out or an account change erases it. Dismiss is local. Join journal and history by `jid`; the journal wins while the job is live.

**Duty.** The switch writes `enabled` through `everywherePreferences.update`. Hours live in `userData/everywhere/duty.json`, because an older engine rejects unknown config keys. Main enforces them: outside hours the runner declines new offers with a new code, `off-call`, and a running job finishes. The switch stops jobs, after the inline confirm. An unreadable file means off call. `to` before `from` runs past midnight; equal times are refused.

**Events.** The runner reports each journal change; main sends `oncall-changed`. The other feeds, only when listed, are read every 60 s while the place is open and every 5 minutes otherwise. Drop answers that arrive after an account change. **Restart:** `recover()` already settles a cut-off job as `interrupted`; the journal records the same, shown as "Didn't finish. Vector restarted. Nothing was pushed." With a publication receipt, say "Check the branch on GitHub before asking again."

**Status words** follow the table in spec 2.3. A GitHub run has no PR link, so `changes`, `draft` and `no-changes` read Done, with **Open on GitHub** to its run and a neutral title ("Mention in vectordev.ai"). Show only `purpose: "task"`; reviews belong to Vectorscope.

**Actions**

| Action | What happens |
|---|---|
| Answer a question | A job cannot wait. The runner rejects the ask and ends the job. The detail says "Vector needed a permission it can't ask for on its own:" and what it was; answer in **Continue in a new session** |
| Approve | Start fix run (`{kind:"fix", id}`). A held branch reads "The branch is on this Mac. Vector can't push it from here yet." until U47L adds **Push and open draft PR** |
| Decline | Automatic, with fixed codes; the board draws no button |
| Stop | `stop(jid)` aborts one job; it settles `cancelled` |
| Open PR | `platform.openLink`, only for `https://github.com/<owner>/<repo>/pull/<n>` |
| Review with Vectorscope | `openPlace("vectorscope")`; at that PR once U27's route takes one |
| Open in Slack, Linear, Jira | Hidden until history carries a link that `threadUrlAllowed` accepts |

**Sidebar, Live, notifications.** `useOncall` mounts once in `SignatureFrame`; the place reads the same store. Verb meta, first match: needs diamond and count, working count, next start ("9:00", a new `next` field on `SidebarFacts.oncall`), nothing. Live marks sessions carrying `UNATTENDED_KEY` with kind `oncall`; incidents stay out. Notify once per change to Needs you or PR opened, under the existing agent preference, in fixed words ("A Slack request needs you", "Draft pull request ready"). The server already sends the phone alert for production checks.

## 5. Safety

- **Every incoming word is untrusted text from other people**: titles, requests, threads, names, issue keys, alerts. Draw plain text nodes: no Markdown, links or images. `oncallText` strips control and direction-changing characters and caps length (title 120, request 8,000). It never enters notifications, logs, URLs or a new session's prompt.
- **Who may ask:** Slack, Linear and Jira, only your linked account. GitHub, anyone with write access, in that repository's Actions. The server decides.
- **What a job may do** (`unattendedRules`): read, search and edit in its own folder; commands only in the offline sandbox. No browser, Hands, cloud computer, connected tools, memory or questions.
- **Never without a yes:** turning on (main dialog), a fix run (your click), pushing a public repository's branch (main dialog), trusting a folder. Never at all: merge, deploy, push to a branch it did not create.
- **Leaves this computer:** milestones, outcome codes, the checked summary, the branch and PR. Not the plan or progress text. Hours stay local.
- **Limits:** the existing `COMPUTER_CAPS`. IPC takes valid job ids from a trusted renderer only. Continue's tooltip adds "Read what changed before you run anything there."

## 6. Work split

A to H can start today against the merged frame, in the order below.

| Unit | Files and work | Needs; fake | Model, new lines |
|---|---|---|---|
| **U47A** Model | `signature/oncall/{types,model,sample}.ts`, `packages/core/src/everywhere/{duty,oncall}.ts`, tests. `sample.ts` reads `vector.signature.oncall.v1` in dev builds only | Today | Strong, 380 |
| **U47B** Shell | `signature/places/oncall.place.tsx` (`header: "none"`, draws its own), `signature/oncall/{header,strip,setup}.tsx`, `oncall.css`, `i18n/oncall.ts`, `commands/oncall.command.ts` ("Open On-call"), gate states | A's types | Strong, 380 |
| **U47C** List | `signature/oncall/list.tsx`: segments, filter, days, empty lines | A, B; sample | Fast, 250 |
| **U47D** Detail | `signature/oncall/{detail,result}.tsx`, every need, footer | A, B; sample | Strong, 400 |
| **U47E** Rules | `signature/oncall/rules.tsx`; each control writes one existing settings key | A, B; fake platform | Fast, 380 |
| **U47F** Sources | `signature/oncall/sources.tsx` | A, B; sample | Fast, 160 |
| **U47G** Feeds that exist | `signature/oncall/use-oncall.ts`: GitHub runs, incidents, job sessions, optional `platform.oncall`; one mount line in `frame-root.tsx` | A; fake APIs | Strong, 300 |
| **U47H** Sidebar and alerts | verb meta and tooltip, Live kind, tree glyph, notifications; `createAskNotificationController` skips `UNATTENDED_KEY` sessions, whose asks are already refused | G | Strong, 250 |
| **U47I** Journal and stop | `main/oncall-journal.ts`, runner hooks and `stopJob(jid)`, IPC `oncall-read`, `-stop`, `-dismiss`, event, preload, platform type | A; existing runner fakes | Strong, 400 |
| **U47J** Hours | `main/oncall-duty.ts`, IPC `oncall-set-hours`, runner and `pending` gate, `off-call` in `DECLINE_CODES`, `LASTING_DECLINES` and `renderRefusal` ("Your computer is off call right now. Ask again during its hours.") | I | Strong, 250 |
| **U47K** History | accept an unrevoked desktop token on `history` GET only; main client under the `everywhere` egress source | I; fake server | Strong, 250 |
| **U47L** Publishing | wire `repositoryPrivate` and `openEverywherePr`, held-branch push with a main dialog. After launch | I, owner's switch | Strong, 400 |

Order: A; then B, G and I together; then C to F, H, J, K. **Jan 1 needs A to H.** I to K may merge dark.

## 7. Shared files and order

- `signature/i18n/index.ts`, `signature/styles.css`: one appended line each (B). `signature/frame/frame-root.tsx`: one line (G).
- `signature/data/{sidebar-facts,live-order,live-items}.ts`, `signature/sidebar/top/{verbs,live-strip}.tsx`, `signature/sidebar/tree/{model,row}` and `signature/header/live-popover.tsx`: U08, U09 and U10 are merged; H alone edits them.
- `pages/layout/ask-notification-controller.ts`: H, one guard; it also applies with the redesign off.
- `context/platform.tsx`, `packages/desktop/src/preload/{index,types}.ts`, `main/ipc.ts`, `packages/desktop/src/renderer/index.tsx`: I, additive.
- `everywhere-*.ts` in main and `api/_lib/everywhere/`: another agent may be there. Check open branches before I, J or K. Deploy J's server change before its desktop release.
- U42 owns the Everywhere settings page and links here; U40 owns Production.
- No edit to `app.tsx`, `layout-new.tsx` or `en.ts`.

## 8. Tests

- **Unit:** `signature/oncall/model.test.ts` (every state, merge, missing words, hostile text), `packages/core/test/everywhere/duty.test.ts` (midnight, clock changes, zones), `main/oncall-journal.test.ts` (caps, erase, **no request words on disk**), additions to `everywhere-runner.test.ts` (stop one of two; hours end mid-job; decline), `ask-notification-controller.test.ts`, and a new `packages/web/test/everywhere-desktop-history.test.ts` (desktop token reads history, cannot write).
- **Browser:** `packages/app/e2e/signature/oncall.spec.ts`, CI only: list 380 wide, rows at least 60 tall, detail at most 720 wide, Esc closes, a request containing HTML shows as text, feature off shows no switch.
- **Gate:** `signature-states/Oncall.ts` at 1520 x 900 with `signature-scenarios/oncall.ts`: default; `request=pr`, `needs`, `declined`; `duty=off`; `view=rules`, `sources`, `setup`, `empty`. Clock fixed at 10:48, sidebar masked; compare header, strip, list and detail.
- **Owner only:** a real mention from each platform, sleep, an off-call reply, stopping a live job, a draft PR on a private repository.

## 9. Decisions

| Choice | Default and why |
|---|---|
| **Owner:** does the On-call verb ship while every source is off? | Yes, with the setup view |
| **Owner:** app registrations, keys and switch order | Slack first. Nothing here waits for it |
| **Owner:** when does laptop publishing open (U47L)? | After a security review; until then branches stay here |
| Requests outside hours | Refused, not queued: the text expires in 2 hours |
| Hours before anyone sets them | Weekdays, 9 AM to 6 PM, this Mac's time zone |
| Custom hours | Opens a small popover of seven days; without it the drawn segment means nothing |
| Time zone list | This Mac's, then `Intl.supportedValuesOf("timeZone")` |
| Reply card | Channel only if known: "Posted in #support", otherwise "Sent to Slack" |
| "How it works" | Opens Help (`bridge.open.help()`) until a guide page is live |

## 10. If time runs short

**Ships Jan 1 with the switch off (U47A to U47H).** Setup view with the board's title, tiles and footnote. Its paragraph reads: "Slack, Linear and Jira requests aren't available yet. When they are, you can turn them on here." **Set up On-call** is hidden; **How it works** stays. The verb shows no count, tooltip "On-call · not set up". If GitHub runs or production checks are listed, the inbox shows those rows, Sources marks Slack, Linear and Jira "Off · Not available yet" with no Connect, and the switch, subtitle and Rules stay hidden. Hide **Start fix run** when `canFix` is false.

**Full version** (I to K, the owner's steps, then L) appears when `everywhereOffered` is true.

**Cut in this order:** tree glyph, notifications, filter field. **Hide, never fake:** counts, sample rows, thread links, PR stats, "Testing", push buttons and connected states. Never cut the ask guard, plain-text drawing or the no-words-on-disk test.
