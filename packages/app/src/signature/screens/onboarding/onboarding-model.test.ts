import { describe, expect, test } from "bun:test"
import { folderQuery, headBranch, nextPrompt, providerLists, walkFolders, type AuthPrompt } from "./onboarding-model"

const HOME = "/Users/you"

describe("providerLists", () => {
  const providers = ["zeta", "alpha", "two", "one", "three", "four"].map((id) => ({ id, name: id.toUpperCase() }))
  const popular = ["one", "two", "three", "four"]
  const ids = (list: { id: string }[]) => list.map((item) => item.id)

  test("three popular ones in the app's order, and how many more there are", () => {
    const lists = providerLists({ providers, popular, query: "", all: false })
    expect(ids(lists.popular)).toEqual(["one", "two", "three"])
    expect(lists.others).toEqual([])
    expect(lists.more).toBe(3)
  })

  test("all of them: the popular ones, then the rest by name", () => {
    const lists = providerLists({ providers, popular, query: "", all: true })
    expect(ids(lists.popular)).toEqual(popular)
    expect(ids(lists.others)).toEqual(["alpha", "zeta"])
    expect(lists.more).toBe(0)
  })

  test("a search looks through all of them and hides none it finds", () => {
    const lists = providerLists({ providers, popular, query: " ET ", all: false })
    expect(ids(lists.popular)).toEqual([])
    expect(ids(lists.others)).toEqual(["zeta"])
    expect(lists.more).toBe(0)
  })

  test("without popular ones the list starts with the others", () => {
    const lists = providerLists({ providers, popular: [], query: "", all: false })
    expect(ids(lists.popular)).toEqual(["alpha", "four", "one"])
    expect(lists.more).toBe(3)
  })
})

describe("nextPrompt", () => {
  const prompts: AuthPrompt[] = [
    { type: "text", key: "account", message: "Account" },
    { type: "text", key: "region", message: "Region", when: { key: "account", op: "eq", value: "work" } },
    { type: "text", key: "name", message: "Name", when: { key: "account", op: "neq", value: "work" } },
  ]

  test("asks the first one, then only what the answers call for", () => {
    expect(nextPrompt(prompts, {})?.prompt.key).toBe("account")
    expect(nextPrompt(prompts, { account: "work" }, 1)?.prompt.key).toBe("region")
    expect(nextPrompt(prompts, { account: "home" }, 1)?.prompt.key).toBe("name")
    expect(nextPrompt(prompts, { account: "work", region: "eu" }, 2)).toBeUndefined()
  })

  test("a question about an answer nobody gave is not asked", () => {
    expect(nextPrompt(prompts.slice(1), {})).toBeUndefined()
  })
})

describe("folderQuery", () => {
  test("paths are followed, words are searched for", () => {
    expect(folderQuery("  ", HOME)).toEqual({ type: "empty" })
    expect(folderQuery("vec", HOME)).toEqual({ type: "words", words: "vec" })
    expect(folderQuery("~", HOME)).toEqual({ type: "path", path: HOME })
    expect(folderQuery("~/code/", HOME)).toEqual({ type: "path", path: `${HOME}/code` })
    expect(folderQuery("code/vector", HOME)).toEqual({ type: "path", path: `${HOME}/code/vector` })
    expect(folderQuery("/srv/../opt", HOME)).toEqual({ type: "path", path: "/opt" })
  })
})

describe("walkFolders", () => {
  const tree: Record<string, string[]> = {
    "/": ["srv", "Users"],
    "/srv": ["app"],
    [HOME]: [".config", "code", "Documents"],
    [`${HOME}/code`]: ["vector", "notes", ".cache"],
    [`${HOME}/code/vector`]: [],
    // Neither is in the list above it: a link, and a folder in one that cannot be read.
    [`${HOME}/linked`]: ["inside"],
    "/Users/shared": [],
  }
  const walk = async (path: string) => {
    const asked: string[] = []
    const result = await walkFolders(path, HOME, async (directory) => {
      asked.push(directory)
      return tree[directory]?.map((name) => ({ name, absolute: `${directory === "/" ? "" : directory}/${name}` }))
    })
    return { at: result.at, names: result.folders.map((folder) => folder.name), failed: result.failed, asked }
  }

  test("a folder shows the folders in it, without the hidden ones", async () => {
    expect(await walk(`${HOME}/code`)).toEqual({
      at: `${HOME}/code`,
      names: ["vector", "notes"],
      failed: undefined,
      asked: [HOME, `${HOME}/code`],
    })
    expect((await walk(HOME)).names).toEqual(["code", "Documents"])
  })

  test("a half-typed name shows what it could become and is no folder yet", async () => {
    const half = await walk(`${HOME}/code/vec`)
    expect(half.at).toBeUndefined()
    expect(half.names).toEqual(["vector"])
    expect(half.asked).not.toContain(`${HOME}/code/vec`)
    expect((await walk(`${HOME}/.con`)).names).toEqual([".config"])
    expect((await walk(`${HOME}/co`)).names).toEqual(["code"])
  })

  test("a folder without folders is still a folder, and a wrong path is none", async () => {
    expect(await walk(`${HOME}/code/vector`)).toMatchObject({ at: `${HOME}/code/vector`, names: [] })
    expect(await walk(`${HOME}/nope/deeper`)).toMatchObject({
      at: undefined,
      names: [],
      asked: [HOME, `${HOME}/nope/deeper`],
    })
  })

  test("outside home it starts at the root, and letters of either case will do", async () => {
    expect(await walk("/SRV")).toMatchObject({ at: "/srv", names: ["app"], asked: ["/", "/srv"] })
  })

  test("a path no list shows, a link or below a closed folder, is a folder when the engine reads it", async () => {
    expect(await walk(`${HOME}/linked`)).toMatchObject({ at: `${HOME}/linked`, names: ["inside"] })
    expect(await walk("/Users/shared")).toMatchObject({ at: "/Users/shared", names: [], failed: undefined })
  })

  test("a folder that cannot be read says so", async () => {
    expect(await walk("/Users/other")).toMatchObject({ at: undefined, failed: true })
  })
})

test("headBranch reads the branch and nothing else", () => {
  expect(headBranch("ref: refs/heads/feature/one\n")).toBe("feature/one")
  expect(headBranch("0123456789abcdef")).toBeUndefined()
  expect(headBranch("")).toBeUndefined()
  expect(headBranch(undefined)).toBeUndefined()
})
