# vector-agent-fixes: BT08A-OBS, 26, BT07A-14, BT08B-1, BT13-2, BT05-12

Branch `vector-agent-fixes`, cut from origin/main `edbc4a8c3`. It covers six Vector v2 leftover @vector items. This
note also replaces the planned `vector-mention-copy.md` (BT13-2) and `vector-fd3-probe.md` (BT05-12). Every switch
stays off: `VECTOR_GITHUB_BRAIN_ENABLED` is unset (so brain-download answers 503 and no live run has a Brain key), the
@vector GitHub App is unregistered, and CLI changes reach users only in a release. No draft PR for this branch.

Not edited, by rule: `packages/core/src/review/workflow.ts` (VectorScope; BT08A-OBS (a) `mintEnv` stays blocked with
V24-carries), `packages/engine/src/session/posting.ts`, `session/prompt.ts` and core `brain/brain.ts` (#73),
`github.publish.ts` (only its test is edited), `github.sandbox.ts` (native-isolation-qual) and
`github.run-helpers.ts`.

The drafter of this branch did not hold the Bun turn: no test, typecheck or mutation was run while drafting. Each item
below names the proving test, the source files to revert for the red-before run, and the mutation to run; the runs
themselves and their sha256 checks are for the holder of the Bun turn, and their results go in this note.

## 2026-11-21: BT08A-OBS (d), one shared session fixture

`artifactZip` and the archive builder existed as drifting copies in `github.agents-journey.test.ts`
(`sessionArchive`, `artifactZip`) and `github.agent-codium.test.ts` (`artifactZip`, and `archiveShare`'s builder).
New `packages/engine/test/cli/github.session-fixture.ts` exports `artifactZip` and `sessionArchive` (the real
SessionArchive over the test runtime's database, projects resolving to the instance's own). Both files import it;
codium's `archiveShare` keeps its share wrapper (every method but the archive's export and import dies) around
`sessionArchive()`. It stays out of `github.agent-fixture.ts`, whose module graph is heavier. The new module is a
test helper, not a test file (no `.test.` in its name), and no other open PR or wave-B branch names it.

- Kept on purpose: the BT05 case "the default export is the session archive's ..." builds its own archive with a project
  service whose every method dies ("An export resolves no project."). It is stricter than the shared builder, whose
  `resolve` answers, so it is not a drifting copy and is left as it is.
- Acceptance: after this commit `git grep -n "function artifactZip"` finds one definition (the fixture's), and no
  `sessionArchive` is defined outside it. No case was added, removed or renamed in either file, and no assertion
  changed.
- Imports that only the removed copies used are gone from both files (journey: `Context`, `Layer`, `ZipWriter`,
  `EventV2`, `ProjectV2`, `InstanceRef`, `EventV2Bridge`; codium: the zip.js import and `InstanceRef`).
- Check for the Bun-turn holder: both files' case counts unchanged and green (`bun test --timeout 30000
  test/cli/github.agent-codium.test.ts`, then the journey file, from `packages/engine`; the journey's follow-up cases
  run on Linux only).
