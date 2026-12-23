# "Stop trusting": what U40B adds to the Repository trust page

U56.5 did not build this, because `settings/pages/trust.page.tsx` is U40B's file. Nothing below exists in the new design yet. The source is section 3 of `build/features/new-screens.md`; today's page already does it (`packages/app/src/components/settings-v2/project-trust.tsx`, lines 101-120 and 149-165). Paths below are in `packages/app/src`.

## The button
- In the trust card, 12 px above it, where "Trust this repository" sits (never both: that one shows when `projectTrustSummary(...).canTrust`). `<VxsButton kind="secondary">`, 28 px, the default size.
- It shows only when `status.trusted === true && status.approvable` (`project-trust.tsx:102`). `approvable` is false for a guest, who may not withdraw trust.
- One card per folder: a session in an agent's own workspace has a second card with its own trust. Name each button after its folder for screen readers when there are two.

## The call
`useProjectTrust().revoke(client, scope)`: `context/project-trust.tsx:76`. Do not call `client.config.trust.revoke()` directly. The context also makes every open repository read its status again and records the answer as "Not now", so nothing asks about it at once.
- `client` is `sdk.createClient({ directory: folder.path })` and `scope` is `sdk.scope`, as in `project-trust.tsx:34-39`.
- Answers: a status with `trusted: false` worked; `undefined`, or a status still `trusted`, failed.

## States and words
| State | What shows |
|---|---|
| Ready | "Stop trusting" |
| Running | "Stopping…"; a second press does nothing |
| Done | The button goes, the badge says "Not trusted", and "Trust this repository" comes back. Badge and text come from `projectTrustSummary` (`components/settings-v2/project-trust-model.ts:12`; the `revoked` branch, line 41, covers a repository where work still runs) |
| Failed | "Vector could not stop trusting {name}. Try again in a moment." under the button, `role="alert"`; the badge stays "Trusted" and the button works again |

`{name}` is the folder's name, as in `project-trust.tsx:98-99`. The two button words and the error are written inline there, not exported, so they need Signature keys.

**No confirmation.** Decided in section 9: it only reduces access.

**Focus.** The button goes when it works, so move the focus to "Trust this repository", or to the card's heading when that is not offered. Do not disable the running button: that drops the focus to the page body.

## Tests
- Browser, `e2e/signature/`, faked `/config/trust` (GET reads, POST approves) and `POST /config/trust/revoke`:
  - pressing it sends one revoke for that folder, with no dialog, and ends on "Not trusted";
  - while it runs it says "Stopping…" and a second press sends nothing;
  - a failure shows the error, keeps "Trusted", and can be tried again;
  - `approvable: false` shows no button;
  - after success the focus is not on the page body.
  `e2e/regression/repository-trust-settings.spec.ts` shows how to fake two folders.
- `context/project-trust-policy.test.ts` ("only the trust dialog and Settings approve trust") lists every file that may approve trust. A trust page that calls `trust.approve` fails it until `signature/settings/pages/trust.page.tsx` is added to that list.
