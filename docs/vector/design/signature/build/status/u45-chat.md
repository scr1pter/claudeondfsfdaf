# U45, second part: a message that cannot freeze the chat

**State:** built, tested and reviewed three times; what the reviews found is fixed or listed below. **Next step:** none.

The chat, tool output and today's app read Markdown in the window. Some texts take that seconds, minutes, or for ever
(80 characters of backticks after a `[` are enough), and nothing could stop it. Now, in both looks:

1. `markdown-guard.ts` lets text of an ordinary shape through at once.
2. Any other text is read in a worker first (`markdown-trial.ts`), which is stopped after two seconds.
   There `markdown-limits.ts` also counts what costs time after the parser: formulas, blocks, tags, styles and table
   spans. It counts what the parser found, so HTML shown as code is no HTML.
3. Text that fails stays text, with its lines and spaces. While a text grows, the chat shows it as far as it was tried.
4. Code over 2,000 characters is coloured by the worker that already colours code while it streams
   (`marked-code.tsx`, `markdown-colours.ts`). That worker is replaced when one block takes it over four seconds.

Artifacts uses the same guard; its own copy is gone.

## Measured

In installed Chrome, a development build, one browser on a quiet machine, a fresh page for old and for new code. Only
the comparison counts. An earlier version of this table said streaming had become faster: part of that came from a
server that still gave out an old file.

| Text                                                       | Before                     | After                      |
| ---------------------------------------------------------- | -------------------------- | -------------------------- |
| Answer of 9 KB while it streams, window's work, three runs | 1.8, 1.6, 1.7 s            | 1.8, 1.6, 1.7 s            |
| Answer of 6.5 KB with many small blocks while it streams   | 2.9 s                      | 3.0 s                      |
| Long code while it streams                                 | 1.0 s                      | 1.1 s                      |
| Answer of 80 KB while it streams                           | 4.0 s, longest stall 0.9 s | 3.9 s, longest stall 0.6 s |
| 34 hostile texts, finished and growing, longest stall      | seconds to never           | 0.75 s                     |
| A good long message beside hostile ones                    | never, or 17 s             | about 2 s                  |
| A finished answer of 95 KB beside two that grow            |                            | 2.8 s                      |

Five ordinary texts (16 KB, 60 KB, HTML, long code, 300 small blocks) give the same HTML as before, byte for byte, and
the same picture, pixel for pixel.

The limits of the guard were found by trying random shapes in Node, each at the largest size let through: about 260,000 different
shapes. None hangs; with the last version of the guard the slowest of 68,511 took 0.6 s.

## Tests

`chat-markdown.spec.ts` 29 of 29 (eleven hostile texts, hostile code, HTML shown as code, late colours and a long ordinary answer), unit
tests `markdown-{guard,trial,limits,colours,stream}.test.ts`.

## Defaults taken

- A message over 256 KB, or with more than 8 KB of formulas, 400 blocks of code or 400 HTML tags, shows as text. So does
  one with a style that is not on a short list.
- One finished block of code over 100 KB is not coloured, nor a message whose coloured words would come to 1.2 MB of HTML.
- Hostile code holds its own message as text for five seconds at most, then it is drawn without colours. Good code that
  only waited behind it gets its colours when they are ready.
- If the worker cannot start, a long or unusual message shows as text. Ordinary ones do not need it.

## Known

- A large block in a message opened for the first time waits for the worker to load, so its message can stand as text a
  moment longer than before.
- Text of a megabyte is slow to draw even as text (about three seconds).

## The third review

Fixed, each with a test:

- A line separator (U+2028) behind a fence hid what follows from the guard: 87 characters took 5 s.
- A link's title or address could end its attribute and give the link a style of its own, also one that covers the window.
  This was there before the guard. Quotes and angle brackets in them are now escaped; what a reader sees is the same.
- A message that got its colours late asked again for the ones no worker could give, without an end. Such code is now
  remembered and drawn plain.
- Lines after a table (a quote, a rule, a heading) counted as its rows.
- Many short hostile texts went before a good long one. They now go last.
- Numbered steps from 10 up with code in them were tried first and stood raw for a moment. They are drawn at once.
- A message with more coloured code than the window can draw keeps the colours of its first 1.2 MB of HTML.
