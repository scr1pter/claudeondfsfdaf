# A46 Ops Worker: implementation record

A46 builds on A37 (the internal HMAC and the S8 rules). It adds `packages/ops-worker`, a Cloudflare Worker (`vector-ops`) with one Durable Object per account that runs On Call checks and Release Guard watches. No Cloudflare account, API or deployment was touched. The tests drive the Worker and the object with an in-memory runtime whose SQL runs on a real SQLite engine and whose network is scripted. The CI lane runs the deploy bundle on Cloudflare's local runtime through miniflare. Readings of the contract are in `codium-deviations.md` under "A46 Ops Worker (4 Nov 2026)".

## What changed

| Area          | Change                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Worker        | `src/index.ts`. `POST /internal/v1/<action>` checks A37's signature (service `ops`), then forwards the checked body, its nonce and its signed time to the account's object, `idFromName(HMAC(ACCOUNT_KEY, account))`, or to a `control` object for `flags`. `GET /health`. Anything else is 404. Bodies over 32 KiB get 413.                                                                                                                                                                                                                                                                                                           |
| Interface     | `src/protocol.ts`, pure types for the API. Actions: `plan {account, plan}` (version, domains, `onCall {urls, intervalSec}` or null, `releaseGuard {perDay, watchMin, paths}` or null, `validUntil`); `config {account, domains, monitors}`; `release {account, repositoryId, environment, sha, deployment, at, urls}`; `state {account}`; `suspend {account, suspended, reason, at}`; `erase {account}`; `flags {kill}`. Reports: `POST <API_ORIGIN>/api/ops/worker` with `{v:1, account, events}`; the events are `monitor.down`, `monitor.up`, `release.regressed` and `release.passed`.                                             |
| Object        | `src/ops-account.ts`. One alarm at the earliest due check, watch round, watch end, report retry or plan expiry. It is always at least 25 s ahead, work due within those 25 s shares the wake, and wakes are capped at 125 per clock hour. Each wake: kill flag, then the due checks and watch rounds (each URL probed once even when a check and a watch share it), then the results, then the reports. The results are applied with no await between reading and writing state, so a config or release that arrived during the probes is kept.                                                                                        |
| Probes        | `src/check.ts`. GET, 8 s timeout, at most 6 in flight per account, `redirect: "manual"`. Up: 2xx, 304, or a same-origin 3xx (not followed). Failure: other 4xx/5xx, a cross-domain 3xx, a timeout, a network failure, a host with no address. Inconclusive: 401, 403, 429, challenge headers or markers in a 5xx HTML page, a host on a private address, a failed lookup. Bodies are cancelled unread except the first 8 KiB of a 5xx HTML page.                                                                                                                                                                                       |
| S8            | `src/ssrf.ts`. Only `https` on 443, no credentials, no IP literal in any spelling, no private names, and only a verified host (exact match). Every host is looked up over DNS-over-HTTPS (A and AAAA, reused for 60 s to 5 min), and one non-public address refuses it. The address rules are safe-fetch.ts's.                                                                                                                                                                                                                                                                                                                         |
| On Call       | Max checks every 5 minutes, Ultra every minute (the plan's `intervalSec`). Monitors added later join the next round. Two failures in a row: down, with one `monitor.down` report. One success after that: up, with one `monitor.up` report. Inconclusive answers neither count nor break the run. The plan's URL and domain caps take the earliest entries.                                                                                                                                                                                                                                                                            |
| Release Guard | `src/release-watch.ts`. A watch starts 60 s after the deployment's success; the first round is never early. Every 30 s for the plan's `watchMin` it compares with the last good release: a path that passed then and fails twice in a row now opens one `release.regressed` report, which names the good sha and the failing paths, and ends the watch. A watch that runs to its end passes, sends `release.passed` and becomes the baseline. A newer deployment ends the running watch. Releases are deduped by (repository, environment, sha) before the plan's releases a day are counted. Older and stale reports are not watched. |
| Plan expiry   | Nothing runs at or after the pushed plan's `validUntil` (the API sends periodEnd + 24 h). A wake at `validUntil` stops running watches with no verdict and removes the alarm.                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Kill flag     | KV `OPS_FLAGS`, key `kill`, value `1`. It is read at every wake and before a watch starts. While it is set nothing is probed, watched or reported, and an account with work re-reads it every 10 minutes. A flag that cannot be read counts as set.                                                                                                                                                                                                                                                                                                                                                                                    |
| Storage       | SQLite: `meta` (the plan, domains, account id, suspension, the erasure time, and one row of running state written per wake), `monitors`, `changes` (state changes only), `hourly` (per monitor-hour), `releases`, `baselines`, `outbox` (at most 200, at most a day) and `seen` (nonces). Changes, totals and finished releases are deleted after 30 days.                                                                                                                                                                                                                                                                             |
| Reports       | Batches of at most 20 events, signed for `ops`, retried 30 s after a failure and doubling to an hour, with the same event ids. A redirect is not a delivery.                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Erase         | Everything the account's object holds is deleted except the used nonces and the erasure time. A write signed at or before the erasure gets 409 `OPS_ERASED`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Config        | `wrangler.jsonc`: `vector-ops`, `OpsAccount` with a `new_sqlite_classes` migration, KV `OPS_FLAGS` (zero placeholder id), `workers_dev`, compatibility date 2025-04-01, variable `API_ORIGIN`, no secrets. `package.json` pins `wrangler` 4.50.0, already in `bun.lock`.                                                                                                                                                                                                                                                                                                                                                               |
| CI            | `.github/workflows/vector-codium.yml`: an `ops-worker` typecheck entry and an `ops-worker` job that runs `bun run dry-run`, then `bun run smoke` (`e2e/ops-smoke.mjs` under Node, miniflare from beside wrangler). The test picker already runs `packages/ops-worker/test/*.test.ts` and the new root test.                                                                                                                                                                                                                                                                                                                            |
| Docs          | `docs/vector/MODEL-PLANS.md` (the ops Worker bullet and its settings). `docs/vector/owner-actions/hosted-ops.md` (new: what the Worker holds, KV, secrets, deploy, kill flag, cost).                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

Edits to `api/_lib/model-plan-*.ts`: none. No file under `api/` changed.

## Interfaces for later packages

- **A47** (webhook router, domains, monitors):
  - Calls `config` with the account's verified domains, in verification order, and its On Call monitors (`{id, url}`, in the order added) whenever either changes. An empty list removes everything.
  - Sets `VECTOR_OPS_WORKER_URL` and calls the Worker with `internalFetch("ops", "<origin>/internal/v1/<action>", …)`. The secret is `VECTOR_OPS_SHARED_SECRET`.
  - On a production `deployment_status` success for a repository whose `.vector/ops.json` opts in, calls `release` with the repository id, environment, sha, deployment id, the status's `created_at` in ms, and `productionUrl` joined with each path.
- **The ops provisioner** (A48 or A50) calls `plan` on every snapshot change, with the snapshot's `version`, the private caps from `caps.ops`, and `validUntil = periodEnd + 24 h`. It maps §4.4:
  - active and renewing: both perks on;
  - paused: `releaseGuard: null`, with checks kept through Stripe's retry window;
  - ended: `validUntil` at the period's end;
  - frozen: `validUntil` now.
  - Only listed perks get non-null caps (H1).
- **A48** builds `POST /api/ops/worker`:
  - checks it with `requireInternalRequest("ops", req)` (the route exports `config = { api: { bodyParser: false } }`);
  - dedupes by event id;
  - turns `release.regressed` into one revert PR (SET NX per repository, environment and sha);
  - turns `monitor.down` into an incident and a phone alert (`sendServerAlert(…, {allowPaused: true})`).
  - A 2xx answer means every event in the request was taken.
- **A50**:
  - the guard holds an account with `suspend {reason: "guard"}`;
  - the owner's `ops` switch sets `flags {kill}`;
  - the ops screens read `state`, which carries monitor ids, never URLs.
- **A57** calls `erase {account}` for P5.
- **A58** deploys `packages/ops-worker` with `target=ops` and runs the same dry run.

## Tests run here (one file at a time)

| Package    | File                                                                                                                                                                                                                                                                                                             | Result  |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| ops-worker | `test/check.test.ts` (probe classification, no redirect followed, timeout, challenge pages, pool cap)                                                                                                                                                                                                            | 13 pass |
| ops-worker | `test/ssrf.test.ts` (S8 list: schemes, ports, credentials, IP spellings, private names, exact verified hosts, address ranges, DNS-over-HTTPS answers)                                                                                                                                                            | 10 pass |
| ops-worker | `test/on-call.test.ts` (intervals per plan over an hour, upgrade, joining rounds, in-flight cap 6, URL and domain caps, two-failure rule, inconclusive answers, recovery, failure kinds, private address never probed, DNS reuse, storage of changes and hourly totals only, state, URL change, pruning)         | 16 pass |
| ops-worker | `test/schedule.test.ts` (no work no alarm, 25 s minimum, shared wakes, wake cap, validUntil, plan versions and bounds, kill flag including unreadable, suspend)                                                                                                                                                  | 12 pass |
| ops-worker | `test/release-watch.test.ts` (60 s wait, 30 s rounds, first round never early, regression report, inconclusive answers, first release, no verdict, supersede, dedupe, older and stale, daily cap after dedupe, verified URLs and path cap, not in plan, malformed)                                               | 14 pass |
| ops-worker | `test/internal.test.ts` (HMAC canonical string and tampering, routes, object naming, refusals, nonce replay, kill flag through the control object, misrouting, config validation, erase and late calls, report signing and retry backoff, redirect not a delivery, missing API_ORIGIN, origin rules, outbox cap) | 17 pass |
| ops-worker | `test/source.test.ts` (no Bun or Node module or global in `src/`, no logging, `protocol.ts` imports nothing, every fetch has `redirect: "manual"`, handlers exported, wrangler config holds no secret)                                                                                                           | 7 pass  |
| root       | `test/ops-worker-contract.test.ts` (A37 HMAC byte for byte both ways and the report path, other services refused, skew and nonce memory, ENTITLEMENTS plans accepted as they are, Ultra's caps as the hard maxima, the fixed probe rules, address rules equal to safe-fetch.ts)                                  | 8 pass  |
| cloud      | `src/workflow-compliance.test.ts` (unchanged; the edited lane)                                                                                                                                                                                                                                                   | 22 pass |

Also run here:

- `wrangler deploy --dry-run --outdir dist` once, with metrics off and no Cloudflare account. It produced a 59.38 KiB bundle (16.70 KiB gzip) with the `OpsAccount`, `OPS_FLAGS` and `API_ORIGIN` bindings and no Bun or Node import. Wrangler noted that a newer version exists; nothing was uploaded. `dist/` is ignored and was deleted.
- `node --check e2e/ops-smoke.mjs` (syntax only; the smoke itself was not run).
- `bun install --ignore-scripts`, once, to link the new workspace. `bun.lock` gained only the workspace entry.

Typecheck: `packages/ops-worker` `tsgo --noEmit` is clean. No other package's source changed. Root tests sit outside every typecheck config.

**CI only:** `e2e/ops-smoke.mjs` under miniflare, after the dry run, takes about three minutes because alarms run in real time. It covers what the fakes cannot: workerd's alarms on SQLite-backed Durable Objects, real `fetch` with `redirect: "manual"` and abort timeouts, KV, and the signed calls both ways. Checks:

- unsigned calls are refused;
- nothing is probed before the 25 s alarm;
- ten monitors probed once each, at most 6 at a time, after DNS lookups (a same-origin redirect is not followed);
- the second failure in a row reports `monitor.down`, with a signature the stand-in API verifies;
- state shows nine up and one down, with no URL;
- a lapsed plan probes nothing;
- a release is accepted once, then deduped;
- the kill flag stops probes for 70 s and clears;
- erase leaves nothing, and a replayed nonce is refused.

The rules forbid running miniflare or `wrangler dev` on this Mac.

## Owner steps this needs

These are in `owner-actions/hosted-ops.md`:

- Workers Paid and budget alerts (shared with the relay).
- Create the `OPS_FLAGS` namespace and put its id in `wrangler.jsonc`.
- Set `INTERNAL_SECRET` (the value of `VECTOR_OPS_SHARED_SECRET`) and a permanent `ACCOUNT_KEY` with `wrangler secret put`.
- Deploy through A58's workflow (`target=ops`).
- Set `VECTOR_OPS_WORKER_URL` once A47 reads it.

## Not done

- Nothing calls the Worker yet. The API-side client, the `ops` provisioner, the router and domain verification (A47), the `/api/ops/worker` intake, incidents, revert PRs and phone alerts (A48), and the guard, cleanup and screens (A50) are their own packages. Until A48 exists, reports get 404 and are dropped after a day.
- The `ops` runtime switch is not wired to `flags` yet (A47 or A50), and `VECTOR_OPS_WORKER_URL` and `VECTOR_OPS_ENABLED` are not in `.env.example`, since nothing reads them yet.
- Certificate expiry, domain expiry and DNS drift are Vercel crons in A50 (Appendix A item 5), not Worker work.
- `on-call` and `release-guard` have no readiness checks in `perkServices`. A47 or A48 adds them when the Worker can be called.
- The miniflare smoke and the CI jobs have not run anywhere yet.
- Nothing was pushed or deployed.
- **Status on 8 Nov 2026.** The bullets above are the 4 Nov record. Since then:
  - **Pushed and CI.** A46 was pushed with the A44–A50 batch (head `d5975d28`). The CI jobs first ran in Vector Codium run 42134490728, where Ops Worker job 127619054092 passed the dry run but failed the miniflare smoke: the Workers runtime refused the `KILL_KEY` export of `src/index.ts`, which `025d75da` removed. The miniflare smoke then passed in run 42136600777 (job 127626223269) and in the green run 42138157347 (job 127631455750). In that green run the ops-worker typecheck job 127631456407 passed, and Codium tests job 127631456285 passed the seven `packages/ops-worker/test` files (`check` 13, `internal` 17, `on-call` 16, `release-watch` 14, `schedule` 12, `source` 7 and `ssrf` 10 pass) and `test/ops-worker-contract.test.ts` (8 pass). Still not deployed: there is no hosted deploy workflow yet (A58), and the Cloudflare steps above are the owner's (`owner-actions/hosted-ops.md`).
  - **The Worker is called in code.** A47 added the API client `api/_lib/ops-worker.ts` (`opsCall`, `opsConfig`, `opsRelease`, `syncOpsKillFlag`), `config` from `api/_lib/ops-settings.ts`, and the router with domain verification (`api/github/webhook.ts`, `api/_lib/github-webhook-handlers/ops.ts`, `api/_lib/ops-domains.ts`). A48 added the `ops` provisioner in `api/_lib/codium-provisioners.ts` (it sends `plan`, and `erase` on account deletion, now through A50's `eraseAccountOps` in `api/_lib/ops-cleanup.ts`), `release` through `releaseIntake` and the revert pull requests (`api/_lib/release-guard.ts`), incidents and phone alerts (`api/_lib/ops-incidents.ts` with `sendServerAlert`), and the intake `api/ops/worker.ts`, which now accepts the Worker's reports in code. A50 added the guard (`api/_lib/ops-guard.ts`, `api/ops/guard.ts`), the cleanup (`api/_lib/ops-cleanup.ts`, `api/ops/cleanup.ts`) and the screens (`packages/app/src/features/cloud/ops/`).
  - **The `ops` switch.** A47 wired it to `flags`: `api/_lib/codium-owner-api.ts` calls `syncOpsKillFlag`, which sends `flags {kill}`. `.env.example` has `VECTOR_OPS_ENABLED` and `VECTOR_OPS_WORKER_URL` (A47) and `VECTOR_OPS_ALLOW_ACCOUNTS` (P7).
  - **Domain health.** Certificate expiry, domain expiry and DNS drift run in the daily `/api/ops/domains` job (A50, `api/_lib/ops-health.ts`; the route and its cron are A47's).
  - **Readiness.** `perkServices` in `api/_lib/codium-perks.ts` has readiness checks for `on-call`, `release-guard` and `ship-desk` (A50, not A47 or A48 as the bullet expected). Since P7, new ops work also needs its perk listed on the server (`api/_lib/ops-listing.ts`).
  - No build item from this list stays open; deployment, the owner steps above and listing the ops perks remain.
- **Status on 15 Nov 2026 (Codium finish R46a).** The P7 review addendum's part 1 (outbound checks and the protocol;
  `codium-p7-repairs.md`, "A46 ops Worker: outbound checks") repaired four findings. R46-1: a DNS-over-HTTPS answer is
  read as it arrives, at most 64 KiB counted in bytes, and must be UTF-8 (`readPrefix` in `src/bytes.ts`, which the 5xx
  sniff in `src/check.ts` now uses too, with unchanged verdicts). R46-2 and R46-3: the S8 row above now also leaves a
  host unknown (inconclusive, never probed) when either kind's lookup fails or an answer is cut short (`TC`); this
  reverses the 4 Nov reading that one kind's public addresses were enough. R46-4: the plan, config and release bodies,
  and the nested plan, `onCall`, `releaseGuard` and monitor objects, refuse fields they do not list (400
  `INTERNAL_BAD_REQUEST`); state, erase, suspend and flags still ignore them (the guard reads state before a hold). The Interface row above holds: its fields are
  exactly the lists, checked against `src/protocol.ts`'s types. New tests: `test/bytes.test.ts` and
  `test/protocol.test.ts`; `ssrf.test.ts` and `check.test.ts` gained cases. The deploy order for a new field (the Worker
  first, in its own merge) is in `owner-actions/hosted-ops.md` step 6. `ssrf.ts`'s header no longer states that
  Cloudflare's production fetch refuses private addresses: unverified, left to the outside security review. R46b
  (part 2: `index.ts`, `internal.ts`, `limits.ts`, `runtime.ts` and the rest of `ops-account.ts`) follows. CI: pending.
- **Status on 15 Nov 2026 (Codium finish R46b).** The P7 review addendum's part 2 (accounts, schedules and the
  internal API; `codium-p7-repairs.md`, "A46 ops Worker: accounts, schedules and internal API") repaired five findings
  and tightened two tests. R46-16: an inbound body with no length is read only to 32 KiB and one byte, then cancelled,
  before the signature check (`src/index.ts`, R46a's `readPrefix`). R46-20: an erasure that comes while a wake waits on
  the kill flag or its probes, or while a release reads the flag, now leaves the object holding only `erased_at` (an
  in-memory erasure counter in `src/ops-account.ts`; the release answers 409 `OPS_ERASED`). R46-21: reports older than
  a day are dropped while the kill flag is set too, so such an account stops waking. R46-22: `flags` calls apply in the
  order the API signed them, both ways; a delayed one answers `{kill, applied: false}` (a KV write that fails leaves
  the order claimed, and overlapping writes are not ordered at KV; `owner-actions/hosted-ops.md` covers both).
  R46-23: release environments are compared without case, as GitHub and the API compare them, with the length checked
  on the name as sent, and the Worker names them in lower case. R46-19:
  `wrangler.jsonc` turns Workers Logs and traces off (`"observability": { "enabled": false }`), an owner choice made in
  that file (`owner-actions/hosted-ops.md`). R46-18 and R46-32: `test/source.test.ts` now requires every outbound
  `fetch(` call to pass an options argument with `redirect: "manual"` (each call read to its own closing parenthesis)
  and pins the entry module's exports to `default`, `OpsAccount` and `handleRequest`. A lane follow-up for the lead:
  the API takes a report that was in flight during an erasure without checking the tombstone
  (`api/_lib/ops-incidents.ts:328-357`).
  R46a's CI receipts: Vector Codium run 43720600992 (Codium tests job 132831553538 green but for the four baseline
  `/experimental/review-memory` MISS lines; Ops Worker job 132831553772), typecheck.yml run 43720604063 and
  vector-hosted-ci.yml run 43721009223 (Hosted tests job 132832781366), all at `d866364f`. R46b's own CI is pending
  until its commit is pushed. P7 now covers A44–A50.
  15 Nov 2026 (Codium finish DZ): R46b's CI receipts. Vector Codium run 43726343168 is green under the lane rule
  (Codium tests job 132848987130 failed only at the exerciser, with the four baseline MISS lines and `fail=0`).
  typecheck.yml run 43726319195 and vector-hosted-ci.yml run 43726762155 concluded success, all at `dfef44e3`. See
  `codium-deviations.md` "Lane status (15 Nov 2026, codium-finish)".
- **Status on 21 Nov 2026 (branch `erase-gap-fixes`, OPS-WORKER-ERASE-GAP).** This closes the 21 Nov review note in
  `codium-deviations.md` ("the gap the list leaves"), using the lead's option 1, a separate record. Before it sends a
  `plan`, `config`, `release` or `suspend`, `opsCall` now records the account in `ops:worker`
  (`opsWorkerAccountsKey`), with NX keeping the first call's time. A store failure refuses the call before the Worker
  hears it. The daily cleanup never touches that set, and `forgetOpsAccount` removes it in both Stripe modes. Without
  the Worker's address, `eraseAccountOps` refuses with 503 an account on `ops:accounts` or `ops:worker` (`usedOps` is
  now `owesWorkerErase`), so a deletion stays pending until the Worker can erase. Tests, mutations and evidence are
  in `v2-p0/erase-gap-fixes.md`. The `codium-deviations.md` and `owner-actions/hosted-ops.md` follow-ups are done
  (23 Nov 2026, branch `v2-docs-foldback`).
