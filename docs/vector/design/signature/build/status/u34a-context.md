# U34A: the Context pane, and what came with it

Built by a helper of builder A in a cloud session, 2026-12-23. Pull request 220, together with U34C. Board `SessionTools`, view `context`. The page for a missing session and "Started by" in a subagent's session are in [u34a.md](u34a.md) (pull request 206); this unit had built the first one too, and gave its own up for that one.

## What it does

- **Context pane** (`screens/session-tools/context.tsx`): how full the model's context is, what fills it, Compact now, and usage, messages and cost. Session details opens everything today's tab lists: the ledger, the usage breakdown and the model economics.
- **Compact now** runs today's command. It waits while the agent works and says so.
- **The same numbers everywhere.** The ring, its pop-up and this pane read the engine's measurement through `useSessionContext()`. The pop-up lists the engine's fourteen parts by name; the pane sorts them into the board's five rows. For an engine that does not measure, the pane estimates from the messages.
- **A session that is gone**: from this unit the shared page has the `role="alert"` for a screen reader, and gives up its room at the bottom first in a low window.
- **The notice on a subagent's session**: its two buttons name the sessions they lead to. Back in the main session, its message box has the keyboard; before, nothing had it.

## Gate

1520 x 900, sidebar 383, on the branch with U34C and `redesign-batch-two` d0e4087a merged in.

| State | Region | Pixels that differ | Words |
|---|---|---|---|
| `view=context` | 865,87,655,813 | 0.02% | equal |
| `view=notfound` | 383,0,1137,900 | 0.22% | equal |
| `view=child` | 592,836,720,48 | 0 | equal |

The 0.02% is the Session details button, which the board does not draw.

Pictures, board left and app right: [context](u34a-context/context.png), [child](u34a-context/child.png).

## Checks

| Check | Result |
|---|---|
| `e2e/signature/session-context.spec.ts` | 49 pass |
| 18 things broken on purpose, one at a time | a test failed every time |
| Switch off: context tab, missing session, plain session | the same bytes before and after |
| Every control (`signature-controls.ts`) | `context`, `notfound`, `child`: none missing or dead. Session details is extra and declared. A sidebar row that the tool could not reach works by hand. That Back left the keyboard nowhere was found here and is fixed |
| Review by an agent that did not write the code | eight rounds, the last three on the engine's measurement; every finding fixed or listed below, the last round without one |

## Defaults taken

- The engine measures all tools' calls and results as one part. How much of that is "Files read" is taken from the messages. Where they cannot tell, because older ones are not loaded, no reply was measured or a compaction came since, the pane has the pop-up's own rows instead of the board's two: "Attached files" and "Tool calls and results".
- Messages that were undone count nowhere but in Session details, as today: not in the size, not as a compaction, not for Compact now.
- With a measurement there is one row more than on the board when it holds anything: "Kept free for auto-compact". The pop-up lists it too, and without it the two would not agree on what is free.
- For an engine without a measurement the parts are an estimate from the length of the loaded messages, with the app's own `estimateSessionContextBreakdown`. Session details says so. The total is the ring's number and the rows add up to it.
- Memory has a row only when a message carried recalled memory.
- A long chat loads its newest messages first. Until the rest is there, and without a measurement, the first row says "System, tools and earlier messages" and Messages says "2+".
- "Vector compacts on its own when the conversation nears the limit" is only said when that is so. Many models are compacted long before: very large ones at 180,000 tokens, ones with an input limit below that limit. With a measurement the engine says where that is; without one the pane works it out (`compactsAt` in `context.model.ts`, held to the engine's by a test). Under 80% it says "well before".
- After a compaction the pane shows the engine's estimate and says that it is one. Without a measurement the old number stays, with "The next reply shows the new size."; the ring shows the size of the summary's own request until then, as today, so the two differ for such an engine.
- A compaction that fails says so beside the button and to a screen reader. A model whose size is not known, a chat without usage and a very large context each have their own sentence.

## Left for later

- The pop-up's Compact now uses `command.trigger("session.compact")`, which can send twice and drops a request that failed. The pane runs the command itself and says both.
- `compactsAt` repeats `usable()` of `packages/engine/src/session/overflow.ts`, which the app cannot import. One function in a package both can read would be better.
- "This Mac" is worked out in two places (`where-chips.tsx`, `use-tree.ts`); it should be one.
- Not tried: a real engine, the desktop app.
