import { expect, test } from "bun:test"
import { resolveTemplate } from "@solid-primitives/i18n"
import { dict } from "../../../i18n/en"
import { alwaysScope } from "./always-scope"

const scope = (permission: string, patterns: string[], always: string[]) =>
  alwaysScope({ permission, patterns, always }, "acme", ((key: keyof typeof dict, params?: Record<string, string>) =>
    resolveTemplate(dict[key], params)) as Parameters<typeof alwaysScope>[2])

test("a command: the prefix with any arguments, or exactly the command, and what still asks", () => {
  expect(scope("bash", ["git status"], ["git status *"])).toBe(
    "Allows git status with any arguments in acme until Vector quits. Still asks if a command runs in another folder, comes after cd or alias in a terminal, has special characters such as $, * or >, or may read outside the repository or a .env, key or password file.",
  )
  expect(scope("bash", ["ls src", "npm run build"], ["ls *", "npm run build"])).toBe(
    "Allows ls with any arguments, exactly npm run build in acme until Vector quits. Still asks if a command runs in another folder, comes after cd or alias in a terminal, has special characters such as $, * or >, or may read outside the repository or a .env, key or password file.",
  )
  expect(scope("bash", ["ls", "sudo rm *"], ["ls *"])).toBe(
    "Allows ls with any arguments in acme until Vector quits. Still asks if a command runs in another folder, comes after cd or alias in a terminal, has special characters such as $, * or >, or may read outside the repository or a .env, key or password file. Still asks for sudo rm *.",
  )
  expect(scope("bash", ["#unread eval \u202Ex"], ["#unread eval \u202Ex"])).toBe(
    "Allows exactly eval \\u{202e}x in acme until Vector quits.",
  )
  const long = `node -e '${"x".repeat(400)}'`
  expect(scope("bash", [long], [long])).toBe(`Allows exactly ${long.slice(0, 160)}… in acme until Vector quits.`)
})

test("files, folders and sites by name, any file as every request", () => {
  expect(scope("read", [".env", "a?.env"], [".env"])).toBe(
    "Allows only .env in acme until Vector quits. Still asks for a?.env.",
  )
  expect(scope("read", ["README.md"], ["*"])).toBe("Allows every request of this kind in acme until Vector quits.")
  expect(scope("external_directory", ["/tmp/x/*"], ["/tmp/x/*"])).toBe(
    "Allows only /tmp/x/* in acme until Vector quits.",
  )
  expect(
    scope("webfetch", ["https://example.invalid/a"], ["https://example.invalid", "https://example.invalid/*"]),
  ).toBe("Allows only https://example.invalid/* in acme until Vector quits.")
  expect(scope("read", ["mcp:notes:*"], ["mcp:notes:*"])).toBe("Allows only mcp:notes:* in acme until Vector quits.")
})

test("an edit of a file a rule names, by name", () => {
  expect(scope("edit", ["secrets/a.txt"], ["secrets/a.txt"])).toBe(
    "Allows only secrets/a.txt in acme until Vector quits.",
  )
})

test("many names: the first five and how many more", () => {
  const files = Array.from({ length: 1_205 }, (_, index) => `src/${index}.ts`)
  expect(scope("read", [...files, ".env"], files)).toBe(
    "Allows only src/0.ts, src/1.ts, src/2.ts, src/3.ts, src/4.ts and 1,200 more in acme until Vector quits. Still asks for .env.",
  )
  expect(scope("read", files.slice(0, 5), files.slice(0, 5))).not.toContain("more")
})

test("a request whose key says less than it opens has its own sentence", () => {
  const said = (permission: string, key: string) => scope(permission, [key], [key])
  expect(said("unsandboxed_shell", "linux")).toBe(
    "Runs every later command that cannot be sandboxed in acme outside the shell sandbox, without asking, until Vector quits.",
  )
  expect(said("terminal", "other:pty_1")).toBe(
    "Allows reading, waiting on, resizing, renaming and closing this terminal, and stopping the program in it, until Vector quits.",
  )
  expect(said("terminal_input", "other:pty_1")).toBe(
    "Allows typing any text and pressing any keys in this terminal until Vector quits.",
  )
  expect(said("workflow", "run")).toBe("Allows every workflow within your limits in acme until Vector quits.")
  expect(said("doom_loop", "bash")).toBe("Allows any repeated call of bash in acme until Vector quits.")
})
