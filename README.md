# Old work

38 branches from November and early December 2026 that never reached `main`. They are kept here so that nothing exists on one computer only. **Do not merge this branch.** Most of this work was replaced by later pull requests, and nobody has checked each branch yet.

To open one, take its name and commit from the table:

```
git fetch origin old-work
git switch -c <name> <commit>
```

| Branch | Last change | Commits not in `main` | Last commit | Commit |
|---|---|---|---|---|
| `ci-windows-headroom` | 2026-11-23 | 3 | fix(release): run the artifact audit in the SDK and UI publishers before npm (AUDIT-SDK-UI) | `5cfc0f499071` |
| `cl-ci-headroom` | 2026-11-25 | 6 | docs(v2-p0): record the cl-ci-headroom assembly, rulings, owner item and owed runs | `ee81488142ea` |
| `cl-codium-server-fixes` | 2026-12-23 | 8 | docs(v2-p0): cl-codium-server-fixes notes, as they were left | `b3537a4d59f6` |
| `cl-connect-review-confirm` | 2026-12-03 | 8 | docs(v2-p0): record cl-connect-review-confirm's 2026-12-03 re-verification and the #146 drop | `a7bf3212112e` |
| `cl-connect-rulings` | 2026-11-25 | 8 | docs(v2-p0): assemble cl-connect-rulings | `23c8b03b1071` |
| `cl-core-cleanups` | 2026-11-25 | 4 | docs(v2-p0): assemble cl-core-cleanups and record what it leaves out | `a51ecbb6779f` |
| `cl-everywhere-engine-guards` | 2026-11-25 | 5 | docs(v2-p0): record the cl-everywhere-engine-guards assembly | `a9eacdfba1d5` |
| `cl-hands-records` | 2026-11-25 | 7 | docs(hands): assemble the Hands records branch entry as cl-hands-records | `e25c489bdead` |
| `cl-hosted-engine-agent` | 2026-11-25 | 5 | docs: record item 23 steps 1-3 and 5 (cl-hosted-engine-agent) | `26943fcca402` |
| `cl-multiagent-tests` | 2026-11-25 | 6 | docs(v2-p0): assemble the cl-multiagent-tests entry | `71c77228db17` |
| `cl-native-isolation-qual` | 2026-12-04 | 4 | Merge remote-tracking branch 'origin/main' into cl-native-isolation-qual | `16b773d07c31` |
| `cl-share-revalidate` | 2026-12-04 | 5 | Merge origin/main into cl-share-revalidate | `ad847d5886fe` |
| `cl-v2-records` | 2026-11-25 | 16 | docs(v2-p0): list every held lane doc in the cl-v2-records entry header | `234effe0e0ca` |
| `codium-app-fixes` | 2026-11-23 | 5 | fix(hosted): show a computer that needs a rebuild and let the person delete it (hosted-erase-rebuild-ui) | `56360ad7546a` |
| `codium-multiagent-tests` | 2026-11-23 | 5 | test(app): name only a generic account in the Open output test paths | `ba4725c10c9a` |
| `codium-ops-fixes` | 2026-11-21 | 4 | feat(ops): keep a resolver streak per monitor and mark stuck monitors in the list; drop a URL's trailing dot (R46-2, R46-13) | `418ec6d9b42e` |
| `codium-server-review` | 2026-11-21 | 6 | docs(codium): rewrap the P1-10 red-before note (codium-server-review) | `3fc779e2606e` |
| `connect-app` | 2026-11-21 | 6 | docs(v2-p0): list the connect-app lane pointers to fold back after merge | `64e3137f76f4` |
| `connect-permission-rulings` | 2026-11-23 | 8 | docs(v2-p0): name the merged main commit in connect-permission-rulings | `2a225d629474` |
| `connect-workspaces-fixes` | 2026-11-23 | 7 | docs(v2-p0): say which files the review-pipeline pin was checked for | `c92a1c7031df` |
| `core-cleanups` | 2026-11-23 | 6 | docs(v2-p0): record the core-cleanups merge of main and the overlap re-check | `33170395a9f9` |
| `cx-replay-held-settlements` | 2026-11-25 | 1 | docs(everywhere): close the EV-03 early-settle follow-up after #118 merged | `681f6462301d` |
| `cx-verify-github-thread` | 2026-11-26 | 2 | docs(v2-p0): record the re-merge, the restack and the wiring test for #150 | `1a2003f0d076` |
| `everywhere-engine-hardening` | 2026-11-23 | 5 | docs(v2-p0): record the everywhere-engine-hardening verification runs | `375af6b4403c` |
| `everywhere-guards` | 2026-11-21 | 11 | docs(v2-p0): close the everywhere-guards entry with its lane pointers and owner item | `83e8894222df` |
| `everywhere-repository-port` | 2026-11-23 | 5 | fix(everywhere): retry Jira's lost laptop progress write and never fail a live job's task (EV-20) | `beb5c8327780` |
| `hands-records-metadata` | 2026-11-23 | 6 | Merge origin/main into hands-records-metadata | `520abcd01273` |
| `hosted-engine-agent` | 2026-11-22 | 6 | docs: record item 23 and hosted-background-shells (hosted-engine-agent) | `5afd9a2b77ab` |
| `native-isolation-qual` | 2026-11-23 | 3 | docs(isolation): record the §6 Q2 refuse ruling, the pin check and the blocked /proc candidate (27 NATIVE-QUAL) | `3184395a857a` |
| `r2-downloads` | 2026-10-24 | 1 | feat: move every Vector download to Cloudflare R2 (parked) | `2f0962576ffa` |
| `redesign-u08` | 2026-12-10 | 21 | feat(signature): sidebar top, footer, More menu, data hooks and states (U08) | `edd8606e46c1` |
| `redesign-u10` | 2026-12-10 | 22 | feat(signature): header rows, session menu, session actions, Live and branch popovers (U10) | `0376d4ce7b55` |
| `redesign-u11` | 2026-12-10 | 22 | feat(signature): composer chips row, controlled model picker, Codium fixture (U11) | `423fbb02d6ab` |
| `remote-run-hold` | 2026-12-23 | 2 | wip(app): the remote phone fixture and its test, as they were left | `1b36b32f4047` |
| `ship-local-tryout` | 2026-11-23 | 1 | feat(engine): try .vector/ship.json locally with vector ship capture --local (ship-json-tryout) | `6460eb0fe2d2` |
| `v2-docs-foldback` | 2026-11-23 | 12 | docs(v2): say which commits of v2-docs-foldback are per item | `9eaa39fda54b` |
| `vector-agent-fixes` | 2026-11-23 | 9 | test(engine): assert in the sandbox probe that no tool child holds the session proof descriptor (BT05-12) | `72266be33f12` |
| `web-api-polish` | 2026-11-21 | 3 | feat(codium): show the usage history strip on the account page and the roadmap vote line in vector codium | `796a741a2a98` |
