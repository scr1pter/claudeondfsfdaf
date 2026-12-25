// The desktop app's own browser agent and browser bridge, bundled for Electron by support.ts (startDesktop). Only the
// main-process modules the agent browser runs on: nothing of the desktop's startup, its engine or its windows.
export { startBrowserBridge } from "../../../../desktop/src/main/browser-bridge"
export {
  readBrowserAgentLogs,
  runBrowserAgent,
  runPreviewInspect,
  setActivityTargets,
} from "../../../../desktop/src/main/browser-agent"
