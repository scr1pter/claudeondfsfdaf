// Gives the sidebar back when the window was reloaded, closed or quit in the middle of the quick tour, on whatever
// route it opens next.
import { defineFeed } from "../registry/feeds"
import { returnSidebarAfterRestart } from "../screens/walkthrough/sidebar-loan"

export default defineFeed({ id: "walkthrough", run: returnSidebarAfterRestart })
