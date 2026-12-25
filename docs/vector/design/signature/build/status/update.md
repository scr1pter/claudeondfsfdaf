# The update a person makes: from 1.99.110 to this branch and back (U33)

Done on Linux with the published AppImage and the packed app of this branch, the ordinary app id and one data folder,
an ordinary user, and no network but this computer's own. The model server was a made-up one that answers. No account.

The old profile was made by hand in the published version: three repositories (one trusted, one not, one with nothing to
trust), six chats with edits (one renamed, one with Full access, one archived), an agent in its own copy, an unsent draft,
an automation, a memory entry, a day limit of $7, changed notifications and accessibility settings, an own
`vector.json`, and a browser tab with a cookie.

Not in the profile, because 1.99.110 has no control for them: a pinned chat, a theme and changed shortcuts. The archived
chat was archived in the data, for the same reason.

## Result

- **Lost: nothing.** Every item above is there after the first start, with the new design on and off. `vector.json` is
  the same file until a person changes something.
- **Asked again: one thing**, the context size of a model on a server of one's own (below). The trust answers are kept.
- **The way back works.** The published version starts on the folder the new one has used, with the new design on and
  off, and shows every chat, also the messages sent from the new version, and every setting. The new version
  writes no new top-level key to `vector.json`; a context size goes inside the model's entry, which the old version knows.

## Time of a start

Seconds from the launch, one start each, the packed app on this computer.

| | Window with words | Repository | Message box and draft | Chat |
|---|---|---|---|---|
| 1.99.110, its own folder | 2.4 | 5.7 | 7.2 | 7.6 |
| New, today's design, first start | 3.4 | 5.6 | 7.1 | 8.6 |
| New, today's design, second start | 3.8 | 6.2 | 7.9 | 9.5 |
| New, new design, first start | 3.3 | 5.3 | 6.9 | 8.3 |
| New, new design, second start | 3.3 | 5.3 | 7.8 | 8.7 |
| Back in 1.99.110 | 2.5 | 5.7 to 5.8 | 6.4 to 7.1 | 6.5 to 7.6 |

Bringing the data up to date is not to be seen: the first start is no slower than the second. The first words come about
one second later than before, and the chat about one second. Single starts differ by up to a second.

Pictures: `update/first-start-today.png`, `update/first-start-new-design.png`.

## What is different after the update

For the release notes.

- **Models on your own server:** Vector asks once for the model's context size before you can send it a message in a chat.
  Press "Set context size" under the message box. Automations you already have go on without it.
- **Browser:** a page that sets no background of its own is now white, as in other browsers. It was dark.
- **Changes:** the button in the header shows how many files have changed.
- **Tokens:** the count above a chat can be lower than before for the same chat.
- **Memory** has more pages: skills, what Vector knows about you, workflow insights, research and backup.
- **Settings** has new pages: Vector Local, GitHub, Vector Hands and Zero data retention.
- **OpenAI:** Settings offers the API key only. The sign-in with a ChatGPT plan was already switched off for every version;
  a person whose sign-in is still saved is told what to do instead (read in the code, not tried with an account).

With the new design on, also:

- All repositories and their chats are in one list on the left. There is no Home page.
- Archived chats: "View", then "Show archived".
- An agent's result is under "More", "Agent Dashboard".
- Trust is shown for the repository you are in, not for all.

## Found and repaired

- With "Larger click targets" on, the new design cut off the words in search fields, in switches with several choices,
  in the Agent and Editor switch and in the browser's address and tabs.
  Tests: `larger-targets.spec.ts`, `browser.spec.ts`.
- A browser that was open at the last start took the keyboard when the window came up, so the first words went into the
  address. It now leaves the keyboard alone until a person has pressed something. Test: `browser.spec.ts`.

## Not checked

macOS and Windows, a signed-in account, keys of real providers, and the updater itself: the new version was started on
the folder, not installed by the old one.
