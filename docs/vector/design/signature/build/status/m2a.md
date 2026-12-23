# M2A: merge main into redesign
Claimed by Claude (1), the lead, 2026-12-23. Branch `redesign-m2a`, a trial: the lead merges it into `redesign`.
Merged `origin/main` (`fa4f48a3e`: pull requests #190, #192 and #193; 204 commits, 607 files) with `--no-ff`. Lockfile unchanged.
Three conflicts, resolved as `features/new-screens.md` section 6 says:
- `e2e/tsconfig.json`: both lists kept (`acceptance`, `signature`, `tools`, `signature-tools.test.ts`), with main's two compiler options.
- `session-side-panel.tsx`: main's `researched()`; its four `register*` imports dropped, as `session-registrations.ts` has those calls.
- `prompt-input.tsx`: both old Send buttons take main's zero data retention rule, written with `send.blank()` and `send.stopping()`.
Merged cleanly but wrong, fixed: `send.disabled` for `SignatureComposerBox` had no `zdrHeld()` half, so Send looked ready for a refused model.
Checked and right: `dialog-select-model`, `app`, `layout-new`, `session`, both `SessionRevertDock` notes, the one Signature line in `en.ts`. No code of the redesign uses a name main removed (`DisplayBackend`, the auto-review bridge). `Titlebar` stays mounted in both looks, so main's New window and Restart commands work in both.
New test: `e2e/signature/composer-zdr.spec.ts` (Send off, "Use {model}" frees it, Stop works; flag on and off). It fails without the fix. U56.3 can extend it.
Checks:
- Typecheck: app, e2e, ui and session-ui clean.
- Unit, one file per process: `registry.test.ts` 26; every file under `src/signature`, `pages/session`, `pages/layout` and `prompt-input` (44 files, 539); signature-tools and board-runtime 26. No failure.
- Installed Chrome, one file at a time: frame 11, sidebar 26, header 10, composer 12, panels 8, overlays 22, composer-zdr 4. All pass.
- Old design: deep-research 12, followup-steer-queue 5, stop-helpers 4, vector-local 9, host-locally 11. All pass, but the first run had 4 failures: one page reload by the dev server, three load timeouts on a busy computer. Both files passed when run again alone.
- Flag off, two shots each against shots from before the merge: home, session and new-session 0 px.
- Flag on, before against after: Chat default, view=running, permission and new, sidebar=rail and hidden, 0 px.
- Looked at by hand with the flag on: a session, New session, Home, the model picker, and a session whose model is refused.
Left, all for U56: with the flag on, the refusal text under the box and the picker's "Not zero data retention" group have the old look (U56.3, U56.7), and a session kept under zero data retention shows no mark. The refusal's Settings button opens today's dialog until U07B. `status/baseline/` is still out of date (`m-frame.md`).
Not run: main's new `e2e/acceptance` specs. They start a real engine and are not part of CI, so somebody should run `acceptance/zdr` before release.
