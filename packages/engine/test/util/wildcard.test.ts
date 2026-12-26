import { test, expect } from "bun:test"
import { Wildcard } from "@/util/wildcard"
import { match, overlap, sharing } from "@vectordevai/core/util/wildcard"

test("match handles glob tokens", () => {
  expect(Wildcard.match("file1.txt", "file?.txt")).toBe(true)
  expect(Wildcard.match("file12.txt", "file?.txt")).toBe(false)
  expect(Wildcard.match("foo+bar", "foo+bar")).toBe(true)
})

test("match with trailing space+wildcard matches command with or without args", () => {
  // "ls *" should match "ls" (no args) and "ls -la" (with args)
  expect(Wildcard.match("ls", "ls *")).toBe(true)
  expect(Wildcard.match("ls -la", "ls *")).toBe(true)
  expect(Wildcard.match("ls foo bar", "ls *")).toBe(true)

  // "ls*" (no space) should NOT match "ls" alone — wait, it should because .* matches empty
  // but it WILL match "lstmeval" which is the dangerous case users should avoid
  expect(Wildcard.match("ls", "ls*")).toBe(true)
  expect(Wildcard.match("lstmeval", "ls*")).toBe(true)

  // "ls *" (with space) should NOT match "lstmeval"
  expect(Wildcard.match("lstmeval", "ls *")).toBe(false)

  // multi-word commands
  expect(Wildcard.match("git status", "git *")).toBe(true)
  expect(Wildcard.match("git", "git *")).toBe(true)
  expect(Wildcard.match("git commit -m foo", "git *")).toBe(true)
})

test("a row of stars matches as one does, and is quick to say no", () => {
  const started = performance.now()
  const stars = "*".repeat(40)
  for (const matches of [Wildcard.match, match]) {
    expect(matches("https://a.example", `${stars}https://a.example`)).toBe(true)
    expect(matches("https://some.other.example/with/a/longer/address", `${stars}https://a.example`)).toBe(false)
    expect(matches("src/a/b.ts", "src/**")).toBe(true)
    expect(matches("ls", "ls **")).toBe(false)
    expect(matches("https://some.other.example/with/a/longer/address", `https://${"*?".repeat(30)}!`)).toBe(false)
    expect(matches("https://some.other.example/with/a/longer/address", `https://${"*?".repeat(30)}s`)).toBe(true)
  }
  expect(performance.now() - started).toBeLessThan(500)
})

test("all picks the most specific pattern", () => {
  const rules = {
    "*": "deny",
    "git *": "ask",
    "git status": "allow",
  }
  expect(Wildcard.all("git status", rules)).toBe("allow")
  expect(Wildcard.all("git log", rules)).toBe("ask")
  expect(Wildcard.all("echo hi", rules)).toBe("deny")
})

test("allStructured matches command sequences", () => {
  const rules = {
    "git *": "ask",
    "git status*": "allow",
  }
  expect(Wildcard.allStructured({ head: "git", tail: ["status", "--short"] }, rules)).toBe("allow")
  expect(Wildcard.allStructured({ head: "npm", tail: ["run", "build", "--watch"] }, { "npm run *": "allow" })).toBe(
    "allow",
  )
  expect(Wildcard.allStructured({ head: "ls", tail: ["-la"] }, rules)).toBeUndefined()
})

test("allStructured prioritizes flag-specific patterns", () => {
  const rules = {
    "find *": "allow",
    "find * -delete*": "ask",
    "sort*": "allow",
    "sort -o *": "ask",
  }
  expect(Wildcard.allStructured({ head: "find", tail: ["src", "-delete"] }, rules)).toBe("ask")
  expect(Wildcard.allStructured({ head: "find", tail: ["src", "-print"] }, rules)).toBe("allow")
  expect(Wildcard.allStructured({ head: "sort", tail: ["-o", "out.txt"] }, rules)).toBe("ask")
  expect(Wildcard.allStructured({ head: "sort", tail: ["--reverse"] }, rules)).toBe("allow")
})

test("allStructured handles sed flags", () => {
  const rules = {
    "sed * -i*": "ask",
    "sed -n*": "allow",
  }
  expect(Wildcard.allStructured({ head: "sed", tail: ["-i", "file"] }, rules)).toBe("ask")
  expect(Wildcard.allStructured({ head: "sed", tail: ["-i.bak", "file"] }, rules)).toBe("ask")
  expect(Wildcard.allStructured({ head: "sed", tail: ["-n", "1p", "file"] }, rules)).toBe("allow")
  expect(Wildcard.allStructured({ head: "sed", tail: ["-i", "-n", "/./p", "myfile.txt"] }, rules)).toBe("ask")
})

test("match normalizes slashes for cross-platform globbing", () => {
  expect(Wildcard.match("C:\\Windows\\System32\\*", "C:/Windows/System32/*")).toBe(true)
  expect(Wildcard.match("C:/Windows/System32/drivers", "C:\\Windows\\System32\\*")).toBe(true)
})

test("match handles case-insensitivity on Windows", () => {
  if (process.platform === "win32") {
    expect(Wildcard.match("C:\\windows\\system32\\hosts", "C:/Windows/System32/*")).toBe(true)
    expect(Wildcard.match("c:/windows/system32/hosts", "C:\\Windows\\System32\\*")).toBe(true)
  } else {
    // Unix paths are case-sensitive
    expect(Wildcard.match("/users/test/file", "/Users/test/*")).toBe(false)
  }
})

test("overlap names what two patterns both match", () => {
  expect(overlap("git *", "* --force")).toEqual(["git --force", "git * --force"])
  expect(overlap("src/*", "src/a.ts")).toEqual(["src/a.ts"])
  expect(overlap("https://*.one.example", "https://*.two.example")).toEqual([])
  expect(overlap("ls *", "ls")).toEqual(["ls"])
  expect(overlap("*a*b*c*d*", "*w*x*y*z*")).toBeUndefined()
})

test("overlap takes a row of stars for one", () => {
  expect(overlap("src/**/*", "**/*secret*/**")).toEqual(overlap("src/*/*", "*/*secret*/*"))
  expect(overlap("src/**/*", "**/*secret*/**")).toBeArray()
  expect(overlap("ls **", "ls*")).toEqual(["ls **"])
  expect(overlap("ls **", "ls")).toEqual([])
})

test("sharing finds the patterns of a list that may match the same", () => {
  const find = sharing(["git *", "npm *", "*", "git status", "* --force"])
  expect(find("git push")).toEqual([0, 2])
  expect(find("git status")).toEqual([0, 2, 3])
  expect(find("git *", 1)).toEqual([2, 3, 4])
})
