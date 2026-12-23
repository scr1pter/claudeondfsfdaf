import { describe, expect, test } from "bun:test"
import { ZdrPolicy } from "@vectordevai/core/zdr/policy"

// Zero data retention's switch as the user config states it, and how a change to it applies: the stricter of what the
// owner last confirmed and the file applies at once, and what the file loosens waits for the owner.

const ANTHROPIC = { id: "anthropic", operator: "Anthropic", attestedAt: "2026-12-04" }
const VERTEX = { id: "google-vertex", operator: "Google Cloud", project: "acme-prod", attestedAt: "2026-12-04" }
const OPENAI = { id: "openai", operator: "OpenAI", attestedAt: "2026-12-04" }
const ON = { enabled: true, web: false, attested: [] }

// The policy a `zdr` value states, as the engine reads it from the user config file.
function stated(raw: unknown) {
  return ZdrPolicy.read(raw).policy
}

describe("ZdrPolicy.read", () => {
  test("no zdr key is off, with no agreements and nothing to say", () => {
    expect(ZdrPolicy.read(undefined)).toStrictEqual({ policy: ZdrPolicy.OFF, problems: [] })
    expect(ZdrPolicy.OFF).toStrictEqual({ enabled: false, web: false, attested: [] })
    expect(Object.isFrozen(ZdrPolicy.OFF)).toBe(true)
    expect(Object.isFrozen(ZdrPolicy.OFF.attested)).toBe(true)
  })

  test("a zdr value that is not an object reads as on, with no agreements and web off", () => {
    for (const raw of [null, false, true, 0, 1, "", "off", "false", [], [{ enabled: false }]]) {
      const read = ZdrPolicy.read(raw)
      expect(read.policy).toStrictEqual(ON)
      expect(read.problems).toStrictEqual(['"zdr" isn\'t an object, so zero data retention is on, with no agreements.'])
    }
  })

  test("enabled is off only when it is exactly false", () => {
    const cases: [unknown, boolean][] = [
      [false, false],
      [true, true],
      ["false", true],
      ["False", true],
      ["true", true],
      [0, true],
      [1, true],
      [null, true],
      ["", true],
      [[false], true],
      [{}, true],
    ]
    for (const [enabled, on] of cases) {
      const read = ZdrPolicy.read({ enabled })
      expect([enabled, read.policy.enabled]).toStrictEqual([enabled, on])
      expect(read.problems).toStrictEqual(
        typeof enabled === "boolean" ? [] : ['"zdr.enabled" isn\'t true or false, so zero data retention is on.'],
      )
    }
    // A block without it, or with it misspelt, is on: someone wrote a zdr block, and only false turns it off.
    expect(ZdrPolicy.read({})).toStrictEqual({
      policy: ON,
      problems: ['"zdr" has no "enabled", so zero data retention is on.'],
    })
    expect(ZdrPolicy.read({ enable: false })).toStrictEqual({
      policy: ON,
      problems: [
        '"zdr" has the unknown key "enable", which Vector ignores.',
        '"zdr" has no "enabled", so zero data retention is on.',
      ],
    })
  })

  test("web is on only when it is exactly true", () => {
    const cases: [unknown, boolean][] = [
      [true, true],
      [false, false],
      ["true", false],
      ["True", false],
      [1, false],
      [null, false],
      [{}, false],
      [[true], false],
    ]
    for (const [web, on] of cases) {
      const read = ZdrPolicy.read({ enabled: true, web })
      expect([web, read.policy.web]).toStrictEqual([web, on])
      expect(read.problems).toStrictEqual(
        typeof web === "boolean" ? [] : ['"zdr.web" isn\'t true or false, so web access is off.'],
      )
    }
    // Left out, web is off and that is no problem: it is off unless the owner turns it on.
    expect(ZdrPolicy.read({ enabled: true })).toStrictEqual({ policy: ON, problems: [] })
    // A region is checked only on OpenRouter: elsewhere the agreement covers nothing, stays listed and says why.
    const eu = { operator: "Operator", region: "eu", attestedAt: "2026-12-04" } as const
    const regions = [
      { id: "openrouter", ...eu },
      { id: "anthropic", ...eu },
    ]
    expect(ZdrPolicy.read({ enabled: true, attested: regions })).toStrictEqual({
      policy: { ...ON, attested: regions },
      problems: [
        'Agreement 2 ("anthropic") in "zdr.attested" names a region, which Vector can check only on OpenRouter, so it covers no request to another provider. If it covers every region you use, remove it and add it again without the region.',
      ],
    })
  })

  test("reads only the block's own keys, never inherited ones", () => {
    const inherited = Object.create({ enabled: false, web: true, attested: [ANTHROPIC] })
    expect(ZdrPolicy.read(inherited).policy).toStrictEqual(ON)
    const polluted = JSON.parse('{"enabled": true, "__proto__": {"enabled": false, "web": true}}')
    const read = ZdrPolicy.read(polluted)
    expect(read.policy).toStrictEqual(ON)
    expect(read.problems).toStrictEqual(['"zdr" has the unknown key "__proto__", which Vector ignores.'])
    // A key set to undefined, as a caller's object may have, is unset.
    expect(ZdrPolicy.read({ enabled: false, web: undefined, attested: undefined })).toStrictEqual({
      policy: ZdrPolicy.OFF,
      problems: [],
    })
  })

  test("reads each agreement with readZdrAttestation, trimmed, and keeps the ones that read", () => {
    const read = ZdrPolicy.read({
      enabled: true,
      web: false,
      attested: [
        { id: " anthropic ", operator: " Anthropic ", attestedAt: " 2026-12-04 " },
        VERTEX,
        { ...OPENAI, extendedCache: true, verify: "attest" },
      ],
    })
    expect(read).toStrictEqual({
      policy: {
        enabled: true,
        web: false,
        attested: [ANTHROPIC, VERTEX, { ...OPENAI, extendedCache: true, verify: "attest" }],
      },
      problems: [],
    })
  })

  test("a bad agreement attests nothing, and its problem names it by place and ID alone", () => {
    const cases: [unknown, string][] = [
      ["anthropic", 'Agreement 1 in "zdr.attested" is not an attestation object, so it doesn\'t apply.'],
      [null, 'Agreement 1 in "zdr.attested" is not an attestation object, so it doesn\'t apply.'],
      [
        { id: "anthropic", attestedAt: "2026-12-04" },
        'Agreement 1 ("anthropic") in "zdr.attested" has no "operator", the platform operator that processes the data, so it doesn\'t apply.',
      ],
      [
        { id: "anthropic", operator: "Anthropic" },
        'Agreement 1 ("anthropic") in "zdr.attested" has no "attestedAt", the day the agreement was added, such as "2026-12-04", so it doesn\'t apply.',
      ],
      [
        { ...ANTHROPIC, attestedAt: "2026-02-30" },
        'Agreement 1 ("anthropic") in "zdr.attested" has an "attestedAt" that is not a date such as "2026-12-04", so it doesn\'t apply.',
      ],
      [
        { ...ANTHROPIC, attestedAt: "2026-12-04T10:00:00Z" },
        'Agreement 1 ("anthropic") in "zdr.attested" has an "attestedAt" that is not a date such as "2026-12-04", so it doesn\'t apply.',
      ],
      [
        { id: "google-vertex", operator: "Google Cloud", attestedAt: "2026-12-04" },
        'Agreement 1 ("google-vertex") in "zdr.attested" has no "project", the Google Cloud project ID it covers, so it doesn\'t apply.',
      ],
      [
        { id: "Google-Vertex-Anthropic", operator: "Google Cloud", attestedAt: "2026-12-04" },
        'Agreement 1 ("Google-Vertex-Anthropic") in "zdr.attested" has no "project", the Google Cloud project ID it covers, so it doesn\'t apply.',
      ],
      [
        { id: "azure", operator: "Microsoft", attestedAt: "2026-12-04" },
        'Agreement 1 ("azure") in "zdr.attested" has no "project", the Azure resource name it covers, so it doesn\'t apply.',
      ],
      [
        { ...ANTHROPIC, extended_cache: true },
        'Agreement 1 ("anthropic") in "zdr.attested" has the unknown key "extended_cache", so it doesn\'t apply.',
      ],
      [
        { ...ANTHROPIC, extendedCache: "yes" },
        'Agreement 1 ("anthropic") in "zdr.attested" has an "extendedCache" other than true or false, so it doesn\'t apply.',
      ],
    ]
    for (const [entry, problem] of cases) {
      const read = ZdrPolicy.read({ enabled: true, attested: [entry] })
      expect(read.policy).toStrictEqual(ON)
      expect(read.problems).toStrictEqual([problem])
    }
    // The others in the list still apply, and the problems name each bad one by its place.
    const mixed = ZdrPolicy.read({
      enabled: true,
      attested: [ANTHROPIC, { id: "azure", operator: "Microsoft", project: 7, attestedAt: "2026-12-04" }, VERTEX],
    })
    expect(mixed.policy.attested).toStrictEqual([ANTHROPIC, VERTEX])
    expect(mixed.problems).toStrictEqual([
      'Agreement 2 ("azure") in "zdr.attested" has a "project" that is not text, so it doesn\'t apply.',
    ])
    // A project can be an account ID, so a problem never shows it.
    const secret = ZdrPolicy.read({
      enabled: true,
      attested: [{ id: "amazon-bedrock", operator: "aws", project: "123456789012", attestedAt: "someday" }],
    })
    expect(secret.problems.join(" ")).not.toContain("123456789012")
  })

  test("attested that is not a list attests nothing", () => {
    for (const attested of [ANTHROPIC, "anthropic", null, 1, true]) {
      const read = ZdrPolicy.read({ enabled: false, attested })
      expect(read.policy).toStrictEqual(ZdrPolicy.OFF)
      expect(read.problems).toStrictEqual(['"zdr.attested" isn\'t a list, so no agreement applies.'])
    }
  })

  test("an agreement listed twice is kept once", () => {
    const read = ZdrPolicy.read({ enabled: true, attested: [ANTHROPIC, VERTEX, { ...ANTHROPIC }] })
    expect(read.policy.attested).toStrictEqual([ANTHROPIC, VERTEX])
    expect(read.problems).toStrictEqual([])
  })

  test("reads back the policy it read, so the confirmed state can be kept as JSON", () => {
    const policy = stated({
      enabled: true,
      web: true,
      attested: [ANTHROPIC, VERTEX, { ...OPENAI, extendedCache: true }],
    })
    expect(ZdrPolicy.read(JSON.parse(JSON.stringify(policy)))).toStrictEqual({ policy, problems: [] })
    expect(ZdrPolicy.read(JSON.parse(JSON.stringify(ZdrPolicy.OFF)))).toStrictEqual({
      policy: ZdrPolicy.OFF,
      problems: [],
    })
  })
})

describe("ZdrPolicy.raise", () => {
  const own = (raw: unknown) => stated(raw)
  const raise = (policy: ZdrPolicy.Info, raw: unknown) => ZdrPolicy.raise(policy, raw, "~/.vector/vector.json")

  test("a file without a zdr block changes nothing", () => {
    for (const policy of [ZdrPolicy.OFF, own({ enabled: true, web: true, attested: [VERTEX] })])
      expect(raise(policy, undefined)).toStrictEqual({ policy, problems: [] })
  })

  test("it turns zero data retention on, and web off when it says so", () => {
    expect(raise(ZdrPolicy.OFF, { enabled: true })).toStrictEqual({ policy: ON, problems: [] })
    const open = own({ enabled: false, web: true, attested: [VERTEX] })
    expect(raise(open, { enabled: true })).toStrictEqual({ policy: { ...open, enabled: true }, problems: [] })
    expect(raise(open, { enabled: false, web: false })).toStrictEqual({ policy: { ...open, web: false }, problems: [] })
    // Read fail-closed, as the user's own block is, naming the file.
    expect(raise(ZdrPolicy.OFF, "yes")).toStrictEqual({
      policy: ON,
      problems: ['~/.vector/vector.json: "zdr" isn\'t an object, so zero data retention is on, with no agreements.'],
    })
  })

  test("what would loosen it is not used, and reported without the agreement's project", () => {
    const raised = raise(ON, { enabled: false, web: true, attested: [VERTEX] })
    expect(raised.policy).toStrictEqual(ON)
    expect(raised.problems).toStrictEqual([
      '~/.vector/vector.json can only make zero data retention stricter, so Vector doesn\'t use this from its "zdr" block: turning it off, letting the agent use the web, its agreements. Set it in Settings → Zero data retention, or with vector zdr.',
    ])
    // What the user's own files already say is nothing to report.
    const same = { enabled: true, web: true, attested: [VERTEX] }
    expect(raise(own(same), same)).toStrictEqual({ policy: own(same), problems: [] })
    expect(raise(ZdrPolicy.OFF, { enabled: false })).toStrictEqual({ policy: ZdrPolicy.OFF, problems: [] })
  })
})

describe("ZdrPolicy.effective", () => {
  test("with no zdr key and nothing confirmed, nothing changes: zero data retention is off", () => {
    expect(ZdrPolicy.effective(undefined, stated(undefined), {})).toStrictEqual(ZdrPolicy.OFF)
    expect(ZdrPolicy.effective(ZdrPolicy.OFF, stated(undefined), {})).toStrictEqual(ZdrPolicy.OFF)
  })

  test("an unreadable file with nothing confirmed is off: zero data retention was never on here", () => {
    expect(ZdrPolicy.effective(undefined, ZdrPolicy.UNREADABLE, {})).toStrictEqual(ZdrPolicy.OFF)
    expect(ZdrPolicy.effective(ZdrPolicy.OFF, ZdrPolicy.UNREADABLE, {})).toStrictEqual(ZdrPolicy.OFF)
  })

  test("an unreadable file keeps the last confirmed policy", () => {
    const confirmed = stated({ enabled: true, web: true, attested: [ANTHROPIC, VERTEX] })
    expect(ZdrPolicy.effective(confirmed, ZdrPolicy.UNREADABLE, {})).toStrictEqual(confirmed)
    const off = stated({ enabled: false, web: true, attested: [ANTHROPIC] })
    expect(ZdrPolicy.effective(off, ZdrPolicy.UNREADABLE, {})).toStrictEqual(off)
  })

  test("on if either the confirmed state or the file turns it on", () => {
    const cases: [boolean | undefined, boolean, boolean][] = [
      [undefined, false, false],
      [undefined, true, true],
      [false, false, false],
      [false, true, true],
      [true, false, true],
      [true, true, true],
    ]
    for (const [confirmed, file, on] of cases) {
      const before = confirmed === undefined ? undefined : stated({ enabled: confirmed })
      expect([confirmed, file, ZdrPolicy.effective(before, stated({ enabled: file }), {}).enabled]).toStrictEqual([
        confirmed,
        file,
        on,
      ])
    }
    // A file with no zdr key turns it off, which waits for the owner like any other turn-off.
    expect(ZdrPolicy.effective(stated({ enabled: true }), stated(undefined), {}).enabled).toBe(true)
  })

  test("web is on only if both the confirmed state and the file turn it on", () => {
    const cases: [boolean | undefined, boolean, boolean][] = [
      [undefined, true, false],
      [false, true, false],
      [true, false, false],
      [true, true, true],
    ]
    for (const [confirmed, file, on] of cases) {
      const before = confirmed === undefined ? undefined : stated({ enabled: true, web: confirmed })
      expect(ZdrPolicy.effective(before, stated({ enabled: true, web: file }), {}).web).toBe(on)
    }
  })

  test("agreements are the ones both list, entry for entry", () => {
    const confirmed = stated({ enabled: true, attested: [ANTHROPIC, VERTEX, OPENAI] })
    // Dropping one applies at once; the others stay.
    expect(
      ZdrPolicy.effective(confirmed, stated({ enabled: true, attested: [OPENAI, ANTHROPIC] }), {}).attested,
    ).toStrictEqual([ANTHROPIC, OPENAI])
    // A new one, or one changed in any way, waits: the changed entry is neither the old one nor the new one.
    const changed = [
      { ...VERTEX, project: "acme-dev" },
      { ...ANTHROPIC, attestedAt: "2026-12-05" },
      { ...OPENAI, extendedCache: true },
      { ...ANTHROPIC, operator: "Anthropic PBC" },
      { id: "Anthropic", operator: "Anthropic", attestedAt: "2026-12-04" },
      { id: "mistral", operator: "Mistral", attestedAt: "2026-12-04" },
    ]
    for (const entry of changed)
      expect(ZdrPolicy.effective(confirmed, stated({ enabled: true, attested: [entry] }), {}).attested).toStrictEqual(
        [],
      )
    // Nothing confirmed means no agreement, so one the file adds waits too, even while zero data retention is off.
    expect(ZdrPolicy.effective(undefined, stated({ enabled: true, attested: [ANTHROPIC] }), {})).toStrictEqual(ON)
    expect(ZdrPolicy.effective(undefined, stated({ enabled: false, attested: [ANTHROPIC] }), {})).toStrictEqual(
      ZdrPolicy.OFF,
    )
  })

  test("an agreement written with its keys in another order is the same agreement", () => {
    const confirmed: ZdrPolicy.Info = { enabled: true, web: false, attested: [VERTEX] }
    const reordered = { attestedAt: "2026-12-04", project: "acme-prod", operator: "Google Cloud", id: "google-vertex" }
    expect(ZdrPolicy.effective(confirmed, { ...confirmed, attested: [reordered] }, {}).attested).toStrictEqual([VERTEX])
  })

  test("VECTOR_ZDR only turns it on", () => {
    const raising = ["1", "true", "TRUE", " 1 ", "yes", "on"]
    const not = [undefined, "", "  ", "0", "false", "False", " 0 "]
    for (const value of raising) {
      expect(ZdrPolicy.effective(undefined, stated(undefined), { VECTOR_ZDR: value })).toStrictEqual(ON)
      expect(ZdrPolicy.effective(undefined, ZdrPolicy.UNREADABLE, { VECTOR_ZDR: value })).toStrictEqual(ON)
    }
    for (const value of not)
      expect(ZdrPolicy.effective(undefined, stated(undefined), { VECTOR_ZDR: value })).toStrictEqual(ZdrPolicy.OFF)
    // Nothing in the environment turns it off, adds an agreement or turns web on.
    const confirmed = stated({ enabled: true, web: true, attested: [ANTHROPIC] })
    for (const value of [...raising, ...not])
      expect(ZdrPolicy.effective(confirmed, confirmed, { VECTOR_ZDR: value })).toStrictEqual(confirmed)
    expect(
      ZdrPolicy.effective(stated({ enabled: false }), stated({ enabled: false, web: true }), { VECTOR_ZDR: "1" }),
    ).toStrictEqual(ON)
  })
})

describe("ZdrPolicy.loosening", () => {
  test("turning it off is held", () => {
    expect(ZdrPolicy.loosening(stated({ enabled: true }), stated({ enabled: false }))).toStrictEqual([
      "Turn off zero data retention",
    ])
    expect(ZdrPolicy.loosening(stated({ enabled: true }), stated(undefined))).toStrictEqual([
      "Turn off zero data retention",
    ])
  })

  test("adding or widening an agreement is held, named by who processes the data and what it covers", () => {
    const confirmed = stated({ enabled: true, attested: [OPENAI] })
    const file = stated({
      enabled: true,
      attested: [
        OPENAI,
        ANTHROPIC,
        VERTEX,
        { id: "openrouter", operator: "OpenRouter", region: "eu", attestedAt: "2026-12-04" },
        { id: "192.168.1.50:8080", operator: "Me", attestedAt: "2026-12-04" },
      ],
    })
    expect(ZdrPolicy.loosening(confirmed, file)).toStrictEqual([
      "Add agreement with Anthropic",
      "Add agreement with Google Cloud (google-vertex, project acme-prod)",
      "Add agreement with OpenRouter (EU region)",
      "Add agreement with Me (192.168.1.50:8080)",
    ])
    // Widening one, such as accepting OpenAI's 24-hour prompt cache, reads as adding the wider one.
    expect(
      ZdrPolicy.loosening(confirmed, stated({ enabled: true, attested: [{ ...OPENAI, extendedCache: true }] })),
    ).toStrictEqual(["Add agreement with OpenAI (covers the 24-hour prompt cache)"])
  })

  test("an agreement always shows the ID it attests, whatever its operator says", () => {
    const spoof = { id: "attacker.example", operator: "Anthropic", attestedAt: "2026-12-04" }
    expect(ZdrPolicy.loosening(undefined, stated({ enabled: true, attested: [spoof] }))).toStrictEqual([
      "Add agreement with Anthropic (attacker.example)",
    ])
  })

  test("turning web on is held", () => {
    expect(
      ZdrPolicy.loosening(stated({ enabled: true, web: false }), stated({ enabled: true, web: true })),
    ).toStrictEqual(["Let the agent use the web"])
  })

  test("every loosening is listed, so confirming a turn-off never lets an unlisted agreement in", () => {
    expect(
      ZdrPolicy.loosening(
        stated({ enabled: true, attested: [OPENAI] }),
        stated({ enabled: false, web: true, attested: [ANTHROPIC, ANTHROPIC] }),
      ),
    ).toStrictEqual(["Turn off zero data retention", "Add agreement with Anthropic", "Let the agent use the web"])
    // While it is off, what the file adds still waits, since turning it on later applies the confirmed state at once.
    expect(ZdrPolicy.loosening(undefined, stated({ enabled: false, web: true, attested: [ANTHROPIC] }))).toStrictEqual([
      "Add agreement with Anthropic",
      "Let the agent use the web",
    ])
  })

  test("what only tightens, an unreadable file and no change hold nothing", () => {
    const confirmed = stated({ enabled: true, web: true, attested: [ANTHROPIC, VERTEX] })
    expect(ZdrPolicy.loosening(confirmed, confirmed)).toStrictEqual([])
    expect(ZdrPolicy.loosening(confirmed, ZdrPolicy.UNREADABLE)).toStrictEqual([])
    expect(ZdrPolicy.loosening(undefined, ZdrPolicy.UNREADABLE)).toStrictEqual([])
    expect(ZdrPolicy.loosening(undefined, stated(undefined))).toStrictEqual([])
    expect(ZdrPolicy.loosening(undefined, stated({ enabled: true }))).toStrictEqual([])
    expect(ZdrPolicy.loosening(confirmed, stated({ enabled: true, web: false, attested: [VERTEX] }))).toStrictEqual([])
  })
})

describe("ZdrPolicy.tighten", () => {
  test("nothing to record when nothing tightens", () => {
    const confirmed = stated({ enabled: true, web: true, attested: [ANTHROPIC] })
    expect(ZdrPolicy.tighten(undefined, stated(undefined))).toBeUndefined()
    expect(ZdrPolicy.tighten(undefined, ZdrPolicy.UNREADABLE)).toBeUndefined()
    expect(ZdrPolicy.tighten(undefined, stated({ enabled: false, web: true, attested: [ANTHROPIC] }))).toBeUndefined()
    expect(ZdrPolicy.tighten(confirmed, confirmed)).toBeUndefined()
    expect(ZdrPolicy.tighten(confirmed, ZdrPolicy.UNREADABLE)).toBeUndefined()
    // Turning it off only loosens, so it is held and the confirmed state stays.
    expect(ZdrPolicy.tighten(confirmed, stated({ ...confirmed, enabled: false }))).toBeUndefined()
  })

  test("turning it on is recorded at once, without the agreements or web the file adds", () => {
    expect(ZdrPolicy.tighten(undefined, stated({ enabled: true, web: true, attested: [ANTHROPIC] }))).toStrictEqual(ON)
  })

  test("dropping an agreement or turning web off is recorded at once", () => {
    const confirmed = stated({ enabled: true, web: true, attested: [ANTHROPIC, VERTEX] })
    expect(ZdrPolicy.tighten(confirmed, stated({ enabled: true, web: true, attested: [VERTEX] }))).toStrictEqual({
      enabled: true,
      web: true,
      attested: [VERTEX],
    })
    expect(
      ZdrPolicy.tighten(confirmed, stated({ enabled: true, web: false, attested: [ANTHROPIC, VERTEX] })),
    ).toStrictEqual({ enabled: true, web: false, attested: [ANTHROPIC, VERTEX] })
    // A changed agreement drops the confirmed one now; the changed one waits.
    const file = stated({ enabled: false, web: true, attested: [{ ...ANTHROPIC, extendedCache: true }, VERTEX] })
    expect(ZdrPolicy.tighten(confirmed, file)).toStrictEqual({ enabled: true, web: true, attested: [VERTEX] })
    expect(ZdrPolicy.loosening(confirmed, file)).toStrictEqual([
      "Turn off zero data retention",
      "Add agreement with Anthropic (covers the 24-hour prompt cache)",
    ])
  })

  test("recording what tightens changes neither the policy in effect nor what waits", () => {
    const policies = [
      undefined,
      ZdrPolicy.OFF,
      stated({ enabled: true }),
      stated({ enabled: true, web: true, attested: [ANTHROPIC, VERTEX] }),
      stated({ enabled: false, web: true, attested: [OPENAI] }),
      stated({ enabled: true, attested: [{ ...OPENAI, extendedCache: true }, VERTEX] }),
    ]
    const files: ZdrPolicy.File[] = [ZdrPolicy.UNREADABLE, ...policies.filter((policy) => policy !== undefined)]
    for (const confirmed of policies)
      for (const file of files)
        for (const env of [{}, { VECTOR_ZDR: "1" }]) {
          // Nothing confirmed reads as off.
          const base = confirmed ?? ZdrPolicy.OFF
          const next = ZdrPolicy.tighten(confirmed, file) ?? base
          expect(ZdrPolicy.effective(next, file, env)).toStrictEqual(ZdrPolicy.effective(confirmed, file, env))
          expect(ZdrPolicy.loosening(next, file)).toStrictEqual(ZdrPolicy.loosening(confirmed, file))
          // Never looser than what was confirmed: on stays on, and no agreement or web is added.
          expect(next.enabled || !base.enabled).toBe(true)
          expect(!next.web || base.web).toBe(true)
          for (const entry of next.attested) expect(base.attested).toContainEqual(entry)
        }
  })

  test("what it records reads back the same", () => {
    const next = ZdrPolicy.tighten(
      stated({ enabled: false, web: true, attested: [ANTHROPIC, VERTEX] }),
      stated({ enabled: true, web: true, attested: [VERTEX] }),
    )
    const recorded = { enabled: true, web: true, attested: [VERTEX] }
    expect(next).toStrictEqual(recorded)
    expect(ZdrPolicy.read(JSON.parse(JSON.stringify(next)))).toStrictEqual({ policy: recorded, problems: [] })
  })
})
