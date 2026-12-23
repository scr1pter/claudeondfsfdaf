// Settings › General, Providers & keys, Appearance and Browser (U37). Rows that say what today's dialog says use
// today's keys (settings.general.*, provider.*); these are the words the Settings-General board adds or changes.
export const settingsGeneral = {
  "vxs.settings.general.title": "General",
  "vxs.settings.general.subtitle":
    "Manage what Vector does while it works, diagnostics, verification defaults, and the terminal shell. Memory has a page of its own.",
  "vxs.settings.general.working": "While Vector works",
  "vxs.settings.general.working.text":
    "What a message you send, and Stop, do while Vector is working. These apply on this device only.",
  "vxs.settings.general.crash": "Crash diagnostics",
  "vxs.settings.general.crash.text": "Optional technical error reports. Disabled until you explicitly enable them.",
  "vxs.settings.general.crash.share": "Share crash diagnostics",
  "vxs.settings.general.crash.share.text":
    "Send Vector's version, operating system, and stack traces to Vector's crash reporting service when the interface crashes. Request, user, breadcrumb, and extra fields are removed; repository files, prompts, terminal output, and provider credentials are not intentionally attached.",
  "vxs.settings.general.crash.on": "Crash diagnostics enabled.",
  "vxs.settings.general.crash.off": "Crash diagnostics disabled.",
  "vxs.settings.general.crash.failed": "Could not save the diagnostics preference on this device.",
  "vxs.settings.general.usage": "Usage counts",
  "vxs.settings.general.usage.text":
    "Counted under a random install ID, and your Vector account when you are signed in. On by default.",
  "vxs.settings.general.usage.share": "Share usage counts",
  "vxs.settings.general.usage.share.text":
    "Sends daily session counts and your token use by model, with your app version and OS. Never your prompts, code or files.",
  "vxs.settings.general.usage.on": "Usage counts enabled.",
  "vxs.settings.general.usage.off": "Usage counts disabled.",
  "vxs.settings.general.usage.failed": "Could not save the usage counts preference.",
  "vxs.settings.general.data": "Local data",
  "vxs.settings.general.data.text": "Preferences stored on this device. Repository files are never touched.",
  "vxs.settings.general.data.restore": "Restore default settings",
  "vxs.settings.general.data.restored": "Vector preferences restored.",
  "vxs.settings.general.verified": "Verified completion",
  "vxs.settings.general.verified.text":
    "Have Vector prove its work matches what you asked before it reports done.",
  "vxs.settings.general.routing": "Automatic model routing",
  "vxs.settings.general.routing.text":
    "Let Vector switch to a stronger model when it judges a task complex. This spends your own provider key at that model's rate, which can be many times higher than the one you picked. Off by default; the composer always shows the model actually in use.",
  "vxs.settings.general.judge": "LLM-as-a-judge",
  "vxs.settings.general.judge.text":
    "When Vector finishes a task that changed files, a separate judge compares the result against your request. On a failed verdict Vector repairs it and the judge looks again, up to three rounds. Choose below which tasks it checks; greetings and questions are never judged. Costs extra model calls.",
  "vxs.settings.general.scope": "Tasks the judge checks",
  "vxs.settings.general.scope.text":
    'Large tasks are the ones Vector runs as Thorough: when you ask it to be thorough, or when the agent raises an exceptionally hard request to Thorough. Ordinary work, even when Vector hands parts of it to subagents, is checked only with "Every task that changes files", which also covers small fixes.',
  "vxs.settings.general.scope.thorough": "Large tasks",
  "vxs.settings.general.scope.changes": "Every task that changes files",
  "vxs.settings.general.terminal": "Terminal",
  "vxs.settings.general.terminal.text": "The terminal and the composer's shell mode both use this shell.",
}
