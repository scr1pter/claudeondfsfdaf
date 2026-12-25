// Automations copy (U31B). Words from the Automations board; what it does not draw (a run in GitHub Actions, no
// scheduler on this device, a failed load) keeps today's words.
export const automations = {
  "vxs.automations.title": "Automations",
  "vxs.automations.count": "{{count}} scheduled",
  "vxs.automations.countPaused": "{{count}} scheduled · {{paused}} paused",
  "vxs.automations.none": "Nothing scheduled",
  "vxs.automations.new": "New automation",
  "vxs.automations.newTip": "Create an automation",
  "vxs.automations.close": "Close automations",

  "vxs.automations.head": "Work Vector repeats without you",
  "vxs.automations.intro":
    "An automation is one task Vector runs again and again on a schedule. Write the task, pick the repositories it runs in — and in each one whether it starts a new session or continues one you already have — then choose how often it repeats.",
  "vxs.automations.tile.across": "Across repositories",
  "vxs.automations.tile.acrossBody":
    "One task, one schedule, every repository you select. Each run reports back separately.",
  "vxs.automations.tile.sessions": "New or existing sessions",
  "vxs.automations.tile.sessionsBody":
    "Keep adding to a thread you already started, or open a fresh session for every run.",
  "vxs.automations.tile.away": "While you are away",
  "vxs.automations.tile.awayBody":
    "Vector stays in the tray after you close the window, so runs fire without you here.",
  "vxs.automations.missed":
    "Runs that fall due while Vector is fully closed are not replayed one by one — the next start catches up with a single run and says how many it skipped.",
  "vxs.automations.desktopOnly":
    "Automations run from the Vector desktop app, which keeps a scheduler alive in the tray. This surface activates once Vector connects to this workspace.",

  "vxs.automations.form.task": "What should Vector do, every time?",
  "vxs.automations.form.taskHint": "Summarise what changed since yesterday and open issues for anything broken",
  "vxs.automations.form.name": "Name (optional)",
  "vxs.automations.form.nameHint": "Morning repo brief",
  "vxs.automations.form.where": "Where it runs",
  "vxs.automations.form.noRepository": "Open a repository on this device first — an automation needs somewhere to run.",
  "vxs.automations.form.session": "1 session",
  "vxs.automations.form.sessions": "{{count}} sessions",
  "vxs.automations.form.eachRun": "Each run in {{name}}",
  "vxs.automations.form.eachRunNow": "Each run in {{name}}: {{choice}}",
  "vxs.automations.form.newSession": "Start a new session each run",
  "vxs.automations.form.continue": "Continue: {{title}}",
  "vxs.automations.form.repeat": "Repeat",
  "vxs.automations.form.once": "Once",
  "vxs.automations.form.daily": "Every day",
  "vxs.automations.form.weekdays": "Weekdays",
  "vxs.automations.form.weekly": "Weekly",
  "vxs.automations.form.day": "Day",
  "vxs.automations.form.dayNow": "Day: {{day}}",
  "vxs.automations.form.time": "Time",
  "vxs.automations.form.when": "When",
  "vxs.automations.form.cancel": "Cancel",
  "vxs.automations.form.create": "Create automation",
  "vxs.automations.form.creating": "Creating…",
  "vxs.automations.form.createTip": "Creates the automation",

  "vxs.automations.form.gone":
    "The session picked in {{name}} is not available any more, so each run there starts a new one.",

  "vxs.automations.model.instead": "Runs use {{model}}, because {{last}} can’t run here. {{provider}}: {{why}}",
  "vxs.automations.model.none":
    "{{last}} can’t run an automation. {{provider}}: {{why}} Choose another model in a session first.",
  "vxs.automations.model.chat":
    "“{{chat}}” uses {{model}}, which can’t run an automation. {{provider}}: {{why}} Send a message there with another model first.",
  "vxs.automations.model.chat.gone":
    "“{{chat}}” uses {{model}}, which is not connected here. Connect it, or send a message there with another model first.",
  "vxs.automations.model.chat.plan":
    "“{{chat}}” uses {{model}}, which your Codium plan does not include. Send a message there with another model first.",

  "vxs.automations.zdr.on": "Zero data retention is on. Until it is off, every run is refused before it starts.",
  "vxs.automations.zdr.unread":
    "Vector could not read zero data retention. While it is on, every run is refused before it starts.",
  "vxs.automations.zdr.next.on": "Zero data retention is on. Until it is off, runs are refused.",
  "vxs.automations.zdr.next.unread": "Runs are refused while zero data retention is on, and Vector could not read it.",

  "vxs.automations.summary": "{{schedule}} · first run {{first}}",
  "vxs.automations.summaryOnce": "Once · {{first}}",
  "vxs.automations.gap.prompt": "Write the task first",
  "vxs.automations.gap.targets": "Pick at least one repository",
  "vxs.automations.gap.time": "Enter a time such as 2:00 AM",
  "vxs.automations.gap.moment": "Choose when it runs, such as {{example}}",
  "vxs.automations.gap.past": "That time has already passed. Pick a moment in the future.",

  "vxs.automations.github": "Run in GitHub Actions when this computer is off",
  "vxs.automations.github.about":
    "This opens a workflow update pull request. Merge it to enable the schedule; no local automation is created.",
  "vxs.automations.github.limits":
    "GitHub schedules are best effort. In public repositories, GitHub disables schedules after 60 days without activity.",
  "vxs.automations.github.public": "This repository is public: its Actions logs are public.",
  "vxs.automations.github.open": "Open schedule update pull request",
  "vxs.automations.github.merge": "Merge it on the default branch to apply the schedule.",
  "vxs.automations.github.unticked": "Run in GitHub Actions is not ticked now.",
  "vxs.automations.github.unsure":
    "The pull request for GitHub Actions may be open already: check on GitHub before you create another.",
  "vxs.automations.github.opened": "The pull request is open",
  "vxs.automations.github.noSchedule": "GitHub Actions cannot run this schedule",

  "vxs.automations.list": "Your automations",
  "vxs.automations.empty": "Nothing scheduled yet. Create one above, or start from a suggestion below.",
  "vxs.automations.untitled": "Automation",
  "vxs.automations.paused": "Paused",
  "vxs.automations.runsOnce": "Runs once",
  "vxs.automations.onceOn": "Once on {{moment}}",
  "vxs.automations.next.paused": "paused",
  "vxs.automations.next.running": "running now",
  "vxs.automations.next.done": "no further runs",
  "vxs.automations.next.due": "due now",
  "vxs.automations.next.once": "runs {{moment}}",
  "vxs.automations.next.minutes": "next in {{count}}m",
  "vxs.automations.next.hours": "next in {{count}}h",
  "vxs.automations.next.today": "next today at {{time}}",
  "vxs.automations.next.tomorrow": "next tomorrow at {{time}}",
  "vxs.automations.next.day": "next {{day}} at {{time}}",
  "vxs.automations.next.date": "next {{date}}",
  "vxs.automations.repository": "1 repository",
  "vxs.automations.repositories": "{{count}} repositories",
  "vxs.automations.targets": "Repositories",

  "vxs.automations.run.newSession": "new session each run",
  "vxs.automations.run.continue": "continue: {{title}}",
  "vxs.automations.run.existing": "existing session",
  "vxs.automations.run.none": "not run yet",
  "vxs.automations.run.running": "running",
  "vxs.automations.run.completed": "completed",
  "vxs.automations.run.failed": "failed",
  "vxs.automations.run.canceled": "canceled",
  "vxs.automations.run.first": "First run {{first}}",
  "vxs.automations.run.today": "Today at {{time}}",
  "vxs.automations.run.on": "{{day}}, {{date}} at {{time}}",
  "vxs.automations.run.open": "Open run",
  "vxs.automations.run.openLabel": "Open run: {{title}} in {{repository}}",
  "vxs.automations.run.openTip": "Open the session this run used",

  "vxs.automations.pause": "Pause",
  "vxs.automations.resume": "Resume",
  "vxs.automations.runNow": "Run now",
  "vxs.automations.runNowTip": "Its time passed while it was paused",
  "vxs.automations.delete": "Delete",
  "vxs.automations.pauseLabel": "Pause {{title}}",
  "vxs.automations.resumeLabel": "Resume {{title}}",
  "vxs.automations.runNowLabel": "Run {{title}} now",
  "vxs.automations.deleteLabel": "Delete {{title}}",
  "vxs.automations.confirm": "Confirm delete",
  "vxs.automations.confirmBody": "Delete this automation? Runs already done stay in their sessions.",
  "vxs.automations.confirmRunning":
    "Delete this automation? The run at work now stops. Runs already done stay in their sessions.",
  "vxs.automations.cancel": "Cancel",

  "vxs.automations.suggest": "Start from a suggestion",
  "vxs.automations.suggest.tip": "Fill the form with this suggestion",
  "vxs.automations.suggest.label": "Start from {{title}}, {{schedule}}: {{task}}",
  "vxs.automations.suggest.brief": "Summarise what changed since yesterday and open issues for anything broken.",
  "vxs.automations.suggest.dependencies": "Check for outdated or vulnerable dependencies and propose safe updates.",
  "vxs.automations.suggest.review": "Write a short review of the week’s merged work and what is still open.",

  "vxs.automations.created": "Automation created · first run {{first}}",
  "vxs.automations.dismiss": "Dismiss",
}
