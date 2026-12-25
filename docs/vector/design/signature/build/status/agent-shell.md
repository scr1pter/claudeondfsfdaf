# Folder rules on a line of the shell or a terminal

Built by the session `agent-shell`, on branch `agent-shell`, on `redesign-batch-two` at 0437df72c, joined with `redesign-batch-five` at 9b12528f3.

A rule can say that a folder outside the repository is denied. Vector reads each line before it runs and holds every command, folder and file of it to the rules. It reads the line and does not watch what a program does later, so on a shell line such a rule is a best effort.

## What a line in a terminal is held to

- The folders of the shell that reads it, also of one that an earlier line started or brought back.
- One folder where the shell surely waits for the next line (Linux). Before that, every folder that an earlier line may have led to.
- The folders the shell was in before, where the line goes back to one or calls a function of the terminal.
- What earlier lines set as home, look for folders in, link to, or open.
- The folder a command surely runs in, behind a change of folder that has to succeed first.

A line that Vector cannot read for certain is asked about as written.

## Known limits

- What a script does is not read when the line only names the script.
- A program with code of its own on the line, such as Python or Perl, can build a path that Vector does not see as one.
- On macOS, Vector cannot tell a shell that waits for a program in the background from one that waits for a line.
- The folder of a shell that runs as another user is not known, so the folders from before it stay in force.
- On Windows, a folder outside stays in force until the terminal closes, or until a line that only goes to another folder by its full path.

## Asked about, though it may be harmless

- A line that uses a value set in an earlier call.
- A change of folder and the way back in one call.
- Text over several calls, such as a here-document, and the last line of an interactive program.

## Refused, though it may be harmless

- A second line of one call, behind a change of folder on the first that might fail. In two calls it is fine.
- A second line of one call, behind a program in brackets that might read it. In two calls it is fine.
- In a folder outside, a word that only looks like the path of a denied folder.

## Not checked

macOS, Windows, zsh and fish in a real terminal, and the packaged app. The readings for macOS ran on Linux only.
