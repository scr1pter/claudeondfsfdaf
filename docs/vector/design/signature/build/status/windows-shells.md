# The shell on Windows

## Later

- Vector started from inside Git Bash does not find Git Bash: `which git` answers `mingw64\bin\git.exe` there, and `gitbash()` in `core/src/shell.ts` looks two folders up from it, in `mingw64\bin`. GitHub's Windows tests name its place (`VECTOR_GIT_BASH_PATH`). That it takes PowerShell then is read in the code, not tried.
- The scan starts Git Bash once for each path that begins with `/` and is no drive (`/usr/x`), about 75 ms each on GitHub's Windows machine. One start could answer for all paths of a line.
