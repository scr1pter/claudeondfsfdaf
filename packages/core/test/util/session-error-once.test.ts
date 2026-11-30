import { describe, expect, test } from "bun:test"
import { showSessionErrorOnce } from "../../src/util/session-error-once"

const refusal = 'Agent not found: "quick".'

describe("showSessionErrorOnce", () => {
  test("shows a refusal once whichever of the reply and the session's error arrives first", () => {
    expect(showSessionErrorOnce("event", "ses_event_first", refusal, 1_000)).toBe(true)
    expect(showSessionErrorOnce("reply", "ses_event_first", refusal, 1_200)).toBe(false)

    expect(showSessionErrorOnce("reply", "ses_reply_first", refusal, 1_000)).toBe(true)
    expect(showSessionErrorOnce("event", "ses_reply_first", ` ${refusal}\n`, 1_200)).toBe(false)
  })

  test("still shows each of several errors from one channel, such as a run failing twice", () => {
    expect(showSessionErrorOnce("event", "ses_repeated", "Rate limited.", 1_000)).toBe(true)
    expect(showSessionErrorOnce("event", "ses_repeated", "Rate limited.", 2_000)).toBe(true)
    expect(showSessionErrorOnce("reply", "ses_repeated_reply", "Network error.", 1_000)).toBe(true)
    expect(showSessionErrorOnce("reply", "ses_repeated_reply", "Network error.", 2_000)).toBe(true)
  })

  test("pairs only the same text for the same session, within a few seconds", () => {
    expect(showSessionErrorOnce("event", "ses_one", refusal, 1_000)).toBe(true)
    expect(showSessionErrorOnce("reply", "ses_two", refusal, 1_100)).toBe(true)
    expect(showSessionErrorOnce("reply", "ses_one", "Command not found.", 1_200)).toBe(true)
    expect(showSessionErrorOnce("reply", "ses_one", refusal, 20_000)).toBe(true)
  })

  test("a second refusal after a pair is shown again", () => {
    expect(showSessionErrorOnce("event", "ses_again", refusal, 1_000)).toBe(true)
    expect(showSessionErrorOnce("reply", "ses_again", refusal, 1_100)).toBe(false)
    expect(showSessionErrorOnce("event", "ses_again", refusal, 1_500)).toBe(true)
    expect(showSessionErrorOnce("reply", "ses_again", refusal, 1_600)).toBe(false)
  })
})
