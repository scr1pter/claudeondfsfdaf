import { expect, test } from "bun:test"
import { FREE_MODEL_TRAINING_DISCLAIMER } from "@vectordevai/core/free-model-choice"
import { FREE_MODEL_TRAINING_QUESTION } from "@/utils/free-model-policy-notice"
import { trainingParagraphs } from "./training-text"

test("the training question keeps every word; only the quote marks round the command become code", () => {
  const text = trainingParagraphs(FREE_MODEL_TRAINING_QUESTION.description)
  expect(text.lead).toBe(FREE_MODEL_TRAINING_DISCLAIMER)
  expect(text.command).toBe("vector models --decline-training")
  expect(`${text.lead} ${text.before}"${text.command}"${text.after}`).toBe(FREE_MODEL_TRAINING_QUESTION.description)
})

test("a text without the disclaimer or the command is shown whole", () => {
  expect(trainingParagraphs("Some other question.")).toEqual({
    lead: "",
    before: "Some other question.",
    command: "",
    after: "",
  })
})
