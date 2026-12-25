# Folder rules on a line of the shell or a terminal

Built by the session `agent-shell`, on branch `agent-shell`, on `redesign-batch-two` at 0437df72c, joined with `redesign-batch-five` at 9e1b64985.

A rule can say that a folder outside the repository is denied. Vector reads each line before it runs and holds every command, folder and file of it to the rules. It reads the line and does not watch what a program does later, so on a shell line such a rule is a best effort.

## What a line in a terminal is held to

- The folders of the shell that reads it, also of one that an earlier line started or brought back.
- One folder where the shell surely waits for the next line (Linux). Before that, every folder that an earlier line may have led to.
- The folders the shell was in before, where the line goes back to one or calls a function of the terminal.
- What earlier lines set as home, look for folders in, link to, or open.
- The folder a command surely runs in, behind a change of folder that has to succeed first.
- The folder a line surely goes to, where nothing before it in the call reads what is typed.
- The folders a loop comes to when it changes the folder again each time round.
- The same where the terminal's own line starts the shell, such as `bash --norc`.

Once a shell shows its prompt again, nothing of an unfinished line before it counts (Linux and macOS).

A line that Vector cannot read for certain is asked about as written.

A terminal starts with the environment that Vector gives it and nothing else.

## What stays open in a terminal

- On macOS, Vector cannot tell a shell that waits for a program in the background from one that waits for a line.
- On Windows, the system does not say which folder a shell is in. A folder outside stays in force until a line only goes to another folder by its full path and nothing before it could have read that line. After ctrl-c, each folder the terminal was in counts again.
- The folder of a shell that runs as another user is not known, so the folders from before it stay in force.
- A program that shows the shell's own prompt and waits for input is taken for the shell.
- A function of the terminal that a line calls by a name from a variable is not recognised as one.
- A function that changes the folder counts as one change where a loop of the same line calls it, or where it calls itself.

## Known limits of every line

- What a script does is not read when the line only names the script.
- A program with code of its own on the line, such as Python or Perl, can build a path that Vector does not see as one.

## Asked about, though it may be harmless

- A line that uses a value set in an earlier call.
- A line behind a way back, such as `cd -`, in the same call.
- With a rule on a folder: a loop that goes through about a hundred folders by name.
- Text over several calls, such as a here-document, and the last line of an interactive program.

## Refused, though it may be harmless

- A second line of one call, behind a change of folder on the first that might fail, such as `cd a && npm test`. In two calls it is fine.
- A second line of one call, behind a program in brackets that might read it. In two calls it is fine.
- A second line of one call, behind a change of folder, where an earlier line may still be reading and the shell's prompt has changed since. In two calls it is fine.
- In a folder outside, a word that only looks like the path of a denied folder.

## Not checked

macOS, Windows, zsh and fish in a real terminal, and the packaged app. The readings for macOS ran on Linux only. For Windows a stand-in terminal showed PowerShell, and `cd /d` of cmd was not run at all. The environment of a terminal was read on Linux only.
