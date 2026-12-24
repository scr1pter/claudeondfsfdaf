# Slow clicks (24 December)

The order: find what makes a click slow in a production build, and repair what takes more than 100 ms.

**Next step:** none. What is left, and why, is in the last section.

## What was slow

Chrome keeps one shared list of all that any `:has()` rule can change. When the answer of one changes on an element,
everything under that element that is on the list is styled again. Three things made that the whole page:

1. **Rules that ask a wide element** (`html`, `body`, the app's root, the session's route or split, the conversation) and
   then dress something in it, such as `html:has([data-vxs="dialog-frame"]) [data-vxs="menu"]`. One is enough. Only a child
   asked for (`:has(> …)`) is no cheaper. Several count only once their dialog was drawn, so the app got slower with use.
2. **A rule that ends in a star after a `:has()`** puts every element on the list.
3. **A size that is inherited from `html`** (`--vxs-toast-left`, the sidebar's width): each change styles every element.

The other `:has()` rules, about a hundred, are cheap: they ask the element itself, its neighbour or a small part.

## Repaired

Rules now ask a neighbour (`[data-component="dialog-overlay"]:has(+ …)`, `… ~ …`), the element itself, or an attribute set
where the state is known: `data-over-dialog` on menus and popovers, `data-vxs-pane` on the side panel, `data-vxs-tabbed`
on the stage, `data-vxs-spoken-for` on the Thinking row, `data-beside` on an agent's page, `data-other-open` on the model
chip. The sidebar's width stands on the few parts that read it (`frame/stage-left.ts`).

`src/signature/wide-rules.test.ts` reads every sheet of the new design and fails on a rule of the first two kinds. It
found nine more in what other units joined during the day, which are repaired too.

A second reading of these repairs found five cases that were no longer right (a bar that comes late over Settings, a
Browser pane that fails, a strip of tabs without a tab, the tooltips of Back and Forward, the lit model chip). They are
repaired, four of them with a test that fails on the build before.

The year's map in Usage made two date formatters for each of its 365 squares, 46 ms of the click on the Codium ring; it
makes two in all.

No sheet of today's design was changed, and none of its rules was a cause. One shared part of `session-ui` gives the mode's
name in Changes a name of its own, in the new design only.

## The numbers

Production build, a session of 110 turns with Changes open (1,770 elements), the processor slowed 4 times. "Restyled" is
the number of elements styled again, "longest" the longest time in which nothing else could happen. Milliseconds move by
a fifth from run to run; the counts do not.

| Action                       | Restyled, before | after | Longest, before | after  |
| ---------------------------- | ---------------- | ----- | --------------- | ------ |
| Open the mode menu           | 1,834            | 267   | 646 ms          | 123 ms |
| Open the session's … menu    | 3,690            | 1,240 | 896 ms          | 369 ms |
| A tool row comes in          | 1,916            | 210   | 704 ms          | 307 ms |
| Hide the sidebar             | 2,438            | 107   | 1,078 ms        | 207 ms |
| Open Settings                | 16,287           | 1,764 | 701 ms          | 578 ms |
| Open Help                    | 3,240            | 1,010 | 1,041 ms        | 411 ms |
| Open Panels                  | 3,434            | 1,257 | 1,269 ms        | 477 ms |
| Close Changes                | 776              | 101   | 379 ms          | 117 ms |
| Type one letter              | 18               | 12    | 25 ms           | 21 ms  |
| The pointer on a sidebar row | 86               | 79    | 33 ms           | 40 ms  |
| A piece of the answer        | 48               | 36    | 42 ms           | 24 ms  |

The middle of five tries for the first three rows and the last three, of three for the others. "Before" is the state before
any repair for the first three and the last three (that morning's shared branch), and the shared branch of 17:46 UTC for
the others, because the full-screen Settings came with it.

Settings opens in many steps, so its longest one says little. Opened again, all its styling took 5,186 and 6,646 ms; it
takes 896 and 817 ms.

### From the press to the next picture

Every button of a session, pressed in both builds; the middle of three tries. The limit, 100 ms, is for a computer that is
not slowed.

| Button                    | Slowed 4 times, before | after    | Not slowed, before | after  |
| ------------------------- | ---------------------- | -------- | ------------------ | ------ |
| Editor                    | 11,149 ms              | 2,979 ms | 1,121 ms           | 364 ms |
| Model                     | 1,848 ms               | 282 ms   | 160 ms             | 58 ms  |
| Toggle review             | 1,188 ms               | 564 ms   | 125 ms             | 75 ms  |
| Help                      | 1,067 ms               | 273 ms   | 132 ms             | –      |
| Close the Changes tab     | 1,027 ms               | 212 ms   | 82 ms              | 52 ms  |
| Hide sidebar              | 920 ms                 | 268 ms   | 114 ms             | 33 ms  |
| Panels                    | 865 ms                 | 414 ms   | 163 ms             | 82 ms  |
| A file's name in the chat | 776 ms                 | –        | 123 ms             | –      |
| Settings                  | 726 ms                 | 594 ms   | 97 ms              | –      |
| Back                      | 696 ms                 | 742 ms   | 94 ms              | 81 ms  |
| Close panel               | 672 ms                 | 206 ms   | 104 ms             | 38 ms  |
| Branch                    | 667 ms                 | 136 ms   | 89 ms              | 36 ms  |
| This computer             | 544 ms                 | 121 ms   | 93 ms              | 35 ms  |
| "6 files changed"         | 502 ms                 | 143 ms   | 71 ms              | 30 ms  |
| A file in Changes (first) | 450 ms                 | 80 ms    | 78 ms              | 29 ms  |
| Status                    | 442 ms                 | 111 ms   | 69 ms              | 20 ms  |
| Terminal                  | 440 ms                 | 74 ms    | 75 ms              | 15 ms  |
| Repository                | 423 ms                 | 104 ms   | 107 ms             | 43 ms  |
| Session usage             | –                      | 1,086 ms | –                  | 200 ms |
| Codium, the ring          | –                      | 659 ms   | –                  | 153 ms |
| … of the session          | –                      | 399 ms   | –                  | 88 ms  |
| Mode, Speed, Effort       | –                      | 168 ms   | –                  | 47 ms  |

"–" was not reached in that run: the list of buttons is read once, and one that has gone by then is passed over. In the row
of three buttons the slowest counts. Toggle review not slowed: five tries on the last build, 119 ms in the run before.

## Pictures

The same board states in both packed builds, before any repair and now. Settings-General, Settings-Models,
Settings-Account: 20 of 20 the same to the pixel. With the repairs alone, before other units' work of the day joined:
Codium 6 of 6, More 15 of 15, Changes 6 of 6 the same, and Chat 12 of 15; the other three differ by 4 to 9 pixels at the
edges of letters. Now Search, Codium, Changes, More, Chat and Research also show what the others changed: "New session" for
"New task", a finding's card in the chat, the ring on a dialog's first field, a cloud at the message box, a narrower gap
in the work line, the word Preview painted a pixel lower with the same place and size in the page. I found nothing else in
the states looked at. Codium's "morning" state was not compared the second time: its click did not land in the build from
before.

## Left

Over 100 ms on a computer that is not slowed, all three because of what they show, not because of a rule:

- **Editor**, 364 ms: it loads the editor.
- **Session usage**, about 200 ms: it builds its pane, and the conversation beside it gets narrower, so
  `pages/session/timeline/message-timeline.tsx` measures its rows again, about 100 ms in a
  processor profile. That file is today's design's too.
- **The Codium ring**, about 150 ms: it draws the whole usage page with the year's map.

Found and not changed:

- The library of menus (Kobalte) sets `pointer-events: none` on the body while a menu holds the page, which every element
  inherits: 650 to 730 elements for each such menu.
- The hidden icon sheets of `packages/ui/src/components/icon.tsx` (134 drawings) are marked by each such menu too.
- Two wide rules of the memory screens, which belong to another unit. `screens/brain/in-session.css`, the consent question:
  ask the overlay instead, `[data-component="dialog-overlay"]:has(+ [data-dialog-layer] [data-brain-session="consent"])`.
  `screens/brain/brain.css`, the guard: an attribute set where the guard shows. Both stand in `KNOWN` in
  `wide-rules.test.ts`; take them out there when they go.
