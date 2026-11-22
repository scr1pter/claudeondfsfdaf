# everywhere-guards: eight small Vector everywhere guards

Branch `everywhere-guards`, cut from origin/main `edbc4a8c3`. It covers wave B's branch 5 of 19: P1-7
final-review-ledger-erase, P1-8 EV-31-handoff-hardening, P1-20 EV-09-relay-unreachable, EV-17-pending-remote-switch,
EV-11-refresh-retry, EV-28-prepareCloudRun, EV-25-restrict-jobId and FU-CONTINUE_NOTE, one commit each.

Everything stays dormant: `VECTOR_EVERYWHERE_ENABLED` stays off, `OFFER_KEYS` stays empty, `LAPTOP_ROUTE_WIRED` stays
false and `ENABLED_SOURCES` is unchanged. The two changes on the live @vector run start (EV-28 and EV-25) only refuse
combinations nothing sends today.

**Evidence status.** The drafter of this branch did not hold the Bun turn, so no test, typecheck or mutation was run
while drafting. Each section names the red-before (the source file to put back to main's version), the green run and
the mutation to record; the verifier fills the "Recorded" lines with the run results and the sha256 after each restore.
Run each file alone from its package folder with `bun test --timeout 30000 <file>`.

## 2026-11-21, P1-7 final-review-ledger-erase

**The gap.** `everywhere-wiring.ts` built the runner's ledger over `userData/everywhere/runner.json` and never bound it
to an account. `verify` read the token's `sub` per offer, but `useOnce` then read and wrote the same replay record for
whoever was signed in, and lease recovery at the first "on" settled whatever `pending` and `jobs` held, with the
current sign-in. So after a sign-out, or a sign-in to another account, the previous account's unacknowledged Settle
results (free-text summaries included, up to 32) stayed on disk and were sent at the next recovery with the new
account's token.

**The fix.**

- `everywhere-ledger.ts`: `RunnerLedger` gains an optional `account`, checked against `ACCOUNT_ID_PATTERN` on every
  load (anything else fails closed as an invalid ledger). A new serialised `bind(account | undefined)`:
  - signed out (undefined): the file is erased through `ledgerFile().erase()` (`rm(file, { force: true })`), a damaged
    file too; a ledger built without `erase` writes an empty, unbound state instead;
  - another account, or a file from before binding that still holds jobs, offers or receipts: a fresh state
    `{ day, count: 0, jobs: [], offers: {}, pending: [], account }`;
  - the same account: nothing changes; an unbound file with nothing in it is adopted (its day and count kept);
  - nothing stored yet: nothing is written; the bound account is kept in memory and recorded with the first write.
- `everywhere-wiring.ts`: a `signedIn()` helper reads the token's validated `sub` (undefined when the token is missing,
  unreadable or carries no account id).
  - `verify`: signed out, `ledger.bind(undefined)` then refuse. Signed in, the verifier's `useOnce` is wrapped so
    `ledger.bind(account)` runs right before the replay record is read.
  - Lease recovery at the first "on" runs `ledger.bind(await signedIn())` before `runner.recover()`.

**Rulings recorded (lead, from the branch spec).**

- Dropping the previous account's `pending` settles is the privacy-safe choice: those jobs end on the server by
  timeout, not with a settle.
- In-flight jobs of the old account are not resumed under the new one.

**Deviations from the copied spec, and why.**

- The spec put the bind "before `createOfferVerifier`". It runs inside the verifier's `useOnce` instead: after the
  offer's signature, account and expiry checks, before the replay record is read. That still binds before `useOnce`
  (the spec's ordering rule), and an offer refused for its signature writes nothing, which the existing wiring cases
  "guard: OFFER_KEYS ships empty ..." and "with no offer key pinned every offer is refused before anything is sent or
  remembered" pin (`writes` stays 0).
- The spec's "`reserve` refuses when the stored account is unset" is not built. The runner's own fixtures
  (`everywhere-runner.test.ts`) and the web journey (`packages/web/test/lib/everywhere-journey.ts`) build a ledger with
  no sign-in and reserve on it; both files are outside this branch (the second belongs to everywhere-repository-port).
  The wiring binds before every verification and before recovery, which are the only ways the app reaches `reserve`.
- Binding an empty ledger writes nothing (the bound account rides on the first write), for the same "writes stays 0"
  cases above. A sign-out is seen when the next offer is verified or at the next recovery; the link's `signed-out`
  status does not erase by itself.

**Fixture flips (not loosenings).** Two wiring cases seed a lease a crash left behind and expect it settled
`interrupted` at the first "on": "with the setting off, locked, malformed or unreadable, ..." and "an offer that
arrives while the last run's leases are recovered ...". Their seeded state now carries `account: ACCOUNT`, the account
the fixture signs in as. A lease with no account is now dropped by design, which the new legacy case covers.

**Tests.**

- `packages/desktop/src/main/everywhere-ledger.test.ts`:
  - "a file from before binding that holds a receipt, a lease or an offer is cleared for the first account bound";
  - "binding another account starts a fresh state, and binding the same account again keeps everything" (A then A
    keeps, A then B clears, an empty ledger is bound without a write);
  - "an unbound file with nothing in it is adopted, keeping today's count";
  - "a stored account that is not an account id fails closed, and binding one refuses";
  - "signing out erases the ledger file, a damaged one too, and a fresh sign-in starts from an empty ledger" (real
    file in a temporary folder).
- `packages/desktop/src/main/everywhere-wiring.test.ts`:
  - "a lease and a receipt another account left are dropped at recovery, never settled with this sign-in";
  - "a switched account's first verified offer finds the last account's receipt gone, and nothing of it is settled"
    (the offer is held at the replay record; the ledger then holds only account B's empty state, and the only settle
    is B's job with B's token);
  - "signing out erases runner.json at the next offer, which is refused with nothing sent" (a real ledger file, the
    token rejecting).
- Red-before: put back main's `packages/desktop/src/main/everywhere-ledger.ts` and
  `packages/desktop/src/main/everywhere-wiring.ts`; every new case fails (no `bind`, A's settle sent with B's token,
  the file kept).
- Mutation: in `everywhere-wiring.ts` `verify`, pass `useOnce: ledger.useOnce` (skip the bind). The switched-account
  case goes red (A's receipt still in the ledger at the replay record).
- Recorded: (verifier)

## Lane pointers to fold back

- vector-everywhere-handoff.md:93 ("erasing the runner ledger on sign-out or account switch, before the offer key is
  pinned"): built here (P1-7). The ledger is bound to the token's account; a sign-out erases runner.json at the next
  verification or recovery; another account's receipts and leases are dropped, not settled.
