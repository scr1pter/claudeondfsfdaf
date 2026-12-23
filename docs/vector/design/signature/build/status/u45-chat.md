# U45, second part: a message that cannot freeze the chat

**State:** built and tested; a second agent is reviewing it. **Next step:** fix what the review finds.

The chat, tool output and today's app read Markdown in the window. Some texts take that seconds or minutes (3 KB of
`[a](` take five seconds; a list of 256 KB about a minute), and nothing could stop it. Now, in both looks:

1. `markdown-guard.ts` lets ordinary text through at once. It counts marks for each paragraph, in one pass.
2. Any other text is read in a worker first (`markdown-trial.ts`). It gets one second, and must need less than 0.4.
   `markdown-limits.ts` holds what costs time after the parser: formulas, blocks, tags and styles.
3. Text that fails stays text, with its lines and spaces. While a text grows, the chat shows it as far as it was tried.
4. A long finished text that passes is drawn in pieces, so that a worker colours its code and not the window.

Artifacts uses the same guard; its own copy is gone.

## Measured

Old and new code in turn on one page, in a development build on a busy machine, so only the comparison counts.

| Text | Before | After |
| --- | --- | --- |
| Answer of 11 KB while it streams, window's work, three runs | 5.5, 6.8, 7.9 s | 6.4, 6.6, 7.1 s |
| Answer of 80 KB while it streams, one run | 12.5 s | 7.0 s |
| Finished answer of 100 KB, longest stall | 1.0 and 1.4 s | 0.23 and 0.25 s |
| `[a](` 3,000 times, longest stall | not run here (5 s for a quarter of it) | 0.11 s |

- Ordinary answers give the same HTML, byte for byte, streaming and finished.
- Long answers drawn in pieces: four texts in both layouts, no pixel differs.

## Tests

`chat-markdown.spec.ts` 12 of 12 (five hostile texts and a long ordinary one, in both looks), `artifacts.spec.ts`,
unit tests `markdown-{guard,trial,limits,stream,code-state}.test.ts`.

## Defaults taken

- A message over 256 KB, or with more than 8 KB of formulas, 400 blocks of code or 400 HTML tags, shows as text.
- One block of code over 100 KB is not coloured.
- If the worker cannot start, a long or unusual message shows as text. Ordinary ones do not need it.
