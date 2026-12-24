// Vectorscope while its screen is closed: the sidebar's count of open pull requests, a running review in Live, and the
// review itself, which this window keeps running wherever the person goes.
import { provideLiveSource } from "../data/live-items"
import { provideSidebarFacts } from "../data/sidebar-facts"
import { defineFeed } from "../registry/feeds"
import { createVectorscope, provideVectorscope } from "../screens/vectorscope/state"

export default defineFeed({
  id: "vectorscope",
  run: (ctx) => {
    const state = createVectorscope(ctx)
    provideVectorscope(state)
    provideSidebarFacts(() => ({ vectorscopeOpen: state.openCount() }))
    provideLiveSource(state.live)
  },
})
