# Browser suite: what failed, why, and the repair

## Parts 1 and 2 of 6 (U60B)

Run on 24 December on the development server, as GitHub runs it, with 3 workers and no second try: part 1 had 514 of 536 green, part 2 had 523 of 531. Every failure outside the specs that others hold was then run alone, and the repaired ones again on 6c78c58be. A failure is listed as "slow" when it passed alone without a repair.

| Test | Cause | Repair |
| --- | --- | --- |
| connected-tools 346, new design | The test looked for the tools inside Settings; they have a page of their own now | The test follows "Open" to that page |
| manual-mode 72, 100, 109, switch off | The name "Mode" also matched the sidebar's "Workspace mode" | The test takes the exact name; what it checks is unchanged |
| navigation-update 633, 661, 682, new design | The question says "in the workspace" since 1f712a093 | The test has the decided words |
| settings-workspace 145, new design | 5a8aca7fe took "memory" from GitHub and "updates" from Vector Local in the search | The test lists the pages found now. Not judged in the full-screen Settings, which were not joined yet |
| vector-local 403, new design | Getting started never opens by itself since d056f0457; the "Get set up" card does its work | The test starts from the card's "Models I host" |
| find-long-chat 46 | The app: a held Shift+Enter in Find jumped back down when the rows above were not drawn yet | A held key waits for the next rows. New test with 60 presses at once, red on the old code in each of 3 runs. The old test can still take over 60 seconds on a busy machine |
| free-models 454, 475; host-locally 505; isolated-subagent 143; learned-about-you 363; navigation-update 521; project-trust-prompt 71; public-share-consent 13 | Slow: a type check ran beside most of them | None |
| agent-session 1209, 1258; changes-reader 205 | Slow: other browser runs beside them | None |

Failed too and left to those who hold them: hands specs (part 1), changes.spec 109 and 280, browser.spec 660 and 1405 (part 2).

The fake server now lists an empty folder when a spec gives none: a production preview build needs that before it can send.
