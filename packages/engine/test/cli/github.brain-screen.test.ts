// BT07A-14: the pure screen a desktop Brain run's title, body, comment and log go through, against the exact approved
// Brain bytes its model was shown. The agent phase's wiring is covered in github.agent-codium.test.ts ("the Brain
// context (B08, BT07a)"); this file pins the matching rules and the closed failure.
import { describe, expect, test } from "bun:test"
import { MATCH_CHARS, approvedScreen, screenApproved, spans } from "../../src/cli/cmd/github.brain-screen"

/** Approved bytes in the run bundle's shape (core brain/run-bundle.ts): only memory.entries and memory.skills count. */
const approved = (memory: { entries: unknown[]; skills?: unknown[] }) =>
  new TextEncoder().encode(
    JSON.stringify({
      format: "vector-brain-run",
      version: 1,
      memory: { format: "vector-memory", version: 1, scope: "repository", exportedAt: 1, documents: [], ...memory },
      insights: { format: "vector-workflow-insights", version: 1, rows: [{ model: "fixture/INSIGHT-MODEL" }] },
    }),
  )

const LONG = "Run the parser fixtures before every release."
const SHORT = "Keep it short."
const bundle = approved({
  entries: [{ kind: "lesson", text: `${LONG} ${SHORT}` }],
  skills: [
    {
      kind: "skill",
      text: "Checks the parser fixtures",
      skill: {
        name: "parser-check",
        description: "Checks the parser fixtures",
        procedure: "Step one: build the parser and run every fixture.",
        checks: ["bun test parser"],
        commands: ["bun run fixtures"],
        version: 1,
      },
    },
  ],
})

describe("the approved Brain screen (BT07A-14)", () => {
  test("a sentence that holds a long approved sentence goes whole, a short one only when equal, and the rest keeps its layout", () => {
    expect(MATCH_CHARS).toBe(24)
    const screen = approvedScreen(bundle)
    expect(
      screen(
        "Done. As noted, run the parser fixtures before every release! Next steps:\n- Keep it short.\n- Ship it.",
      ),
    ).toBe("Done. Next steps:\n\n- Ship it.")
    // A short approved sentence inside a longer one is not a repeat.
    expect(screen("Keep it short and simple. Done.")).toBe("Keep it short and simple. Done.")
    // Case, whitespace runs, a quote marker and the closing mark do not hide a repeat.
    expect(screen("> RUN THE   parser fixtures before every release")).toBe("")
    // Text that repeats nothing is unchanged, byte for byte.
    const plain = "Wrote the notes.  The notes are in NOTES.md.\n\n| a. b | c |\n"
    expect(screen(plain)).toBe(plain)
  })

  test("a skill's prose matches, its name, checks and commands and the insight rows do not", () => {
    const screen = approvedScreen(bundle)
    expect(screen("Ran bun run fixtures. Step one: build the parser and run every fixture. Used parser-check.")).toBe(
      "Ran bun run fixtures. Used parser-check.",
    )
    expect(screen("It checks the parser fixtures. Ran bun test parser on fixture/INSIGHT-MODEL.")).toBe(
      "Ran bun test parser on fixture/INSIGHT-MODEL.",
    )
  })

  test("over a run's parts, an absent part stays absent and every other is screened", () => {
    expect(screenApproved([undefined, SHORT, "Kept. Keep it short."], bundle)).toEqual([undefined, "", "Kept. "])
  })

  test("bytes that do not decode as a run bundle keep nothing (fail closed)", () => {
    const broken = [
      new TextEncoder().encode("not json"),
      new Uint8Array([0xff, 0xfe, 0x7b, 0x7d]),
      new TextEncoder().encode(JSON.stringify({ memory: {} })),
      new TextEncoder().encode(JSON.stringify({ memory: { entries: ["text"] } })),
      new TextEncoder().encode(JSON.stringify({ memory: { entries: [], skills: {} } })),
    ]
    for (const bytes of broken)
      expect(screenApproved(["Changes from Vector", "Wrote the notes.", undefined], bytes)).toEqual(["", "", undefined])
  })

  test("a text's spans are the whole text, so kept spans join back with its layout", () => {
    const text = "One. Two!  Three?\n\n- Four.\nfive.six seven"
    expect(spans(text).join("")).toBe(text)
    expect(spans(text)).toEqual(["One. ", "Two!  ", "Three?", "\n", "\n", "- Four.", "\n", "five.six seven"])
  })
})
