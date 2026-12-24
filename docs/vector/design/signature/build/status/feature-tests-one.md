# Feature tests, part one: memory, permission questions, repository trust, invitations

Ten features used as a person uses them, with the real engine, a scripted model on 127.0.0.1 and throwaway folders. What
is on disk and what goes to the model's server was read each time. The specs are in
`packages/app/e2e/acceptance/memory-trust/` and run in both designs:

```sh
cd packages/app
VECTOR_E2E_DESIGN=new bun run test:acceptance memory-trust --trace off
VECTOR_E2E_DESIGN=old bun run test:acceptance memory-trust --trace off
```

| Feature                                        | Spec                                                                                                                    |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| The Memory page                                | `memory-page.spec.ts`                                                                                                   |
| Learning                                       | `learning.spec.ts`                                                                                                      |
| About you                                      | `about-you.spec.ts`                                                                                                     |
| Documents in memory                            | `documents.spec.ts`                                                                                                     |
| The editor of the memory file                  | `memory-files.spec.ts`                                                                                                  |
| Export, import, erase and the desktop's backup | `memory-backup.spec.ts`                                                                                                 |
| The search model's download                    | `search-model.spec.ts`                                                                                                  |
| The question above the message box             | `permission-question.spec.ts`, `permission-rules.spec.ts`, `permission-signs.spec.ts`, `permission-full-access.spec.ts` |
| Trusting a repository                          | `repository-trust.spec.ts`                                                                                              |
| Invitations                                    | `guests.spec.ts`                                                                                                        |

## For the release notes

Permission questions

- "Allow always" saves the command exactly as it is written, except for a short list of commands that only read or print.
  Its tooltip says what is saved, for which repository or worktree, and what would still ask.
- A saved "Allow always" answers only a line written in plain words; one with a variable, a wildcard or a redirect asks
  again.
- A question takes an answer once it can be read, and says so when it was answered elsewhere.
- A question spells out hidden characters, names the folder a command runs in, and scrolls a long command inside itself.
- A phone allows only what it shows in full.
- A file that a rule names, such as `.env`, is saved by its name and only from a question about it alone.
- After a line that changes a terminal's shell, "Allow always" answers nothing typed into it.
- A read-only agent runs a command only when its options are written plainly.

Memory

- What is forgotten or erased is left out of earlier sessions, of their summaries and of later requests.
- The Memory page keeps what is being typed when a list changes, when the engine cannot be reached and when the page closes,
  and shows no entry it could not read.
- The memory file's editor waits for a save's answer before it closes, and never overwrites a file changed elsewhere unseen.
- A save of the memory file that was cut short is finished the next time the desktop app starts.
- An import says when a file is in another encoding, and the search model's download says why it failed.
- The search model's download sends nothing but the request for the file.

Trusting a repository

- After "Stop trusting", an open conversation no longer sends the instruction files the repository's settings name, nor
  memory the repository ships.

Conversations and invitations

- An invitation's link lists the repository it was made for.
- A conversation written by `vector export` can be imported again, also from a file written by an earlier version.
- The new design opens with Vector Local on.

## Known and left as it is

- The words of a forgotten entry stay on disk in sessions saved earlier; they are left out whenever a session is read.
- In a folder that takes no new file, a memory file is written over in place. A crash during that can leave part of the
  old text and part of the new.
- The memory file is not erased where it is a link into a folder that cannot be written.
- After a reload an invitation's page has no sign-in, and does not say that the link has to be opened again.
- An invitation ends when its command is stopped. It has no end date and no number of uses.
- The phone shows a command without the folder it runs in.
