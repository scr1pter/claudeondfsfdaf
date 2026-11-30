// `bun no-input-terminal.ts <stderr file> <command...>` starts the command in a session of its own, with stdin closed
// and stderr written to the file, and exits with its exit code. When this script runs on a pseudo-terminal, the command
// writes its stdout there but has no controlling terminal, so it has a terminal to draw on and none to read from.
const [stderr, ...command] = process.argv.slice(2)
const child = Bun.spawn(command, { detached: true, stdin: "ignore", stdout: "inherit", stderr: Bun.file(stderr) })
// Closing the pseudo-terminal does not stop a command that has no controlling terminal, so a stop request is passed on.
process.on("SIGTERM", () => child.kill("SIGKILL"))
process.exitCode = await child.exited
