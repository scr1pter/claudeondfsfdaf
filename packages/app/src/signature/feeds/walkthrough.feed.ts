// Gives the sidebar back when the window was reloaded in the middle of the quick tour, on whatever route it opens.
import { defineFeed } from "../registry/feeds"
import { returnSidebarAfterReload } from "../screens/walkthrough/sidebar-loan"

export default defineFeed({ id: "walkthrough", run: returnSidebarAfterReload })
