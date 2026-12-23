// Settings > Agents (U42A): the words of the Settings-General board's agents page and of today's Subagents page.
export const settingsSubagents = {
  "vxs.settings.subagents.title": "Subagents and subagent specialists",
  "vxs.settings.subagents.subtitle":
    "Vector's agent can hand independent parts of a task to other agents and keep working. There are two kinds, and you will see both in the chat and in Background tasks.",

  "vxs.settings.subagents.kinds": "Subagents",
  "vxs.settings.subagents.kinds.text": "Turn either kind off and the agent does that work itself.",
  "vxs.settings.subagents.general": "General subagents",
  "vxs.settings.subagents.general.text":
    "Helpers with the agent's own tools and permissions. It starts them for independent parts of a task, such as reading several areas of the code at once.",
  "vxs.settings.subagents.specialists": "Subagent specialists",
  "vxs.settings.subagents.specialists.text":
    "Named agents with one focus each, such as Review or Test, and only the permissions that focus needs. The agent picks one when the job fits.",
  "vxs.settings.subagents.specialists.list.text":
    "Named agents with one focus each and the permissions to match. To ask for one yourself, type @ and its name in the composer.",
  "vxs.settings.subagents.specialists.off": "Specialists are off, so the agent does this work itself.",
  "vxs.settings.subagents.readOnly": "read-only",

  "vxs.settings.subagents.explore": "Finds where things live in the repository and reports back.",
  "vxs.settings.subagents.review": "Reads a change the way a reviewer would and lists what to fix.",
  "vxs.settings.subagents.test": "Writes and runs tests for the code it is given.",
  "vxs.settings.subagents.debug": "Reproduces a failure, narrows it down and proposes a fix.",
  "vxs.settings.subagents.security": "Looks for unsafe input handling, leaked secrets and risky permissions.",
  "vxs.settings.subagents.performance": "Measures slow paths and suggests changes that hold up under load.",

  "vxs.settings.subagents.limits": "Limits",
  "vxs.settings.subagents.limits.text":
    "Ceilings for one request. The agent waits for a free slot when it reaches one.",
  "vxs.settings.subagents.running": "At once",
  "vxs.settings.subagents.running.text": "How many subagents can work at the same time.",
  "vxs.settings.subagents.perRequest": "Per request",
  "vxs.settings.subagents.perRequest.text": "How many subagents one request can start in all.",
  "vxs.settings.subagents.spend": "Spend ceiling",
  "vxs.settings.subagents.spend.codium": "On your Codium plan, subagents use this month's Codium like the agent does.",
  "vxs.settings.subagents.default": "Default",

  "vxs.settings.subagents.workflows": "Workflows",
  "vxs.settings.subagents.workflows.text": "A workflow runs many subagents in stages.",
  "vxs.settings.subagents.workflows.switch":
    "Let the agent run workflows, and let you start saved ones with /workflow. Off removes the workflow tool.",
  "vxs.settings.subagents.before": "Before a run",
  "vxs.settings.subagents.before.text": "Whether a plan within these limits waits for your approval.",
  "vxs.settings.subagents.before.ask": "Wait for my approval",
  "vxs.settings.subagents.before.allow": "Start right away",

  "vxs.settings.subagents.tools": "Connected tools",
  "vxs.settings.subagents.tools.text": "Every tool the agent can reach, where it runs and where it sends code.",
  "vxs.settings.subagents.tools.summary": "{{repository}} · {{count}} tools · {{local}} run on this computer",
  "vxs.settings.subagents.tools.open": "Open",
  "vxs.settings.subagents.tools.here": "Members and review settings",
  "vxs.settings.subagents.tools.here.text": "The connected tools and their review settings, on this page.",
  "vxs.settings.subagents.tools.show": "Show",
  "vxs.settings.subagents.tools.hide": "Hide",

  "vxs.settings.subagents.more": "More specialists",
  "vxs.settings.subagents.more.note":
    "Explore, Review, Security and Judge can read your repository and run checks, but cannot edit it. In Plan mode, Vector uses only Explore, Review and Security, and with Judge off it skips the LLM-as-a-judge check. A specialist you turn off leaves the @ list and Vector stops calling it, but Vectorscope still reviews with Review and Security. Specialists keep working when General subagents is off. Agents you define yourself count as subagent specialists too, and these switches leave them alone.",
  "vxs.settings.subagents.exact": "Exact limits",
  "vxs.settings.subagents.exact.text":
    "How many subagents run at once in a conversation, how many one request may start, and what they may spend together. A repository may only lower the counts, and never sets the spend ceiling. Saving reloads the engine, so Vector asks first when something is running.",
  "vxs.settings.subagents.exact.save": "Save limits",
  "vxs.settings.subagents.reset": "Reset to defaults",
  "vxs.settings.subagents.runLimits": "Workflow limits",
  "vxs.settings.subagents.runLimits.text":
    "A plan past these limits, one that follows web or MCP content, or one an agent's program asked for, asks every time, whatever you choose above.",
  "vxs.settings.subagents.runLimits.save": "Save workflow limits",
  "vxs.settings.subagents.playbooks": "Playbooks",
  "vxs.settings.subagents.vectorscope": "Vectorscope review",
  "vxs.settings.subagents.vectorscope.text": "The model and switch for the reviews Vectorscope runs itself.",

  "vxs.settings.subagents.about": "How subagents work",
  "vxs.settings.subagents.about.general":
    "Vector's agent hands independent, substantial parts of a task to general-purpose subagents that run in parallel. Turn this off to keep that work in the main agent; subagent specialists still work. A change stops background commands and lets work in progress finish with the current setting, so Vector asks first when something is running.",
  "vxs.settings.subagents.about.specialists":
    "Turning all specialists off keeps their work in the main agent. Build, Plan, general subagents and agents you define yourself are not changed, and Vector's own helpers, such as a Vectorscope review, keep working.",
  "vxs.settings.subagents.about.terminal": "In the terminal",
  "vxs.settings.subagents.about.terminal.text":
    "The terminal reads its own config file. To turn subagents off there, set agent.general.disable to true in ~/.config/vector/vector.json (%USERPROFILE%\\.config\\vector\\vector.json on Windows), or the specialist's own name for a subagent specialist, for example agent.review.disable. It takes effect the next time you start Vector in the terminal. The same settings in a repository's vector.json turn them off for that repository everywhere, whatever these switches say.",
  "vxs.settings.subagents.about.when": "When Vector uses them",
  "vxs.settings.subagents.about.when.text":
    "When Vector decides it is worth it, on Work and Thorough requests: an independent part that is substantial, broad research that would flood the main agent's context, or new work you send while it is busy.",
  "vxs.settings.subagents.about.when.legacy":
    "When splitting the work costs less than doing it: a substantial independent part, roughly five or more files or a long check-and-repair loop, or broad research that would flood the main agent's context. Each Subagent starts fresh and re-reads what it needs, so ordinary multi-file changes the main agent does itself.",
  "vxs.settings.subagents.about.where": "Where they work",
  "vxs.settings.subagents.about.where.text":
    "In this checkout, or in its own worktree when the agent asks for one. They report to the main agent, not to you.",
  "vxs.settings.subagents.about.where.legacy":
    "In this session's checkout, with the main agent's tools. They report to the main agent, not to you.",
  "vxs.settings.subagents.about.see": "Where you see them",
  "vxs.settings.subagents.about.see.text":
    "A card in the chat where each one started, and a row in Background tasks while it runs and after it finishes.",
  "vxs.settings.subagents.about.many": "How many",
  "vxs.settings.subagents.about.many.legacy":
    "One for each independent part of a big task, with no cap. When more than six are running at once, Vector tells you how many.",
  "vxs.settings.subagents.about.deep": "How deep",
  "vxs.settings.subagents.about.deep.text": "One level by default, two at most.",
  "vxs.settings.subagents.about.deep.legacy": "One level by default; subagents cannot start subagents of their own.",
  "vxs.settings.subagents.about.update": "Update this engine",
  "vxs.settings.subagents.about.update.text":
    "This engine predates 1.99.113. Updated, it hands parts of ordinary work to subagents, caps how many run at once and their spend, and runs workflows.",
  "vxs.settings.subagents.about.marks": "How Background tasks marks them",
  "vxs.settings.subagents.about.marks.text":
    "Each agent is one mark: a square for a subagent, a dot for a subagent specialist. Its colour says where it is.",
  "vxs.settings.subagents.about.marks.label": "Status colours",
  "vxs.settings.subagents.status.running": "Running",
  "vxs.settings.subagents.status.waiting": "Waiting on you",
  "vxs.settings.subagents.status.done": "Done",
  "vxs.settings.subagents.status.failed": "Failed",
  "vxs.settings.subagents.status.pending": "Not started",

  "vxs.settings.subagents.failed": "Could not read this setting. Reopen Settings to try again.",
  "vxs.settings.subagents.reading": "Loading…",
  "vxs.settings.subagents.saveFailed": "Could not save your change",
  "vxs.settings.subagents.saveFailed.one": "{{names}} is back to the saved setting. {{error}}",
  "vxs.settings.subagents.saveFailed.other": "{{names}} are back to the saved setting. {{error}}",
  "vxs.settings.subagents.and": "{{list}} and {{last}}",
  "vxs.settings.subagents.cancel": "Cancel",
  "vxs.settings.subagents.anyway.on": "Turn on anyway",
  "vxs.settings.subagents.anyway.off": "Turn off anyway",
  "vxs.settings.subagents.anyway.save": "Save anyway",
  "vxs.settings.subagents.ask.general.on": "Turn general subagents on?",
  "vxs.settings.subagents.ask.general.off": "Turn general subagents off?",
  "vxs.settings.subagents.ask.all.on": "Turn all subagent specialists on?",
  "vxs.settings.subagents.ask.all.off": "Turn all subagent specialists off?",
  "vxs.settings.subagents.ask.one.on": "Turn the {{name}} specialist on?",
  "vxs.settings.subagents.ask.one.off": "Turn the {{name}} specialist off?",
  "vxs.settings.subagents.ask.workflows.on": "Turn workflows on?",
  "vxs.settings.subagents.ask.workflows.off": "Turn workflows off?",
  "vxs.settings.subagents.ask.limits": "Save subagent limits?",
  "vxs.settings.subagents.ask.limits.reset": "Reset subagent limits?",
  "vxs.settings.subagents.ask.mode": "Change when workflows ask?",
  "vxs.settings.subagents.ask.run": "Save workflow limits?",
  "vxs.settings.subagents.ask.run.reset": "Reset workflow limits?",
}
