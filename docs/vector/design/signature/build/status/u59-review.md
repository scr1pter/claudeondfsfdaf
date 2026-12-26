# U59: independent security review, 2026-12-23

Two reviewers read `redesign-u59` at af714938c. The second tried to disprove the first. Fakes only: no real Chrome profile, keychain or import.

**Result: do not merge yet.** No cookie value leaves the main process, and nothing outside Vector's own window can start an import. But rule 5 of [import-signins.md](../features/import-signins.md), "being signed in is not permission", does not hold in every case.

Merge the base branch first: it conflicts in five files, and these fixes touch lines the base changed.

## Must fix before merging

| # | Where | What to do | Test |
|---|---|---|---|
| 1 | `desktop/src/main/browser-navigation-policy.ts` (the `from` clause), `browser-agent.ts` `allowNavigation` | Allow a same-origin move only when the page itself started it. Compare with the event's `initiator`, not `contents.getURL()`; no initiator means no exception | A tab shows the site, its approvals are cleared, and an address the agent opened leads there: blocked |
| 2 | `browser-agent.ts` `openUrl` and `allowNavigation` (`allowedExternalOrigins`) | Keep sites the person opened apart from sites the agent was allowed. A move started by the agent, or by a page it opened, counts only the agent's own answers | The person opens the site, then the agent's own address leads there: blocked |

Fix 1 and 2 together: one without the other changes little.

## Should fix before merging

| # | Where | What to do |
|---|---|---|
| 3 | `desktop/src/main/index.ts` `enable-features` | Add `SplitCacheByNetworkIsolationKey`, so another page cannot show an imported site's stored pages or pictures. Add a stored frame and a stored picture to `scripts/cookie-import-electron.ts` |
| 4 | `desktop/src/main/browser-data.ts` `clearBrowserSites` and the one-site clear | Clear the web cache too. Test: view a page, Remove, open it again, expect a new request |
| 5 | engine `handlers/config.ts` (`GET /config`), `handlers/instance.ts` (`GET /agent`) | Leave `browser_external`, `browser_interact` and the base's new `browser:read` out for anyone but the owner. Test: call every GET route as a guest and look for the site's name |
| 6 | `desktop/src/main/cookie-import/ask.ts` and `GET /agent` | Each site adds 12 rules to every agent: 1,000 sites make the agent list 15 MB. Send the owner's site rules once. Remove should take back the rules the import added |

## Notes, when cheap

- `clearBrowserSites` should choose by `siteOf(host) === site`, as the import does. Today removing a site can also clear a hand-made sign-in on a separate site beneath it.
- A site cleared on its own and then signed in to by hand still counts as imported. Drop it from the record when that one site is cleared.
- `read_network` should give the agent only requests made since the current page opened.
- A framed site's own service worker keeps its cookies. Say so in the notes, or remove them.
- The keychain question: keep the warning to choose "Allow", not "Always Allow".
- Say which setting stands in the way when hand-written permissions make the import refuse.

## Still to prove, with the owner or on real builds

An update from the published version to a build with cookie encryption, on a Mac and on Windows: browser sign-ins must survive. The first real import is the owner's.
