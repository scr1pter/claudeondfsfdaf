# The conversation's parts nobody owned [FRAME]

Draft pull request #206, on U34B's branch. Boards: `Chat` (`view=session`, `view=running`) and the agent column of `SessionTools`. New design only.

**Built**

- **Running tools.** A row names its target while it runs ("Edit ai-review.ts … Editing") and the work line says the same ("Editing ai-review.ts"); "Thinking" shows only when no tool runs (`pages/session/running-tool.ts`). A tool the user stopped reads "Stopped by you", not as an error. Screen readers hear the start and the end of the work, not each tool.
- **Edited files.** Finished edits that follow each other are one card where they happened, one file or many; a file opens its diff in place, "Open diff" goes to Changes. The card at the end of a turn is left out when one card already names every file.
- **Reviews.** The row "Vectorscope review · 1 finding", the running card, and the divider "Vectorscope re-checked · no open findings".
- **Explored.** "1 search, 2 reads", in the board's order; children read "Searched … in … 6 results". No number when the search was cut short.
- **Standing still.** A short conversation with older messages not loaded yet stands at the bottom from the first paint; one with nothing older starts at the top. A failed read of older messages leaves it standing.

**How a review is known** (`features/vectorscope/session-reviews.ts`): from the engine's own list of local reviews, kept under the session that started them. The number of findings comes from the saved result, read through the same check the Vectorscope pages use; a result that does not pass it is never counted. "Re-checked" needs a second finished review of the same changes on the same commit, that read every file with an earlier finding and has none open. A run whose state the engine does not know is not drawn. The answer is asked for again every 4 seconds while one runs. The row opens Vectorscope through the panel's door; Vectorscope's own files are not touched.

## Gate (`signature-run`, 0.5% and exact words)

| Board             | Region                                             | Before       | Now   | Words        | Result                |
| ----------------- | -------------------------------------------------- | ------------ | ----- | ------------ | --------------------- |
| Chat view=session | transcript above the finding card `383,88,977,404` | not measured | 2.16% | same         | **fail**, see 1       |
| Chat view=session | whole transcript `383,88,977,640`                  | 8.59%        | 5.08% | finding card | **fail**, see 1 and 2 |
| Chat view=running | whole transcript `383,88,977,640`                  | 6.55%        | 2.33% | same         | **fail**, see 1       |
| SessionTools      | whole agent column `1182,44,338,856`               | 24.45%       | 5.61% | same         | **fail**, see 1 and 3 |

1. A paragraph with `code` in it is 22 px high, on the board 23, so what stands below it is 1 px off. That is Markdown's (U45), left alone as asked.
2. The finding card inside the transcript is Vectorscope's (U27, U28). Without it the rows below stand higher.
3. The Shell row keeps its arrow, because it opens; the board draws none there.

Agents board (`AgentDashboard`): not measured. The gate has no states for that board on this branch (it is U25's), and the board does not draw these rows.

Boards and app side by side, narrow column: `conversation.jpg`.

**Switch off**, before and after, 1520 x 900, against the newest `redesign-batch-two` with the same fake conversation: home (1 pixel), session, new session, editor: 0.00%. Terminal: 0.00% in 6 of 6 shots; the old code itself gives another scroll position in 1 shot of 6.

**Sidebar** 228, 383 and 460 wide, at window widths 1520 and 1100: nothing in the transcript sticks out or scrolls sideways.

**Button check** (`signature-controls`, Chat, the transcript): 55 controls, none dead by mouse. By keyboard it found the copy buttons dropping the focus: fixed, with a test. Two of its findings are Vectorscope's (Close and Dismiss of its panel leave the focus on nothing) and not fixed here. What it could not judge: repeated tabs, scrolling areas and plain text.

## Open conflict: the smoke test

`smoke/session-timeline` was to pass unchanged in the new design. All its tests pass in today's look. In the new one, two do not, because the boards say otherwise, and I followed the boards:

- "preserves the timeline gap above the composer" expects 64 px; the board has 28.
- "renders seeded timeline in order": the whole way through the history, every row in order, passes. Its last lines expect an open Shell row to hide its command; the board keeps it (U13). Its first steps use today's Home card and message box, so they were left out for this run.

## Tests

`e2e/signature/conversation.spec.ts` (24 tests: each part, and first paint at 600, 900, 1300 and widths 407, 557, 707), `rows.test.ts`, `projection.test.ts`, `session-reviews-model.test.ts`, `message-part.test.ts`. With the "stands at the bottom" rule taken out, the six height tests fail.

## Review

A second agent read it: 12 findings, all fixed. Four could have shown something untrue: "re-checked" after a commit in between, a review missed because the engine listed it before it knew its state, a finished review gone after one failed read, and a number for a search that was cut short. A second and third reading of the fixes found five more, fixed. Left from them: a rewound turn's review moves under the turn before it once a new message is sent, and the re-check divider can be missing (it is never drawn falsely).

A later reading of the last commits found nine more, all fixed. Two could have drawn something untrue: a review shown as running for ever once the engine stopped answering, or after it had ended without a readable result; and "re-checked" while an earlier result could not be read. The others: copying lost the caret, today's editor could move its reader (it now keeps the end in view only for its first three seconds), the waiting Rewind looked ready, a lost long review did not come back, a failed read ended the asking. The reading of those fixes found four in them, fixed too: a request that never answers now counts as a failed one after 30 seconds, and a failed answer about the agents no longer shows them as finished. A third reading found that such requests could stretch the five minutes to forty: the limit is time now, not a count.

## Left

- With the switch off, today's editor still jumps to its end when a message arrives, as before.

- Queued and Checks-failed cards: a session holds no such facts yet, so nothing is drawn.
- Vectorscope opens on its Local reviews only once U27/U28 build it; until then the row opens the panel as it is.
- Edit with a real model, and a real review that ends while the engine restarts, were not tried.
