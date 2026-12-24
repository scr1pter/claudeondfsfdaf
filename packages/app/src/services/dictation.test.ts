import { afterEach, describe, expect, test } from "bun:test"
import { ZdrCopy } from "@vectordevai/core/zdr/copy"
import { createVoiceTurnDetector, dictationOff, startDictation } from "./dictation"

describe("voice turn endpointing", () => {
  test("waits through room noise and ends after sustained speech followed by silence", () => {
    const detector = createVoiceTurnDetector({ silenceMs: 900, minimumVoiceMs: 120, minimumSpeechMs: 260 })

    expect(detector.sample(0.004, 0)).toBe("waiting")
    expect(detector.sample(0.005, 100)).toBe("waiting")
    expect(detector.sample(0.03, 200)).toBe("waiting")
    expect(detector.sample(0.032, 340)).toBe("speaking")
    expect(detector.sample(0.028, 620)).toBe("speaking")
    expect(detector.sample(0.004, 1_300)).toBe("speaking")
    expect(detector.sample(0.004, 1_600)).toBe("complete")
  })

  test("does not treat a short noise spike as a spoken turn", () => {
    const detector = createVoiceTurnDetector({ silenceMs: 700, minimumVoiceMs: 160 })

    expect(detector.sample(0.04, 0)).toBe("waiting")
    expect(detector.sample(0.003, 90)).toBe("waiting")
    expect(detector.sample(0.003, 1_000)).toBe("waiting")
  })
})

describe("dictation in the browser under zero data retention", () => {
  const scope = globalThis as { webkitSpeechRecognition?: unknown }
  const window = globalThis.window as { api?: unknown }

  afterEach(() => {
    delete scope.webkitSpeechRecognition
    delete window.api
  })

  /** A browser's speech engine that writes down every time it listens. */
  function browser() {
    const listened: string[] = []
    scope.webkitSpeechRecognition = class {
      lang = ""
      start() {
        listened.push(this.lang)
      }
      stop() {}
      abort() {}
    }
    return listened
  }

  test("never listens while it is on, or while nothing says it is off, and says why", async () => {
    const listened = browser()
    const errors: string[] = []
    const start = (hold?: ZdrCopy.Hold) =>
      startDictation({ hold: async () => hold, onFinal: () => {}, onError: (message) => errors.push(message) })
    expect(await start("on")).toBeUndefined()
    expect(await start("started")).toBeUndefined()
    expect(await start("unknown")).toBeUndefined()
    expect(errors).toEqual([
      ZdrCopy.outside("dictation", "on"),
      ZdrCopy.outside("dictation", "started"),
      ZdrCopy.outside("dictation", "unknown"),
    ])
    expect(listened).toEqual([])
    expect(await start()).toBeDefined()
    expect(listened).toHaveLength(1)
  })

  test("the desktop app, which writes speech out on this computer, keeps it", () => {
    expect(dictationOff("on")).toBe(ZdrCopy.outside("dictation", "on"))
    expect(dictationOff(undefined)).toBeUndefined()
    window.api = {}
    expect(dictationOff("on")).toBeUndefined()
  })
})
