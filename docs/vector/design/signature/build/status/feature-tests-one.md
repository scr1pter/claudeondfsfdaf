# Feature tests, part one: memory, permission questions, repository trust

Nine features used as a person uses them, with the real engine, a scripted model on 127.0.0.1 and throwaway folders. What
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
- A rule about a folder outside the repository counts for whatever a command line names there: in any command, option or
  variable, by a wildcard, by a list in braces, or through a link. `"~/private": "deny"` counts for all that is in the
  folder, for every tool that opens files.
- Where only running the line would show which folder it means, a conversation asks about the line as it is written, and
  an agent in its own workspace does not run it. This holds only where there is a rule about a folder.

Memory

- What is forgotten or erased is left out of earlier sessions, of their summaries and of later requests.
- The Memory page keeps what is being typed when a list changes, when the engine cannot be reached and when the page closes,
  and shows no entry it could not read.
- The memory file's editor waits for a save's answer before it closes, and never overwrites a file changed elsewhere unseen.
- A save of the memory file that was cut short is finished the next time the desktop app starts.
- An import says when a file is in another encoding, and the search model's download says why it failed.
- The search model's download sends nothing but the request for the file.
- The menu beside a document (Reindex, Replace, Forget) opens in front of Settings in the design in use today; it lay behind
  the page.

Trusting a repository

- After "Stop trusting", an open conversation no longer sends the instruction files the repository's settings name, nor
  memory the repository ships.
- After "Stop trusting", the keyboard is on the button that took its place.

Conversations

- A conversation written by `vector export` can be imported again, also from a file written by an earlier version.
- The new design opens with Vector Local on.

## Known and left as it is

- The words of a forgotten entry stay on disk in sessions saved earlier; they are left out whenever a session is read.
- In a folder that takes no new file, a memory file is written over in place. A crash during that can leave part of the
  old text and part of the new.
- The memory file is not erased where it is a link into a folder that cannot be written.
- The phone shows a command without the folder it runs in.
- Rules about folders hold what a command line names. What a program opens by its own code is held only by Vector Local's
  sandbox.

## Vector takes no guests

- `vector invite` prints one line and ends with exit code 1. No server is started.
- A server reads `VECTOR_SERVER_USERNAME` and `VECTOR_SERVER_PASSWORD` only. With `VECTOR_SERVER_GUEST_PASSWORD` set and
  no owner's password, `serve`, `web`, `acp` and the terminal app's `--port` refuse to listen; beside the owner's password
  the variable is ignored and named once.
- The header `x-vector-guest-request` and the marks in `FreeModelGuests` stay. Older conversations carry them and other
  parts of Vector send them, and they only take away.

What can go after the release, because nobody signs in as a guest:

- `RequestPrincipal`'s `kind: "guest"` with its workspaces, directories and sessions, in `packages/protocol`,
  `packages/server` and `packages/engine`; the guest fields of `ServerAuth.Info`, `identity`, `principal` and the guest
  branch of `isOwnerOnlyRoute`, in both `auth.ts`.
- The `kind === "guest"` branches in the workspace routing and in the handlers for sessions, locations, providers,
  permissions, projects, config, teams and experimental routes. What a marked request gets (`RequestOwner.forwarded`,
  `ServerAuth.refusedRequest`) is separate and stays.
- The tests that hand a guest to `ServerAuth.Config.configLayer` or to a handler, once those branches are gone.
- In the app, what the owner's routes answering 401 or 403 shows: `guest()` in `use-local.ts`, `use-egress-log.ts`,
  `use-zdr.ts`, `use-research-run.ts` and `use-research-report.ts`, `Access` in `use-artifacts.ts`,
  `computer.availability.guest`, `projectTrustHostDecides`, `guestSubagentLimits`, and the user name `guest` in
  `hostLocallyRefusal`, which an older server may still use.
- The words `guest` in memory holds and in Deep research's report stay as long as older conversations do.
