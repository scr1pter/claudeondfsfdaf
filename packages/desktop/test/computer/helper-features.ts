import type { Computer } from "@vectordevai/schema/computer"

/**
 * What each real helper's `hello` declares, in the order its sources merge it. The fakes serve exactly these lists, and
 * helper-features.test.ts reads them back from the Swift and C++ sources, so a test can never pass on a feature that
 * the shipped helper does not declare.
 */
export const HELPER_FEATURES: Record<"macos" | "windows", readonly Computer.HelperFeature[]> = {
  macos: [
    "capture.display",
    "capture.window",
    "capture.exclude",
    "capture.zoom",
    "ui.tree",
    "ui.actions",
    "ui.secureFieldDetect",
    "input.pointer",
    "input.keyboard",
    "input.unicode",
    "background",
    "apps.list",
    "apps.open",
    "apps.resolve",
    "program.launch",
    "cursor.position",
    "clipboard",
    "userInput.detect",
    "stop.esc",
    "stop.chord",
  ],
  windows: [
    "apps.list",
    "apps.open",
    "cursor.position",
    "apps.resolve",
    "program.launch",
    "capture.display",
    "capture.window",
    "capture.exclude",
    "capture.zoom",
    "input.pointer",
    "input.keyboard",
    "input.unicode",
    "ui.tree",
    "ui.actions",
    "ui.secureFieldDetect",
    "userInput.detect",
    "stop.esc",
    "stop.chord",
  ],
}
