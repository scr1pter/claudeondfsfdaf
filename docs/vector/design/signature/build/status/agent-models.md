# Ids that started over on 14 August 2026

Built by the session `agent-models`, on branch `agent-models`, on `redesign-batch-two` at a5c162d2e.

The time in an id keeps 36 bits and starts over every 795 days: last on 14 August 2026 at 11:19 UTC, next in October 2028. In a conversation that began before that day and goes on after it, a later message can have the lower id. U27 makes the new ids of a conversation sort last (`MessageID.after`, the app's `Identifier.next`). This page is the rest: every place that reads rows which are already stored.

**The rule**

- Messages of one conversation: the engine's own time (`time.created`, `time_created`), then the id. `MessageOrder` in core `session/message-order.ts`.
- Two ids and no time: `Identifier.compare` in core `id/id.ts`. It is right for ids made within 397 days of each other. It is not right for an id made by `MessageID.after`, which goes on from the conversation's newest one.
- Messages of two conversations: their times. An id says nothing about another conversation.

## Repaired

Each has a test with ids of July and December that failed before, except the terminal app's, whose function is new.

| Where                                                                                    | What was wrong                                                                                                                                   |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| core `share/archive.ts`                                                                  | A shared or exported conversation, and the parts of an answer written on that day, came out of order. One that ends at a message lost older ones |
| core `session/plan.ts`                                                                   | A plan written after an undone message stayed in view                                                                                            |
| engine `session/revert.ts`                                                               | An undo of a December message also removed everything from before 14 August at the next prompt                                                   |
| engine `session/session.ts`, `handlers/session.ts`                                       | A fork took the wrong messages. The check for work of a cloud agent before a fork or after an undo looked at the wrong side                      |
| engine `session/summary.ts`, `project/file-undo.ts`                                      | A pending undo counted the changed files of the wrong requests                                                                                   |
| engine `session/context-breakdown.ts`                                                    | After an undo the context view said the conversation was empty, or took an old summary for a new one                                             |
| engine `handlers/artifact.ts`                                                            | After an undo the list of artifacts hid what was made before it                                                                                  |
| engine `session/task-size.ts`                                                            | The requests of a conversation were put in the wrong order, so its size, the judge and its changed files were read from the wrong ones           |
| engine `session/code-review.ts`                                                          | The review after a task found nothing new to review                                                                                              |
| engine `session/codium-auto.ts`                                                          | The context was measured without the newest answer                                                                                               |
| engine `session/plan-message.ts`                                                         | A message was taken for the go-ahead of a plan although the person had written another one since                                                 |
| engine `session/compaction.ts`                                                           | In a fork, the turns a summary keeps word for word were the wrong ones                                                                           |
| engine `session/workflow.ts`                                                             | The tokens of helpers were compared with an id of the parent conversation, so they were not counted                                              |
| engine `task/manager.ts`                                                                 | Of more than 50 notes of a task, the newest were left out                                                                                        |
| desktop `scheduled-agents.ts`                                                            | An automation in an old conversation took the answer of July for its own                                                                         |
| terminal app `util/session.ts`, `routes/session/index.tsx`, `context/session-context.ts` | An undo that stopped at a message sent since August hid the answers of July, and the next undo found nothing                                     |

## Fine as it is

**By `seq`, never by id** (core and server): messages and their cursors, `after` and `before`, the inputs of a session, context epochs, events and their replay, undo in V2, what the runner sends to the model, the control plane's sync. The cursors of a terminal are byte positions.

**By a time column, the id only for equal times:** the lists of sessions (V2, engine, review runs, artifacts), background jobs and their recovery, credentials, shell and connect runs, the merged view of both engines, `MessageV2.page` with the cursors that share, the phone and the relay use.

**By a number that only counts up:** the memory database (`brain_*`), research items, `rowid` in the snapshot clean-up, GitHub's comment ids.

**Clean-ups by age:** saved tool output reads the time of the id (`Identifier.timestamp`), which is right within 397 days, and is kept 7 days. The others use a file's or a row's time.

**Requests that are open now:** permissions and questions are sorted by id only for a stable place in a list. All of them live in one run of the engine.

**Right since U27's ids:** the marks of a run (`since`) inside one conversation, `tool/task.ts`, `tool/task-structured.ts`, `session/skill-learn.ts`, `tool/computer.ts`, `cli/cmd/run/workflow.ts`, `cli/cmd/run/background-wait.ts`. They ask only for the newest message of a run, and that has the highest id again.

**The database:** the indexes of messages are (session, time, id) and (session, seq). One index orders by id: the parts of one message (message, id), see below. Tests with rows of July and December side by side: core `test/session-create.test.ts` (lists, pages and messages of V2), core `test/session/message-order.test.ts` (sharing), engine `test/session/message-order.test.ts` (pages, fork, undo).

## Left, with the reason

These matter only for a conversation from before 14 August that got messages between that day and U27's repair. Those messages keep their low ids.

- `session/message-v2.ts` (parts of a message by id), the app's undo and its artifact list: U27's files, reported to U27.
- `task-size.ts` 651 and 653: a request that a summary carried on is known by its id alone, because its message is no longer in view.

**October 2028:** the repairs above hold then too. Desktop `computer-grants.ts` keeps the highest id it has seen while the app runs, so an app left open over that hour asks for a restart.

## After the release

- `ProviderTransform.defaultEffort` (engine `provider/transform.ts`) says a Claude that nobody picked a level for does not think. Opus 5, Sonnet 5, Haiku 5.5, Fable 5 and later ones think by default. So on them, with no level picked, `agent/subagent-model.ts` answers a subagent's brief that asks for low, medium or high effort with "above your own (off)"; the agent can start it again without an effort.
