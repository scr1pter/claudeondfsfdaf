# U45, second part: a message that cannot freeze the chat

**State:** built, tested, reviewed once and largely rebuilt after it; a second review is running. **Next step:** answer
that review.

The chat, tool output and today's app read Markdown in the window. Some texts take that seconds, minutes, or for ever
(80 characters of backticks after a `[` are enough), and nothing could stop it. Now, in both looks:

1. `markdown-guard.ts` lets text of an ordinary shape through at once.
2. Any other text is read in a worker first (`markdown-trial.ts`), which is stopped after two seconds.
   `markdown-limits.ts` holds what costs time after the parser: formulas, blocks, tags, styles and table spans.
3. Text that fails stays text, with its lines and spaces. While a text grows, the chat shows it as far as it was tried.
4. Code over 2,000 characters is coloured by the worker that already colours code while it streams
   (`marked-code.tsx`, `markdown-colours.ts`). That worker is replaced when one block takes it over four seconds.

Artifacts uses the same guard; its own copy is gone.

## Measured

In installed Chrome, a development build on a busy machine, a fresh page for old and for new code. Only the comparison
counts.

| Text | Before | After |
| --- | --- | --- |
| Answer of 9 KB while it streams, window's work, three runs | 3.1, 2.8, 2.2 s | 1.7, 1.4, 1.4 s |
| Answer of 80 KB while it streams | 4.5 s, longest stall 1.0 s | 3.4 s, longest stall 0.3 s |
| Finished answer of 60 KB, longest stall | 0.33 s | 0.21 s |
| 24 hostile texts, finished and growing, longest stall | seconds to never | 0.74 s; one of very dense code 2.1 s on a page just opened |
| A good long message beside hostile ones | never, or 17 s | under 2 s |

Five ordinary texts (16 KB, 60 KB, HTML, long code, 300 small blocks) give the same HTML as before, byte for byte.

The limits of the guard were found by trying: 38,500 random shapes in Node, each at the largest size let through, took
0.7 s at most to read.

## Tests

`chat-markdown.spec.ts` 20 of 20 (eight hostile texts, hostile code and a long ordinary answer, in both looks), unit
tests `markdown-{guard,trial,limits,colours,stream}.test.ts`.

## Defaults taken

- A message over 256 KB, or with more than 8 KB of formulas, 400 blocks of code or 400 HTML tags, shows as text. So does
  one with a style that is not on a short list.
- One block of code over 100 KB is not coloured, nor a message whose coloured words would come to 1.2 MB of HTML.
- Hostile code holds its own message as text for five seconds at most, then it is drawn without colours.
- If the worker cannot start, a long or unusual message shows as text. Ordinary ones do not need it.

## Known

- A large block in a message opened for the first time waits for the worker to load, so its message can stand as text a
  moment longer than before.
- Text of a megabyte is slow to draw even as text (about three seconds).
