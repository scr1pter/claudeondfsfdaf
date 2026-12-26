// The training question's own words, cut where the Models board cuts them: what the provider may do, then what accepting
// covers, with the command as code. Nothing here adds, drops or changes a word; training-text.test.ts holds it to that.

import { FREE_MODEL_TRAINING_DISCLAIMER } from "@vectordevai/core/free-model-choice"

const COMMAND = /"(vector [^"]+)"/

export function trainingParagraphs(text: string) {
  const lead = text.startsWith(FREE_MODEL_TRAINING_DISCLAIMER) ? FREE_MODEL_TRAINING_DISCLAIMER : ""
  const [before = "", command = "", after = ""] = text.slice(lead.length).trim().split(COMMAND)
  return { lead, before, command, after }
}
