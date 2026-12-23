// Opens Getting started by itself after a first start (screens/getting-started/first-start.ts).
import { defineFeed } from "../registry/feeds"
import { openOnFirstStart } from "../screens/getting-started/first-start"

export default defineFeed({ id: "getting-started", run: openOnFirstStart })
