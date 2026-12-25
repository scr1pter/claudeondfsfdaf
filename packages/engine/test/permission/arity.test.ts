import { test, expect } from "bun:test"
import { BashArity } from "../../src/permission/arity"

test("arity 1 - unknown commands default to first token", () => {
  expect(BashArity.prefix(["unknown", "command", "subcommand"])).toEqual(["unknown"])
  expect(BashArity.prefix(["touch", "foo.txt"])).toEqual(["touch"])
})

test("arity 2 - two token commands", () => {
  expect(BashArity.prefix(["git", "checkout", "main"])).toEqual(["git", "checkout"])
  expect(BashArity.prefix(["docker", "run", "nginx"])).toEqual(["docker", "run"])
})

test("arity 3 - three token commands", () => {
  expect(BashArity.prefix(["aws", "s3", "ls", "my-bucket"])).toEqual(["aws", "s3", "ls"])
  expect(BashArity.prefix(["npm", "run", "dev", "script"])).toEqual(["npm", "run", "dev"])
})

test("longest match wins - nested prefixes", () => {
  expect(BashArity.prefix(["docker", "compose", "up", "service"])).toEqual(["docker", "compose", "up"])
  expect(BashArity.prefix(["consul", "kv", "get", "config"])).toEqual(["consul", "kv", "get"])
})

test("exact length matches", () => {
  expect(BashArity.prefix(["git", "checkout"])).toEqual(["git", "checkout"])
  expect(BashArity.prefix(["npm", "run", "dev"])).toEqual(["npm", "run", "dev"])
})

test("edge cases", () => {
  expect(BashArity.prefix([])).toEqual([])
  expect(BashArity.prefix(["single"])).toEqual(["single"])
  expect(BashArity.prefix(["git"])).toEqual(["git"])
})

test("a word that is no command of the dictionary is its own prefix, whatever it is called", () => {
  for (const word of ["toString", "constructor", "__proto__"]) {
    expect(BashArity.prefix([word, "x"])).toEqual([word])
    expect(BashArity.always([word, "x"])).toBeUndefined()
    expect(BashArity.always([word, "x"], true)).toBeUndefined()
  }
})

test("allow always saves a command that only prints with any arguments", () => {
  for (const [command, saved] of [
    ["ls -la src", "ls *"],
    ["pwd", "pwd *"],
    ["git status --short", "git status *"],
    ["tail -n 20 log.txt", "tail *"],
  ])
    expect([command, BashArity.always(command.split(" "))]).toEqual([command, saved])
  expect(BashArity.always(["Get-ChildItem", "src"], true)).toBe("Get-ChildItem *")
  expect(BashArity.always(["Get-ChildItem", "src"])).toBeUndefined()
  expect(BashArity.always([])).toBeUndefined()
})

test("allow always saves any other command as written", () => {
  for (const command of [
    "git",
    "git -C sub status",
    "git bisect run x",
    "git branch --list",
    "git clone x",
    "git config --list",
    "git diff",
    "git fetch",
    "git grep x",
    "git log",
    "git pull",
    "git push",
    "git rebase main",
    "git show",
    "git submodule update",
    "bash build.sh",
    "bun run dev",
    "bun test",
    "cargo build",
    "docker compose up",
    "docker run alpine",
    "env",
    "find .",
    "gh api user",
    "gh pr list",
    "go run main.go",
    "go test ./...",
    "gradle build",
    "make",
    "make build",
    "mvn compile",
    "node server.js",
    "npm explore a",
    "npm install",
    "npm run build",
    "npm run-script build",
    "npm test",
    "npx eslint .",
    "podman ps",
    "python3 script.py",
    "rg x",
    "rm x",
    "sed -n 1p x",
    "sort x",
    "ssh host",
    "sudo ls",
    "tee x",
    "tsc --noEmit",
    "uniq x",
    "xargs rm",
    "yarn build",
    "yarn node x",
    "yarn workspace a x",
    "./ls",
    "/bin/ls",
    "LS",
  ])
    expect([command, BashArity.always(command.split(" "))]).toEqual([command, undefined])
  for (const command of [
    "Add-Type x",
    "Import-Module x",
    "Invoke-Expression x",
    "Measure-Object x",
    "Remove-Item x",
    "Select-Object x",
    "Set-Alias a b",
    "Start-Process x",
    "Where-Object x",
    "cross-env A=1 x",
    "docker-compose up",
    "ts-node x",
  ])
    expect([command, BashArity.always(command.split(" "), true)]).toEqual([command, undefined])
})
