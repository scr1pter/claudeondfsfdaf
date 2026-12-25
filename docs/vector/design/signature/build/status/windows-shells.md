# The shell and the file tools on Windows

## What holds

- A name on another computer (`\\server\share`, `//server/share` in Git Bash, or a link that leads there) asks before anything looks for it, in every tool and in each of the four shells. The share a project itself lies on counts as this computer, and so does Linux on it (`\\wsl.localhost`, `\\wsl$`).
- Such a name asks also where a line only leaves it out, looks for its name or tells it (`grep --exclude=…`, `git commit -m "…"`). A web address is none.
- An "Always allow" there is for what the question names alone, so each single file asks once, unless its folder is allowed.
- A rule holds for a folder under each of its names: the one Windows gives it, that of a link or drive on the way to it, and Git Bash's (`/c/work`).
- A folder whose `vector.json`, in it or in its `.vector`, is a link to another computer does not open, and says why. `.vector` itself, `tui.json`, skills and `.git` are passed over where they are such links.
- In Git Bash the `;` that ends `find … \;` names no folder.

## Asks more often than elsewhere

- cmd: a word with `!NAME!`, and one with `%NAME%` in a line that sets variables, may name any folder.
- Git Bash: a secret's name that a line only leaves out or tells asks where the line also names a file on another computer or goes there.
- A terminal: Windows does not tell which folder a shell is in, so a folder outside stays in force until the terminal closes, or until a line that only goes to another folder by its full path.

## Later

- Vector started from inside Git Bash does not find Git Bash: `which git` answers `mingw64\bin\git.exe` there, and `gitbash()` in `core/src/shell.ts` looks two folders up from it, in `mingw64\bin`. GitHub's Windows tests name its place (`VECTOR_GIT_BASH_PATH`). That it takes PowerShell then is read in the code, not tried.
- The scan starts Git Bash once for each folder at the top of a path that begins with `/` and is no drive (`/usr`), about 75 ms each on GitHub's Windows machine. One start could answer for all of a line.
- What a project's settings name on another computer (`{file:…}`, a command, its folder) is not part of what the person trusts, so it does not work there. In their own settings it does.

## Not tried

A share on a second computer, a network drive with a sign-in of its own, and Vector's installed app. The tests ran on GitHub's Windows machine, with its own share (`\\localhost`), links, `subst` drives and names of computers that do not exist.
