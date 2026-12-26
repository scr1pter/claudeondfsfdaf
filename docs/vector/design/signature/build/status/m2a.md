# M2A: merge main into redesign
Claimed by Claude (1), the lead, 2026-12-23. Branch `redesign-m2a`, a trial: the lead merges it into `redesign`.
Merged `origin/main` (`fa4f48a3e`: pull requests #190, #192 and #193; 204 commits, 607 files) with `--no-ff`, then `redesign` twice, last at `baa1c2fb8`. Lockfile unchanged.
Three conflicts, resolved as `features/new-screens.md` section 6 says:
- `e2e/tsconfig.json`: both lists kept, with main's two compiler options.
- `session-side-panel.tsx`: main's `researched()`; its four `register*` imports dropped, as `session-registrations.ts` has those calls.
- `prompt-input.tsx`: both old Send buttons take main's zero data retention rule, written with `send.blank()` and `send.stopping()`.
Merged cleanly but wrong, fixed: `send.disabled` for `SignatureComposerBox` had no `zdrHeld()` half, so Send looked ready for a refused model.
**Second check, by an agent that did not do the merge.** The nine files changed on both sides were compared line by line with both parents: nothing lost, doubled or half applied. Every other file equals the side that changed it. No redesign code uses a name main removed.
Found and fixed: archiving a session that sorts last, or the only one, threw in `event-reducer.ts` and left "Show 1 more" in the sidebar for a session that is gone. Older than the merge. Seen on a real engine without the fix, gone with it.
New tests, flag on and off: `composer-zdr.spec.ts` (Send off, Enter sends nothing and keeps the draft, "Use {model}" frees it, Stop works), `session-main-parts.spec.ts` (Sources after a helper's research, the undo note without git), one case in `event-reducer.test.ts`.
Checks:
- Typecheck: app, e2e, ui and session-ui clean; app and e2e again after the last merge.
- Unit, one file per process: `src/signature`, `pages/session`, `pages/layout`, `prompt-input` (44 files, 539), and main's new engine-stopped, usage-alert, MCP sign-in and window-command files. No failure.
- Installed Chrome, one file at a time, after the last merge: sidebar 26, header 10, panels 8, composer-zdr 4, session-main-parts 5. Before it: frame 11, composer 12, overlays 22.
- Old design: deep-research 12, followup-steer-queue 5, stop-helpers 4, vector-local 9, host-locally 11. The first run had 4 failures (a dev server reload, three load timeouts on a busy computer); both files passed alone.
- Acceptance, real engine, old design: zdr 10, models/zdr 3, research-handoff 2, revert 3, steer-queue 3, stop 5, permission 2. All pass.
- Flag off against main itself, 16 views: 15 identical to the byte, the model picker 0 px over tolerance.
Left for U56: with the flag on, the refusal text and the picker's "Not zero data retention" group have the old look (U56.3, U56.7), and a session kept under zero data retention shows no mark (U56.3).
For U56.5: the fake agents in `signature-scenarios/base.ts` need a `permission` list, or Settings, Permissions crashes in tests. The real engine always sends one.
Not run: the other acceptance files. `status/baseline/` is still out of date (`m-frame.md`).

**Merged into `redesign` on 2026-12-23.** Two open units now overlap with it when they merge `redesign`: U14 in `components/titlebar.tsx` and U33 in `components/prompt-input.tsx`. In `prompt-input.tsx` keep the zero data retention rule on every Send button; `composer-zdr.spec.ts` checks it.
