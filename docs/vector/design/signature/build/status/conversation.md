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

| Board | Region | Before | Now | Words | Result |
|---|---|---|---|---|---|
| Chat view=session | transcript above the finding card `383,88,977,404` | not measured | @TOP | same | **fail**, see 1 |
| Chat view=session | whole transcript `383,88,977,640` | 8.59% | @SES | finding card | **fail**, see 1 and 2 |
| Chat view=running | whole transcript `383,88,977,640` | 6.55% | @RUN | same | **fail**, see 1 |
| SessionTools | whole agent column `1182,44,338,856` | 24.45% | @ST | same | **fail**, see 1 and 3 |

1. A paragraph with `code` in it is 22 px high, on the board 23, so what stands below it is 1 px off. That is Markdown's (U45), left alone as asked.
2. The finding card inside the transcript is Vectorscope's (U27, U28). Without it the rows below stand higher.
3. The Shell row keeps its arrow, because it opens; the board draws none there.

Agents board (`AgentDashboard`): @AG

Boards and app side by side, narrow column: `conversation.jpg`.

**Switch off**, before and after, 1520 x 900: @OFF

## Open conflict: the smoke test

`smoke/session-timeline` was to pass unchanged in the new design. All its tests pass in today's look. In the new one, two do not, because the boards say otherwise, and I followed the boards:

- "preserves the timeline gap above the composer" expects 64 px; the board has 28.
- "renders seeded timeline in order": the whole way through the history, every row in order, passes. Its last lines expect an open Shell row to hide its command; the board keeps it (U13). Its first steps use today's Home card and message box, so they were left out for this run.

## Tests

`e2e/signature/conversation.spec.ts` (@N tests: each part, and first paint at 600, 900, 1300 and widths 407, 557, 707), `rows.test.ts`, `projection.test.ts`, `session-reviews-model.test.ts`, `message-part.test.ts`. With the "stands at the bottom" rule taken out, the six height tests fail.

## Review

A second agent read it: 12 findings, all fixed. Four could have shown something untrue: "re-checked" after a commit in between, a review missed because the engine listed it before it knew its state, a finished review gone after one failed read, and a number for a search that was cut short. @SECOND

## Left

- Queued and Checks-failed cards: a session holds no such facts yet, so nothing is drawn.
- Vectorscope opens on its Local reviews only once U27/U28 build it; until then the row opens the panel as it is.
- Edit with a real model, and a real review that ends while the engine restarts, were not tried.
