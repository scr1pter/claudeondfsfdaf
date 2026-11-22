# everywhere-repository-port: EV-19, EV-30, EV-27, EV-23 and EV-20

Branch `everywhere-repository-port`, cut from origin/main `edbc4a8c3`. It covers five Vector v2 leftover P1 items of
the Vector everywhere lane: P1-11 (EV-19, the production repository port), P1-6 (EV-30, the live workflow mode and the
body route's live visibility read), P1-17 (EV-27, a lost start event), P1-12 (EV-23 (c), the private result surface)
and P1-19 (EV-20 (p), Jira's lost compare-and-set). One commit per item, in that order.

`VECTOR_EVERYWHERE_ENABLED` stays off. With the flag off `productionPorts` is still exactly `safePorts` plus
`accountAuthority`, with no new read. The only change that is live on deploy is the additive `visibility` field on the
@vector App's `attachmentRepository`, which its existing callers (`api/_lib/cloud-agents-desktop.ts` and the
everywhere adapter) ignore. `LAPTOP_ROUTE_WIRED` stays false, `OFFER_KEYS` stays empty and `ENABLED_SOURCES` is
unchanged.

The lane deviations, handoff and spec files are owned by branch v2-docs-foldback this wave, so every gate closure the
item specs ask for there is listed under "Lane pointers to fold back" at the end of this file.

**Evidence.** This branch was drafted without the Bun turn: no test, typecheck or Bun command ran while it was
written. The red-before runs, the green runs, the mutation checks (with the sha256 of each restored file) and the
typecheck are recorded by the runner that holds the Bun turn, under each item below. Each item names the source files
to revert for its red-before run.

## 2026-11-21, P1-11 EV-19 the production repository port

**The gap.** `ports.ts` declared `repository?: (fullName) => Promise<Repository | undefined>`, `safePorts` left it
unset and `createCloudPorts` (the flag-on ports) did not add it. So `intake.ts` resolved no mapped repository in
production, every Slack, Linear and Jira trigger went to `repositoryPrompt`, and Slack's `repo owner/name` always
answered "That repository cannot be verified". A second defect sat under it: `attachmentRepository` answered only
`publicRepository`, so `liveVisibility` read every non-public repository as `internal`, and a port built on it would
have called every repository shared, which makes the desktop runner hold every job (`job.repository.shared`).

**Lead rulings (recorded).**

- Resolution goes through the connector's own @vector bindings plus the App's live read. There is no free App lookup
  by name. A binding proves the binder had write access at bind time, and `attachmentRepository` checks the
  installation and the binder's access again (`verifyBinder`) on every read.
- `visibility` is set only when GitHub's `repository.visibility` is exactly `public`, `private` or `internal`, and is
  left out otherwise. It is not inferred from `repository.private` (the P1-6 fallback is not built). An omitted value
  reads as not private, which holds jobs and summaries (fail closed).
- `internal` stays not private: an Enterprise-internal repository is visible beyond the binder.

**The fix.**

- `api/_lib/github-app.ts` `attachmentRepository` also answers `visibility` through a new `githubVisibility` helper
  (one of the three words or nothing). Strictly additive.
- `api/_lib/everywhere/ports.ts`: `repository?: (fullName, scope: { connector }) => Promise<Repository | undefined>`,
  still optional and still absent from `safePorts`. Comments updated.
- `api/_lib/everywhere/adapters/cloud-agents.ts` `createCloudPorts` adds `repository`, always present in what it
  returns (it is unrelated to `prepareCloud`). It refuses a name that is not `owner/name` or a connector that is not an
  account id before any read, loads `bindingsForAccount` lazily (`connectorBindings`, like `readBinding`), matches the
  binding's `repository` case-insensitively, answers none for no match, a suspended binding or one with no
  installation, never rejects (a store failure or a module that fails to load answers none), takes `liveVisibility`
  and answers none when it is unreachable, else `{ id, fullName: binding.repository, shared: visibility !== "private" }`
  with the binding's own spelling. The return type and the module header name the port.
- `api/_lib/everywhere/intake.ts` passes `{ connector: installation.connector }` from the installation snapshot it
  already holds. The id and name cross-checks stay.
- `api/_lib/everywhere/slack/adapter.ts` `control` takes the installation snapshot the intake passes (no second read)
  and passes its connector. **Found while building:** the `repo` command passed the whole resolved `Repository` to
  `setMappingByWord`, whose `checkRepositories` refuses any field other than `fullName` and `id`, so even a working
  port would have answered "could not be changed". It now passes `{ fullName, id }` only. The mapping write still goes
  through `setMappingByWord` and its connector and perk checks.
- `api/_lib/everywhere/runtime.ts`: header comment only. No logic change: `productionPorts` already spreads
  `createCloudPorts()` while the flag is on, and with it off it stays `safePorts` plus `accountAuthority`.

**Tests.**

- `packages/web/test/github-app.test.ts`, "attachment metadata answers GitHub's visibility word only when it is public,
  private or internal": through the fixture's injected `request`, `private`, `public` and `internal` come back as
  `visibility`, and `Private`, `secret` and a number are left out (with `publicRepository` unchanged).
- `packages/web/test/everywhere-cloud-adapter.test.ts`, new block "the repository port (EV-19)":
  RP1 (private resolves `shared: false`; public, internal and `private: true` with no visibility field resolve
  `shared: true`; bindingsForAccount's two reads), RP2 (another case resolves to the binding's spelling, the
  connector's case does not matter), RP3 (an unknown name, another account's binding, a stale set member naming another
  account, a suspended binding, no installation and a store that is down answer none with no App read), RP4 (a
  rejected App read answers none), RP5 (a bad name or connector reads nothing) and RP6 (through the real
  `attachmentRepository` behind the GitHub App fixture: `private` resolves `shared: false`, `internal` `shared: true`).
  S1 now also pins that the flag-off production ports have no `repository`, and S2 that the flag-on ones have it.
- Same file, **tripwire flip** B3: it pinned that a private repository read "internal" through the real helper (EV-29
  (c)). It now pins "private" (and only that case reaches prepareCloudRun), "internal" for internal, and "internal"
  for an odd visibility word.
- `packages/web/test/everywhere-intake.test.ts`, "a mapped repository bound by %s, resolved by production's repository
  port": with `createCloudPorts` over fakes, the connector's private binding creates the job with
  `{ id: 101, fullName: "acme/app", shared: false }`; a repository only another account bound still prompts.
- `packages/web/test/everywhere-slack-events.test.ts`, "repo owner/name maps a private repository the connector bound,
  and an unbound one cannot be verified".
- `packages/web/test/everywhere-journey-laptop.test.ts` and `everywhere-journey-laptop-tracker.test.ts` now build their
  ports as production does with the flag on, `{ ...fixture ports, ...createCloudPorts({ store, app }) }` over
  `accountBindingsStore` and `privateApp`, so production resolution is what admits each job (EV-19 deviation (i),
  closed). `LAPTOP_ROUTE_WIRED` stays false.
- `packages/web/test/lib/everywhere-cloud-agents.ts`: new `accountBindingsStore`, a fake of @vector's store for
  bindingsForAccount's SMEMBERS script and READ (and bindingFor's one-key READ), so the real decoder and its account
  check run.
- `packages/web/test/everywhere-docs.test.ts`, **tripwire flip**: the TRACKERS loop expected `port: true` (every guide
  names "production repository port"); it now expects `port: false`. With `port` false the page note
  'Rewrite step 3 of "Set it up" when the production repository port and the Linear and Jira mapping route land.'
  must be gone, and it is.

**Red-before** (for the runner): revert `api/_lib/github-app.ts`, `api/_lib/everywhere/adapters/cloud-agents.ts`,
`api/_lib/everywhere/intake.ts` and `api/_lib/everywhere/slack/adapter.ts`. Every RP case fails (`repository` is
undefined), the github-app case has no `visibility` field, B3's private case reads "internal", and the intake, Slack
and journey cases prompt instead of admitting.
**Mutation:** make `shared` the constant `true` in the port: RP1's private case, RP6's private case, the intake case
and both journeys' push (`expectSettled`'s `pushes`) go red.

**Docs.** The "There is no production repository port" bullet is gone from the Slack, Linear and Jira guides. The
draft page's step 3 now says what holds: a Slack channel's `repo <owner/name>` must name a repository that the person
who connected the workspace has connected to Vector with the Vector GitHub App. Its Linear and Jira sentence is
unchanged, and the page's header comment says that half still waits on EV-22 (the guides' "cannot be mapped" bullet).
No availability wording was added, and the page stays an unrouted draft.

## Lane pointers to fold back

For the fold-back after this branch merges (item wave-b-lane-pointers). v2-docs-foldback owns these files this wave
and cannot call these gates closed before this branch merges.

- `vector-everywhere-handoff.md` :169 and :281, "No production `repository` port": closed 2026-11-21 by P1-11 (EV-19)
  on branch everywhere-repository-port; resolution is the connector's own @vector bindings plus the App's live read.
- `vector-everywhere-deviations.md`, EV-19 deviation (i) (the journeys' router-fixture repository port): closed, the
  journeys use `createCloudPorts` over fakes. Record the three EV-19 rulings above (connector bindings, `visibility`
  only from GitHub's word, `internal` not private) and the Slack `repo` command fix.
- "Current gates" in the lane docs: drop the repository port gate.
