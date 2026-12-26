import { describe, expect, mock, test } from "bun:test"
import { chmod, mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { temporary } from "./git.fixture"

// github.ts / github-auth.ts import electron (safeStorage, shell) and
// electron-store through ./store — mock the electron surface so the pure
// helpers can be imported under bun test.
const electronMock = {
  app: { getPath: () => "/tmp" },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (value: string) => Buffer.from(value),
    decryptString: (value: Buffer) => value.toString(),
  },
  shell: { openExternal: async () => {} },
}
mock.module("electron", () => ({ default: electronMock, ...electronMock }))

const { buildOauthPushHeader, detectGithub, parseGithubRemote } = await import("./github")
const { mapGithubRepo, nextPageUrl } = await import("./github-auth")

describe("buildOauthPushHeader", () => {
  test("wraps the token in basic auth as x-access-token", () => {
    const header = buildOauthPushHeader("gho_abc123")
    expect(header).toBe(`AUTHORIZATION: basic ${Buffer.from("x-access-token:gho_abc123").toString("base64")}`)
  })

  test("round-trips through base64 without leaking raw token text", () => {
    const token = "gho_secret"
    const header = buildOauthPushHeader(token)
    expect(header).not.toContain(token)
    const encoded = header.replace("AUTHORIZATION: basic ", "")
    expect(Buffer.from(encoded, "base64").toString()).toBe(`x-access-token:${token}`)
  })
})

describe("parseGithubRemote", () => {
  test("parses https remotes with and without .git", () => {
    expect(parseGithubRemote("https://github.com/octo/hello.git")).toEqual({ owner: "octo", name: "hello" })
    expect(parseGithubRemote("https://github.com/octo/hello")).toEqual({ owner: "octo", name: "hello" })
    expect(parseGithubRemote("https://github.com/octo/hello/\n")).toEqual({ owner: "octo", name: "hello" })
  })

  test("parses ssh remotes", () => {
    expect(parseGithubRemote("git@github.com:octo/hello.git")).toEqual({ owner: "octo", name: "hello" })
    expect(parseGithubRemote("git@github.com:octo/hello")).toEqual({ owner: "octo", name: "hello" })
  })

  test("rejects non-github and malformed remotes", () => {
    expect(parseGithubRemote("https://gitlab.com/octo/hello.git")).toBeUndefined()
    expect(parseGithubRemote("https://github.com/octo")).toBeUndefined()
    expect(parseGithubRemote("")).toBeUndefined()
  })
})

describe("GitHub CLI resolution", () => {
  test("runs gh from the supplied user-shell PATH instead of the GUI process PATH", async () => {
    await using tmp = await temporary()
    const bin = join(tmp.path, "bin")
    await mkdir(bin)
    await writeFile(
      join(bin, "gh"),
      '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "gh version 2.80.0"; else echo "Logged in to github.com account vector-user"; fi\n',
    )
    await chmod(join(bin, "gh"), 0o755)
    const status = await detectGithub({ HOME: tmp.path, PATH: `${bin}:/usr/bin:/bin` })
    expect(status).toMatchObject({ ghInstalled: true, authenticated: true, login: "vector-user" })
  })
})

describe("mapGithubRepo", () => {
  test("maps the GitHub API repo shape", () => {
    expect(
      mapGithubRepo({
        name: "hello",
        full_name: "octo/hello",
        private: true,
        pushed_at: "2026-07-01T00:00:00Z",
        default_branch: "main",
        html_url: "https://github.com/octo/hello",
        owner: { login: "octo" },
      }),
    ).toEqual({
      owner: "octo",
      name: "hello",
      fullName: "octo/hello",
      private: true,
      pushedAt: "2026-07-01T00:00:00Z",
      defaultBranch: "main",
      htmlUrl: "https://github.com/octo/hello",
      canPush: true,
    })
  })

  test("reads push access, treating a missing answer as the user's own repository", () => {
    expect(mapGithubRepo({ full_name: "acme/app", permissions: { push: true } }).canPush).toBe(true)
    expect(mapGithubRepo({ full_name: "acme/app", permissions: { push: false } }).canPush).toBe(false)
    expect(mapGithubRepo({ full_name: "acme/app", permissions: null }).canPush).toBe(true)
    expect(mapGithubRepo({ full_name: "acme/app" }).canPush).toBe(true)
  })

  test("fills gaps from full_name and drops null timestamps", () => {
    const mapped = mapGithubRepo({ name: "hello", full_name: "octo/hello", pushed_at: null, default_branch: null })
    expect(mapped.owner).toBe("octo")
    expect(mapped.private).toBe(false)
    expect(mapped.pushedAt).toBeUndefined()
    expect(mapped.defaultBranch).toBeUndefined()
    expect(mapped.htmlUrl).toBe("https://github.com/octo/hello")
  })
})

describe("nextPageUrl", () => {
  test("follows GitHub's rel=next link", () => {
    expect(
      nextPageUrl(
        '<https://api.github.com/user/repos?page=2&per_page=100>; rel="next", <https://api.github.com/user/repos?page=5&per_page=100>; rel="last"',
      ),
    ).toBe("https://api.github.com/user/repos?page=2&per_page=100")
  })

  test("stops on the last page and never leaves api.github.com", () => {
    expect(nextPageUrl('<https://api.github.com/user/repos?page=1>; rel="prev"')).toBeUndefined()
    expect(nextPageUrl(null)).toBeUndefined()
    expect(nextPageUrl('<https://evil.example/user/repos?page=2>; rel="next"')).toBeUndefined()
    expect(nextPageUrl('<https://api.github.com.evil.example/x>; rel="next"')).toBeUndefined()
  })
})
