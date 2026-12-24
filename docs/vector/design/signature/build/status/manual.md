# Manual asks

Claimed by Claude, cloud machine, 2026-12-24. Branch `manual-asks`, started from `redesign-batch-four`. Built; waiting for
the lead to merge.

**The owner's decision:** the message box said "Ask before editing files or running commands" while nothing asked. Now
Manual asks, in both designs.

**Line for the release notes:** Manual is the mode a new conversation starts in, so from this version on Vector asks
before it edits a file or runs a command, until you choose Full access or Always allow. Conversations started from your
phone ask before edits and commands too.

## What was built

The rule is in one file, `packages/engine/src/session/manual.ts`; its first comment holds the design. In short:

- **Where the mode is.** One mark in the conversation's metadata, `vector.mode`: the mode, and the hash of the window's
  key. It is in the database, so it survives a reload and a restart and reaches every window. No mark means that nobody
  sent from a message box: automations, `vector run`, the terminal agent, the SDK, reviews, old conversations. They run as
  before.
- **When it is read.** At every question, from the database. A change counts from the next edit or command, also mid-turn.
- **Helpers** follow the conversation they work for, and a mode chosen in a helper's own view is set there: the latest
  choice in the family wins, also over a mark a helper may still have of its own. A fork copies the mark. Vector's own runs
  (`internal`) have none. A planning step keeps the Plan rules as its last word.
- **A conversation a paired phone starts** has no window. The desktop starts it in Manual with nobody's key before the phone
  hears of it, and sees to that again before every message it lets through; the first window that says a mode takes it
  over. If the engine cannot start it in Manual, the conversation is deleted and the phone says so. A conversation from
  before, in which work already ran without a mode, goes on as it did.
- **When the mode cannot be read** (the database fails), the edit or the command asks, as in Manual.
- **Who sets it.** Only `POST /session/:id/mode`, for the server's owner. Manual can be loosened only with the key of the
  window that set it. Every other write of the metadata (PATCH, create, replay, a plugin) leaves the mark as it is; that is
  enforced where events are stored (`packages/core/src/session/mode.ts`).
- **The window** tells the engine before every message it sends, whatever it believes the engine holds, and at once when
  the person picks a mode in a conversation, whether or not it has one or something works in it. If the engine does not
  take it within 10 seconds, nothing is sent, the text stays and the box keeps its old mode.
- **The box says what holds in the engine.** From a pick until the engine's answer it shows the old mode with a busy mark
  ("Switching to Manual…"); the app itself stops answering questions at once. While something works in a conversation that
  has no mode (an automation), it says Full access. Until the conversation, or what the engine can do, is read, it shows
  the busy mark too ("Checking the mode…").

| File | What it holds |
| --- | --- |
| `packages/schema/src/permission-mode.ts` | The mark, and how a mode is found from a conversation and those above it |
| `packages/core/src/session/mode.ts` | Reading it from the database, and keeping other writers off it |
| `packages/engine/src/session/manual.ts` | The rule, and setting the mode |
| `packages/engine/src/session/tools.ts`, `prompt.ts` | One call each, where a tool's question and a slash command's shell line are asked |
| `packages/app/src/context/permission-mode.ts`, `permission.tsx` | The window's key, and telling the engine |

## Decisions

1. **Every command asks**, `ls` and `cd` too. "Always allow" works as before: a command's pattern, or every edit in the
   folder, until Vector quits.
2. **The person's own words win.** An allow in their own global settings file and an answered "Always allow" are honoured.
   An allow from Vector's defaults, a repository or the session becomes a question; a deny or an ask stays. Agent files in
   the global folder and `VECTOR_PERMISSION` do not count as their own words.
3. **Tools from plugins and MCP servers ask too**, because Vector cannot see what they do. Only a tool that a server in the
   person's own settings, or one they added in Connections, marks as read-only does not.
4. **If the person's own settings allow every edit and command,** the box shows Full access and Manual cannot be chosen;
   its row says why.
5. **An engine that does not know the mode** (an older server, or one where this person is a guest): the message is sent,
   and Manual says "Ask only where your permission settings say so". This was the smaller change; refusing to send would
   have locked people out of older servers. Only a 404, or an answer that does not name the mode, means that. After any
   other failure nobody knows: the window asks the engine again every 10 seconds, and nothing is sent in Manual until it
   has answered. The same sentence stands where the person's own settings allow some edits or commands.
6. **Another window or computer cannot loosen Manual.** It gets a message that says so. This is the price of the key that
   keeps agents and other programs out: any of them may hold the server's password.
7. **The V2 runner** refuses edits and commands in a conversation that is in Manual instead of asking, because no window
   shows its questions yet. Swarms and automations have no mode, so nothing changes for them. One case does change: an
   automation, or a teammate's message to a parallel agent, that goes on in a conversation a person has used in Manual.
   Its edits and commands are refused there until the person chooses Full access; it does not hang. `vector run
   --continue` into such a conversation declines what Manual asks unless it has `--auto`, as it does with any question.
8. **The edit question shows the diff,** and a shell command that writes a file shows the command. Before, the question
   named only the file.
9. **"Always allow" covers what the person saw, and no more.** In Manual a line that may run something the scan does not
   see (`packages/engine/src/tool/shell/uncertain.ts`), and a key or a line typed to a program that is not the shell, are
   approved only as written. A link counts as the file it leads to as well. A repository's tool named after an edit or a
   command has a permission of its own (`custom:edit`). A program that a repository's settings name as the shell is not
   used in Manual, as the question shows only the command: this computer's shell of that name runs it.
10. **The command question shows the whole command** and the folder it runs in, where that is not the conversation's.
    Before, it showed only the parts the rules match.
11. **Plan mode in today's design** still saves its own plan file unasked. Its commands ask where the conversation is in
    Manual; its other edits were and are refused.
12. **The tour's first stop** says the board's words again: "By default, Vector asks before changing files."
13. **Full access also answers a question from before a reload.** Such a question was hidden and answered by nobody, so
    the conversation stood still. It was there before; with more questions it would have been met more often. An answer
    that does not reach the engine is given again three times; then the question is shown.
14. **Today's design takes the message box away while a question waits,** as before. There the mode is changed with the
    command "Auto-accept permissions" (Ctrl or ⌘, Shift, A) or after the answer. The new design keeps the box.
15. **Everything the agent types into a terminal asks,** on every system: a line, text without Enter, a single key, and
    Enter alone. Vector does not guess whether something runs yet. A line it types in two parts so asks twice, the second
    time as a whole. Reading, waiting, closing and ctrl-c, which only stops a program, ask nothing, and neither does
    opening a terminal with no command. "Always allow" there covers what the question shows, not the whole terminal.

16. **One set of settings for each window, and every window hears of a choice.** The pages of a window share this
    computer's own Full access settings, so none can save an older copy over them. A choice made before the desktop has
    read them from the disk is put on top of them. Another window hears of it at once: with an engine that knows no
    modes it would else have answered a question of a conversation that was set to Manual here. The latest choice counts
    in all of them, and Manual where two are made in the same moment. A window that opens later asks the others for it.
    A choice on its way stays when its page goes. Full access that reaches the engine late, after Manual was chosen in
    another window, gives way to it, whether it was a pick or came with a message.
17. **A queued message goes out only in a conversation that has a mode.** Send now, Retry and Resume tell the engine the
    mode first; one that goes out by itself does so where the conversation has none yet. `run-starters.test.ts` lists
    every route and every button that starts work, and fails for a new one until somebody has decided about it.
18. **The window reads the mode again before it answers a question by itself.** Another window or computer may have chosen
    Manual while this one had no connection. If the engine does not say it, the question is the person's.
19. **A first message goes in the mode the box showed when it was sent,** also when the folder gets Full access while the
    worktree for it is still being made, or has it in stored settings the window has not read yet.
20. **A mode picked while words wait is in the engine before they go.** A message can wait for its last answers, and a
    queued one goes by itself. Both now wait for a mode on its way, so neither starts while the box says "Switching to
    Manual".

Not changed: a line the person runs with `!`, formatters after an allowed edit, start scripts of worktrees, commands that
already run in the background, agents of other makers started from Host locally, and the language server a repository's
settings name, which starts when one of its files is read. A program that holds the server's
password cannot loosen Manual, but it can still answer a single question, as it could before.

Known, and left as it is:

- A permission setting that goes from allow to ask while a turn runs counts from the next question in a conversation in
  Manual, and elsewhere from the next message. Where the person's own settings allow everything, the box says Full access
  and the conversation has no mark, so there it is the next message too.
- An answered "Always allow" for `git status` also covers a bare repository inside the folder whose own settings name a
  program (`core.fsmonitor`). For the later list: limit it to the conversation's own repository.
- An idle conversation nobody chose a mode for says Manual, since a message from its box asks. If the engine does not take
  a pick of Manual there, the person hears so and the box still says Manual. Work that something else starts there (the
  terminal app, an automation) then asks nothing, and the box says Full access while it goes on. A page opened during
  such work can say Manual for up to half a second.
- A message typed while such work goes on there, with the box at Full access, goes out in Manual: Full access was never
  chosen, the box only said how that work runs. From then on the box says Manual, and that work asks as well, from its
  next edit or command. Whoever wants neither picks Full access first.
- A conversation deleted while a step still streams: the step ends on its own.
- A saved copy of a conversation (export and import) has no mode.
- Whoever holds the server's password can write the person's global settings, and so allow everything.
- In today's design nothing in the window shows that a conversation of another repository waits for an answer.
- A rule for one agent in the person's own settings counts in the engine, but the box does not name it.
- A step of a race asks for each of its copies; one "Allow once" answers one of them. The judge asks too, also for
  commands that only read, such as `git status`; it has no tool that edits.

## A person must try

- A new conversation in Manual with a real model: an edit shows its diff, a command shows itself, and Always allow makes
  the rest of the work bearable.
- Full access while a question waits: it is answered and the work goes on. Back to Manual while it works: the next edit
  asks.
- Close the window while a question waits, wait, and open it again: the question is there.
- A paired phone starts a turn in a Manual conversation: the question comes to the computer and to the phone.
- A plan approved in Manual asks at each edit, its helpers too; one approved in Full access asks nothing.
- The desktop app with a second, older server in the sidebar: the Mode menu there says that only the settings ask.
