import { beforeEach, describe, expect, test } from "bun:test"
import { existsSync } from "node:fs"
import fs from "node:fs/promises"
import path from "node:path"
import { $ } from "bun"
import { Effect } from "effect"
import { ChildEnvironment } from "@vectordevai/core/child-environment"
import { publicSessionLinks } from "../../src/cli/cmd/pr"
import { cliIt } from "../lib/cli-process"

const url = "https://vectordev.ai/s/0123456789abcdef0123456789abcdef"

describe("PR linked session extraction", () => {
  test("finds complete owned links in Markdown and plain text, without duplicate imports", () => {
    expect(publicSessionLinks(`[Session](${url})\n<${url}>\nHistory: ${url}.`)).toEqual([url])
  })

  test("never fetches a lookalike prefix, alternative origin, credentials, or query URL", () => {
    for (const value of [
      url.replace("https:", "http:"),
      url.replace("vectordev.ai", "vectordev.ai.evil.invalid"),
      url.replace("vectordev.ai", "user:password@vectordev.ai"),
      url.replace("vectordev.ai", "vectordev.ai:443"),
      `${url}?secret=private`,
      `${url}#fragment`,
      `${url}/extra`,
      `https://evil.invalid/${url}`,
      url.replace("/s/", "/api/shares/"),
      url.replace("0123456789abcdef0123456789abcdef", "../private"),
    ])
      expect(publicSessionLinks(`[Link](${value})`)).toEqual([])
  })

  test("retains distinct valid candidates so the caller can ask for an explicit choice", () => {
    const second = url.replace("0123456789abcdef0123456789abcdef", "fedcba9876543210fedcba9876543210")
    expect(publicSessionLinks(`${url}\n${second}`)).toEqual([url, second])
  })
})

// The real CLI in a repository, with a GitHub CLI on PATH that only says it was started: a shell script.
describe.skipIf(process.platform === "win32")("vector pr", () => {
  beforeEach(() => {
    ChildEnvironment.inherit({ agent: false })
  })

  for (const enabled of [true, false])
    cliIt.live(
      `${enabled ? "starts no" : "starts the"} GitHub CLI with Vector Local ${enabled ? "on" : "off"}`,
      ({ vector, home }) =>
        Effect.gen(function* () {
          const repository = path.join(home, "repository")
          const bin = path.join(home, "bin")
          const started = path.join(home, "started")
          yield* Effect.promise(async () => {
            await $`git init -q ${repository}`.quiet()
            await Bun.write(path.join(bin, "gh"), `#!/bin/sh\necho "$@" >> '${started}'\nexit 1\n`)
            await fs.chmod(path.join(bin, "gh"), 0o755)
            await Bun.write(path.join(home, ".config", "vector", "vector.json"), JSON.stringify({ local: { enabled } }))
          })
          const result = yield* vector.spawn(["pr", "7"], {
            cwd: repository,
            env: { PATH: `${bin}${path.delimiter}${process.env.PATH}` },
          })
          vector.expectExit(result, 1)
          expect(existsSync(started)).toBe(!enabled)
          expect(result.stderr).toContain(
            enabled
              ? "Vector did not check out PR #7. While Vector Local is on, it does not start the GitHub CLI"
              : "Failed to checkout PR #7.",
          )
        }),
      60_000,
    )
})
