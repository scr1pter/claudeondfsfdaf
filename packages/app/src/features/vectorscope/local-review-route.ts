// Where "Review my changes" goes, kept apart from the Local reviews panel and its controller so the layout loads
// neither to decide it.

/**
 * Whether "Review my changes" opens Local reviews instead of the desktop review of uncommitted changes: only when the
 * owner turned VectorScope on and the engine can run a local review on its host (vectorscopeRuns, which an engine
 * without the pinned-directory adapter does not report). Elsewhere that panel could never start a review, while the
 * desktop review works on every platform.
 */
export function localReviewOpensChanges(input: { vectorscope?: boolean; runs?: boolean }) {
  return input.vectorscope === true && input.runs === true
}
