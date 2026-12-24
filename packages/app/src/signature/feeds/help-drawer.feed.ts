// Keeps the server of the session or draft on screen for the Help drawer, also while that is closed
// (screens/help-drawer/servers.ts).
import { defineFeed } from "../registry/feeds"
import { followServer } from "../screens/help-drawer/servers"

export default defineFeed({ id: "help-drawer", run: followServer })
