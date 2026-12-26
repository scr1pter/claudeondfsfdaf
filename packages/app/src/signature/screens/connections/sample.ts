// Dev builds only: what the board shows and a web build cannot read (the desktop's Hands, cloud computer and GitHub
// readers, a pull request review, plugins with neutral names). The gate's states seed it under `connections` in the
// frame's sample; a production build never reads it. It stands in for the readers, so the rows are still built by
// connections-model.ts.
import type { PluginDef } from "@/components/plugins/catalog"
import { signatureSample, type SignatureSample } from "../../data/sample"
import type { AutoReviewSource, CloudSource, HandsSource, Sources } from "./connections-model"

export type ConnectionsSample = {
  hands?: HandsSource
  cloud?: CloudSource
  autoReview?: AutoReviewSource
  lastReview?: Sources["lastReview"]
  plugins?: PluginDef[]
  /** How many plugins the catalog has, when it is more than the ones listed here. */
  available?: number
}

export function connectionsSample(): ConnectionsSample {
  const sample: SignatureSample & { connections?: ConnectionsSample } = signatureSample()
  return sample.connections ?? {}
}
