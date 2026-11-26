# cl-share-revalidate: share revalidation, Codium usage strip and vote line

Branch `cl-share-revalidate`, cut from origin/main `c89a69bd1`. It covers two Vector v2 leftover items: 25 (D7: the
public share viewer revalidates with an ETag instead of downloading the whole snapshot every 15 s) and
website-cli-codium-polish (the account page's usage history strip and the `vector codium` vote line). The work was
drafted on 2026-11-21 on the unpushed local branch `web-api-polish` (cut from `edbc4a8c3`) and assembled here; main has
not changed these files since. No open PR touches them (checked against every open head on 2026-11-25).

Flags: none flipped. `MODEL_PLANS_ENABLED` stays off, so the account page's Codium section stays gated. The share ETag
(item 25) is live on the next deploy; it runs after every existing check.

Drafted without the Bun turn: the tests below were written to fail without each fix, but the red and green runs and
the mutation checks are recorded by the holder of the Bun turn, one file at a time, in the "Runs" lines.

## 24, the estimate API's race band and the Race dialog's band

Not on this branch. Waits: `api/_lib/model-plan-estimate.ts` and its test
(`packages/web/test/model-plan-estimate-api.test.ts`) are held by #160; desktop `packages/desktop/src/main/ipc.ts` and
`packages/desktop/src/preload/index.ts` by #119, #144 and #156 (live check 2026-11-25; #110, named at planning, is no
longer open). The draft (local commit `45985544b` on `web-api-polish`) stays unpicked until those PRs land.

## 2026-11-21: 25, D7 share revocation poll: ETag and 304

**Before.** The public share viewer (`packages/web/src/components/Share.tsx`) checked the copy every 15 s while visible,
and each check downloaded the whole snapshot (`share/snapshot.ts` `readSnapshot`: no `If-None-Match`); the GET in
`api/_lib/public-shares.ts` had no ETag and no 304.

**Change.**

- API GET: after every existing check (the row, the owner not revoked, decode and identity, expiry), the weak ETag
  `W/"<first 32 hex of sha256(id:revision:updatedAt:expiresAt)>"` is set, and an `If-None-Match` naming it (one value or
  a comma list, compared weakly; `*` never matches) answers 304 with no body and no `content-type`. A removed, expired or
  revoked share, or a deleted account's, answers 404 first, whatever ETag it sends. The API keeps using the `read`
  action, which production has.
- Viewer: `readSnapshot(id, signal, fetcher, etag?)` sends `If-None-Match` when it has an ETag of the API's form,
  returns `{snapshot, etag}` on 200, `{notModified: true}` on 304 (the body is cancelled, never read; a 304 to a check
  that sent no ETag is an error), and undefined on 404, 410 or a past expiry. It keeps `cache: "no-store"`; the header
  is set by hand. `Share.tsx` keeps the ETag of the copy shown, and on not-modified keeps the copy and clears the
  notice; 404 and 410 still clear the page.
- SQL: `docs/vector/owner-actions/sql/public-shares.sql` drafts a real `meta` action in `vector_public_share`: the same
  checks, owner and public info as `read`, without selecting or returning the snapshot. It is exercised by the
  integration test against the file itself. `docs/vector/owner-actions/public-shares.md` says the API switches its GET to
  `meta` plus the compare only after the owner re-applies the file.
- CI: `.github/workflows/vector-sharing.yml` also runs on the viewer files and runs `public-share-viewer.test.ts`
  (packages/web has no test script, so turbo never ran it).

**Lead rulings (recorded here).**

- A weak ETag over `id:revision:updatedAt:expiresAt`, compared only after the row, revocation, decode and expiry
  checks.
- Deviation from the triage text: responses stay `Cache-Control: no-store` (the triage suggested
  `no-cache, private`). The viewer revalidates by hand with `cache: "no-store"`, so no browser or CDN copy is needed,
  and a removed share leaves none behind. The existing assertion that a view is `no-store` stands unchanged.

**Tests.**

- `packages/web/test/public-shares-api.test.ts`: "a GET with the current ETag answers 304 with no body, and a new
  revision changes the ETag"; "a deleted, expired or revoked share answers 404 even with its last ETag"; "the drafted
  meta action applies read's checks and returns its public info without the snapshot". Red on main: no `etag` header
  (and no `meta` action: the SQL answers `not_found`).
- `packages/web/test/public-share-viewer.test.ts`: "the reader sends back the copy's ETag and reads no 304 body; removed
  copies still expose nothing". Two existing assertions now expect the reader's `{snapshot}` shape instead of the bare
  snapshot (same strictness). Red on main: no `If-None-Match`, and a 304 is thrown as a failed check.
- Mutation (to record): in the GET, move the ETag compare before the owner-revocation check (compute the ETag from
  `record(row.info)` right after `store({action: "read"})` and answer 304 on a match). Expected red: "a deleted, expired
  or revoked share answers 404 even with its last ETag" (the revoked share answers 304). Restore and record the sha256 of
  `api/_lib/public-shares.ts`.
- CI: `vector-sharing.yml` (real Postgres 17.11 and Valkey 7.2.14).

**Lane pointers to fold back.** The triage asked for pointers from `docs/vector/build/hands-progress.md` (the D7
entry, about line 317) and `docs/vector/build/hands-handoff.md` (about line 254); cl-hands-records edits those files,
so the pointer is left here for it to fold in: "D7 share revocation poll: done on branch cl-share-revalidate (ETag and
304 after every check; drafted SQL `meta` action for the owner)."

Runs: (to record by the Bun-turn holder)

## 2026-11-21: website-cli-codium-polish, the account usage strip and the `vector codium` vote line

**Before.** The website account page (`packages/web/src/components/marketing/account/ModelPlans.tsx`) showed this
month's share, today's share, meters, the forecast and the ramp, but no usage history, although the status API answers
`history` (`api/_lib/model-plan-status.ts`) and the desktop draws it (Settings → Usage). `vector codium` never mentioned
the roadmap vote, which the desktop shows as Settings › Roadmap vote when the plan includes the listed `vote`.

**Change.**

- Account page: a strip of the last 31 UTC dates up to the newest one in `history`, one bar per date scaled to the
  busiest day, each labelled "Nov 3: 25% of this month" ("<1%" when it rounds to 0, "before this period" before the
  period's first date, "not available" for a missing date inside it), with the desktop's caption. Shown only with a
  plan and a well-formed history; hidden otherwise. Percentages only. The shared status reader
  (`packages/web/src/lib/model-plans.ts`, not in this branch's files) drops `history`, so this page reads it from the
  same response itself (`readUsageHistory`, `usageStrip`, exported from `ModelPlans.tsx`). Styles are inline because
  `model-plans.css` is not in this branch's files.
- `vector codium`: `codiumVoteLine(status)` prints "Your plan includes the roadmap vote: open Settings › Roadmap vote
  in Vector." when the signed-in, readable status has a plan, lists `vote` and its entitlements say `vote: true` (the
  desktop's `roadmapTab` rule, plus the listing); nothing otherwise.
- Not added: the `/docs/codium` vote line. It is public website copy saying a perk exists, so it is the owner's
  (public-copy-O1-O9, open-items OWNER #27). Recommendation: add it only once `vote` is publicly listed.

**Lead rulings (recorded here).** 31 days, as the desktop's `HISTORY_STRIP_DAYS` (the triage said "30-day"; the
desktop's math is reused so both strips show the same dates). The tab is named by its real label, "Roadmap vote".

**Tests.**

- `packages/web/test/model-plans-history.test.ts` (new): "a status with history draws a bar per day with its share in
  percent, never tokens or dollars"; "no history, an empty or malformed one, or no plan: no strip"; "the strip ends on
  the newest date, marks dates before the period and scales bars to the busiest day". Red on main: `usageStrip` is not
  exported and no strip is drawn.
- `packages/engine/test/cli/models-codium.test.ts`: "vector codium names the roadmap vote only when the signed-in plan
  includes the listed vote" (a fake status decoded by `ModelPlanStatus.fromRemote`). Red on main: `codiumVoteLine` is
  not exported.
- `packages/app/src/features/economics/codium-no-figures.test.ts` is untouched and still applies.
- Mutations (to record): drop the history guard in `usageStrip` (`if (!days) return undefined`): "no history ... no
  strip" goes red (the render throws on an empty history). Drop the vote check in `codiumVoteLine`
  (`status.entitlements?.vote !== true`): the "not included" case goes red. Restore and record the sha256 of
  `ModelPlans.tsx` and `codium.ts`.

Runs: (to record by the Bun-turn holder)
