# What the release notes of v2 must say

A working list, kept by the lead while units are joined. The wording is the owner's. Every line is something a person will notice who comes from the last published version. Lines marked (both) also hold with the new design switched off.

## New

- The new design. Settings opens as its own full screen, without the sidebar; Back and Escape return to where you were. Escape closes every full page.
- Manual really asks before every edit and every command, and new conversations start in Manual. Full access, Plan and automations work as before. (both)
- "Allow always" saves exactly what the question shows, except for a short list of commands that only read or print. A command from that list asks again as soon as it leads outside the folder or to a file with secrets. (both)
- A saved "Allow always" answers only a line written in plain words: one with a variable, a wildcard or a redirect asks again, and so does every line typed into a terminal after one that changed its shell. (both)
- A permission question shows the whole command with hidden characters spelled out and the folder it runs in, takes an answer only once it can be read, and says when it was answered elsewhere. A file a rule names, such as `.env`, is allowed only from a question about it alone. (both)
- A phone allows only what it shows in full, and a read-only agent runs a command only when its options are written plainly. (both)
- In Manual every write to a terminal asks; "Always allow" there covers only what the question shows, until Vector quits. (both)
- Conversations started from your phone ask before edits and commands too, until you choose otherwise on this computer. (both)
- Vector Hands: `/hands` lets Vector use this computer, after you agree once and with a question for each app. Typing `/computer` still works.
- Plan is a document you can edit, comment on and approve; words without an agent are about the plan until it is approved or discarded. Approving runs it on your own agent. A message from a phone never starts a plan.
- Artifacts: every file and page Vector made, in one place.
- What fills the context, at the ring beside the message box; what left this computer, with Vector Local; a failed command can be sent to Vector; elements can be picked in Preview; one edit can be undone. (both)
- Quick tour, Getting started, Help and feedback. The Help assistant works only with an engine that reports zero data retention.
- Closing the last window keeps running agents going, and a session that waits for an answer keeps Vector open. Quit asks first when something would stop. (both)
- "Waiting for you" in the header when a session waits for an answer; a turn that waits for a busy model server says so.
- A right click or the menu key opens the menu of a session, a repository or a server in the sidebar.
- In Vectorscope, "Ask the agent" shows the message before it goes to your task.
- Notifications can be cleared and marked unread.
- New session has one name and one shortcut, Ctrl+N or Cmd+N, in the search box, in Settings and in the menu.
- Repositories in the sidebar can be dragged, or moved with Ctrl or Cmd, Shift and the arrow keys, while they are sorted by hand.
- "Ask the agent" on a finding in a chat puts it into the message box, and you send it.
- The model list names the cheapest plan each Codium model is in, for example "Plus and up".
- Inspect shows a page in light while Vector stays dark, and lists the server's output beside the page's own.
- A dev server that Vector started can be restarted from the address bar's menu.
- A session that waits to open a site says which one in the sidebar.

## Works differently

- Every list that offers a model which may train on your prompts says so beside it. (both)
- A push from Vector goes only to the repository and branch its dialog names. (both)
- With zero data retention on, or while its state cannot be read, a cloud computer can be watched, not driven, and nothing is sent to help, automations or a new cloud job without that being known first. (both)
- A cloud job is refused while the chat's engine has Vector Local on or cannot be read. (both)
- A message goes to the server and session it was written for, once. One that could not be sent comes back into its message box. (both)
- A pull request made from an agent's work is one commit with exactly the reviewed files; the repository's commit hooks do not run for it. (both)
- Merging an agent's work asks again when the target branch moved, and refuses folders that have become links. Merged work cannot be discarded. (both)
- While one action on an agent's work runs, every other one waits. (both)
- Where another branch is checked out than the one an agent started from, the first Merge names both branches and waits for a second press. The same goes for approved parts and coordinated runs. (both)
- An agent whose work was merged while its folder was kept can be removed later.
- A turn that changed one file can be reviewed and rewound from its row.
- Vector also asks before a command that names a key, certificate or password file, not only .env. (both)
- Buttons that delete or stop need a second, real press. (both)
- Automations follow this computer's time zone. A one-time run that was paused past its time needs "Run now". (both)
- Terminals keep running when settings change; a paste cannot end the terminal's paste mode. (both)
- Pages that open by themselves no longer take the keyboard. (both)
- Editing a server no longer makes it the current one. (both)
- A spend limit written with a comma ("0,50") is refused; it used to be read as 50. (both)
- Drafts remember "New worktree". (both)
- Files that are not text are read-only in the editor; a byte order mark is kept. (both)
- Very slow or hostile Markdown stays plain text. (both)
- A question that Vector had to ask again is listed once when a chat is shared. (both)
- The consent to share future sessions automatically can be taken back in the Share dialog. Copies that are public already stay until you remove them. (both)
- The dot of the status button shows the true state. (both)
- Imported sign-ins: sites always ask before Vector uses them; a site set to Ask or Blocked holds at once, also in running work. Cookies of the built-in browser are encrypted on disk. (both)
- A paired phone names the kind of question about Vector Hands, and shows no text from the screen. (both)
- Vector Hands asks before it sends, buys or deletes something, in every language Vector is offered in, and refuses a Windows app whose name it cannot read. Stop ends the whole task: nothing goes on until you write again. A phone can only say no to such a question. (both)
- Vector Hands also asks when it cannot tell what a press does in an app that can send. Resume cannot be pressed for a moment after it takes the place of Take over, so a click meant for Take over never gives the computer back. (both)
- Undo keeps what changed since: a file that was edited after the undo stays as it is and is named, and "Use the old version" brings back one file at a time. (both)
- Files that hold secrets (.env, keys) are asked about on every way to a model, also through links, prompt and skill files, commands of a repository, connected tools and the autocomplete of the editor. Reviews leave them out. (both)
- Launched agents and automations ask before they read keys, certificates and other credential files too, not only `.env` files. (both)
- The output of a failed command goes to Vector with its passwords and keys hidden. (both)
- What you pick in Preview goes to Vector with its passwords and keys hidden more strictly, and picking never touches the page's zoom. (both)
- The terminal app no longer adds selected text from files that may hold secrets. (both)
- An answer in HTML stays inside its message. (both)
- The message box keeps the words while the engine cannot say whether zero data retention is on. (both)
- A memory file that changed on disk is not overwritten: Vector shows the conflict. Replacing a playbook you edited asks first. (both)
- A list of what left this computer stands on the Zero data retention page too. (both)
- Notices come one at a time, clear of the message box, and closing one gives the keyboard back.
- The code editor keeps every line's own line end, also in files that mix them. A notice about a failed save shows at once. (both)
- Reverting a message by keyboard no longer sends it again when Enter is pressed twice.
- UI scaling is one value for the whole app and holds after a restart.
- Getting started no longer opens by itself; the "Get set up" card leads to it on the first start.
- The first press opens a two-step button, a held key or a double click never confirms it. (both)
- Quit, Restart and a downloaded update ask first while an agent works, also one in Vector's terminal. (both)
- A push stops, and says why, when Git could not stage or commit, and asks for a branch while the repository is on none. (both)
- A corrected commit message is the one that is committed, and Cancel while it is checked commits nothing. (both)
- Undo during a running turn holds the queue until you press Resume, and words you had not sent stay. (both)
- Stop, an undo and discarding a plan also take back a message that has not gone out yet, whatever it waits for. It stays in its box, and a queued one stays in the queue. (both)
- A message sent while its picture or file is still being added waits for it. When the file cannot be added, the message stays in its box and Vector says so. (both)
- Changing the effort of a chat that is still loading no longer moves it to another model. (both)
- The workflow form keeps what you typed until the workflow runs. (both)
- Making room for new sessions never drops words you had not sent. (both)
- A shared link to one message opens at that message, and a fork opens on its chat's server. (both)
- Escape stops an inline edit and keeps its words. (both)
- In Manual, a program that the repository names as its shell never runs what you allow. (both)
- Vector no longer starts programs that only a repository's own Git settings name when it reads the repository, until you trust it; your own Git settings, such as Git LFS, work as before. (both)
- What you do with a finding of a review stays: "Don't flag this again" can be undone after a restart, and a finding goes to the conversation it was meant for, once. (both)
- Escape no longer throws away words you changed in Brain.

## Faster or repaired

- Start with many repositories; the start no longer keeps the computer busy while it waits for the engine. (both)
- The saved layout survives a restart. (both)
- Deleting the server of the open chat no longer freezes the window. (both)
- Long chats scroll faster, and no text can freeze the chat. (both)
- The message box is no longer hidden while zero data retention is being read. (both)
- Stop is no longer reported as an error. (both)
- The number on Changes counts what is left after an undo or a restore. (both)
- A terminal command that was typed but not sent stays a terminal command, also after a restart. (both)
- Words that a button puts into a message box go to the agent, also when the box waited for a terminal command. (both)
- A repository whose Git settings point to something that never answers no longer stops all of Vector; Vector says why it reads no changes there. (both)
- Erased memory leaves the disk too. (both)
- An open edit of a plan and unfinished comments on it survive a reload.
- Files a helper made leave the Artifacts list with the undo of the message that started it.
- What is forgotten or erased is left out of earlier sessions, of their summaries and of later requests. (both)
- The Memory page keeps what you are typing when a list changes, the engine cannot be reached or the page closes. A save of the memory file that was cut short is finished at the next start. (both)
- After "Stop trusting", an open conversation no longer sends the instruction files a repository's settings name, nor memory the repository ships. (both)
- An invitation's link lists the repository it was made for. A conversation written by `vector export` can be imported again, also from a file of an earlier version. (both)
- Code in an answer stands at once; its colours follow. (both)
- Opening a menu, hiding the sidebar and opening Settings are faster on a full screen.
- Enter sends a message that ends in an address, a version or a path. (both)
- Changes that could not be read are never called clean, and can be read again.
- GitLab's sign-in drops an old code at once. (both)
- A page that logs without end no longer slows Vector's browser down, and more kinds of keys are hidden in its log. (both)
- The first Escape after a dialog or menu closes what is under it, and a quick Enter is never swallowed.
- What you type right after New session arrives in the new message box.
- A click on a session shows its page at once, also while its messages are slow to arrive, and a message sent meanwhile goes out with its files and comments.
- Search finds the free automatic model by the name it is shown with.
- A comment on a plan is no longer lost when another message arrives while the conversation is still opening. (both)
- An undone message no longer replaces a terminal command in the message box; the up arrow brings it back. (both)
- The Panels menu and the header say the same number of changed files.
- Remove in a Settings list takes away the one row it was pressed on, also with a double click.
- With several hosts in the sidebar, a host's + starts, opens and clones on that host, and Mark all read on one host keeps the marks of the others.
- The Live list also holds the runs of your cloud computer; each opens its conversation or the list of jobs.
- A finished terminal of an agent says with which code it ended.
- A key removed right after the start is gone from the model list at once. (both)
- A site that asks for a certificate in Vector's browser gets none of yours, and a page that goes full screen fills its own view. (both)
- After "Stop automatic sharing", the public copies made automatically no longer follow their conversations, and one that never went through is withdrawn. (both)
- What you type into a dialog that opens together with another page stays in that dialog.
- Dictation leaves the keyboard in the message box.
- A chat begun under zero data retention offers only the models it may use. (both)

## Limits to name

- After a deletion the words of a session can stay readable in free space of the database, and in the prompt history behind the up arrow.
- With the home folder itself open on Linux, changes in Documents, Desktop and Downloads do not show live.
- With Vector Local on: pushes do not push submodules, a reset does not fetch missing ones, `vector pr` does not work, and a repository that an agent made inside an opened folder is not used until its note is deleted.
- Reviews of private code through a model gateway on this computer are refused.
- With Vector Local on, Git and the GitHub command line of Vector reach only the servers on your list.
- With Vector Local on, the app's own pushes, pull requests, clones, GitHub and GitLab sign-in and publishing through Vercel ask it first too; what is blocked does not start, and the reason is shown.
- With Vector Local on, a pull request is made with `gh` in the repository the work came from, and publishing no longer uses the npx that `pnpm env use` installs.
- Files that Git ignores, and very large ones, are not covered by undo.
- In a repository you have not trusted whose own Git settings convert its files (git-crypt, nbstripout), Changes shows the reason instead of a count until you trust it. (both)
- Going back to an older version: with zero data retention on it may refuse to start, saved browser sign-ins are lost, and settings of the new version are not read.
