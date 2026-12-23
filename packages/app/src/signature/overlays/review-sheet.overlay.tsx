// The review of an agent's isolated work (U26C). `review-sheet` opens through its door, from every "Review" of an
// agent. `selective-review` opens with { run } or { workspace }, for the coordinated runs drawer.
import { defineOverlay } from "../registry/overlays"
import { ReviewSheet } from "../screens/workflows/review/review-sheet"
import { SelectiveReview } from "../screens/workflows/review/selective-review"

export default [
  defineOverlay({ id: "review-sheet", component: ReviewSheet }),
  defineOverlay({ id: "selective-review", component: SelectiveReview }),
]
