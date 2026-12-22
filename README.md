# Vector Signature boards

Pictures of every state of the 30 design boards: 351 states, each a PNG of the window at 1x and a text file with its visible words. Where a screen scrolls, a `.full.png` beside the state shows all of it. Rendered from commit `3823f0f4c` of the `redesign` branch with the real canvas runtime and SF Pro.

Some Chat session states draw the composer below the window on the board itself; here it is kept docked at the foot, which is the layout to build (commands with `--dock`).

Who builds which unit: [OWNERS.md](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/OWNERS.md) (it wins if another file disagrees).

Build plan: [plan.md](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/plan.md). Owner rulings and per-board notes: [board-index.md](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/maps/board-index.md). The superseded boards Main and Sidebar are not exported.

To get the pictures: `git clone --single-branch --branch redesign-boards https://github.com/scr1pter/claudeondfsfdaf.git vector-boards`

## Do not copy these

Some boards still draw things that were removed from Vector. **There is no Vector Cloud deploy console, no Deploy row, and no old More list** (Browser, Code editor, Terminal, Vector Cloud, Getting started 3/7). The final More menu is Agent Dashboard, Coordinated runs, MCP, Plugins, Connected tools, Getting started (see [More](More/README.md), without its Deploy row). The Cloud computer stays.

Pictures here that show a removed thing:

- [More](More/README.md): a Deploy row, the Vector Cloud deploy console in `default`, `open=getting`, `open=deploy`, `open=deploy-deployments`, `open=deploy-connections`, `open=deploy-env`, `open=deploy-empty`, `runs=false`, `connect=false`, `setup=false`

Board sources that still carry them inside a More menu these pictures do not open ([board-index.md](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/maps/board-index.md) section 5):

- The old More list: Chat, Changes, Tasks, Browser-A, Browser-B, Browser-C, Vectorscope-Home, Vectorscope-Review, Settings-General, Settings-Models, Settings-Account, Search, Connections, Automations, Oncall.
- A Deploy row in the newer More menu: AgentDashboard, Brain, Codium, Models, Onboarding, Research, SessionTools, Settings-More, Workflows.

Also out of date: the Settings-Account payment text says billing opens in a browser; it opens Vector's own window.

## Boards

### [Chat](Chat/README.md): Chat: the blend

Built by U07 to U16 (the frame; U13 transcript). 52 states: [open the board page](Chat/README.md).

<a href="Chat/README.md"><img src="Chat/default.png" width="760" alt="Chat"></a>

### [Changes](Changes/README.md): Changes: today's panel, kept

Built by U18 (panel host: U15). 9 states: [open the board page](Changes/README.md).

<a href="Changes/README.md"><img src="Changes/default.png" width="760" alt="Changes"></a>

### [Tasks](Tasks/README.md): Tasks pane

Built by U19. 11 states: [open the board page](Tasks/README.md).

<a href="Tasks/README.md"><img src="Tasks/default.png" width="760" alt="Tasks"></a>

### [Browser-A](Browser-A/README.md): Browser A: Beside (docked panel)

Built by U20. 12 states: [open the board page](Browser-A/README.md).

<a href="Browser-A/README.md"><img src="Browser-A/default.png" width="760" alt="Browser-A"></a>

### [Browser-B](Browser-B/README.md): Browser B: Run view (full stage, floating chat)

Built by U21. 8 states: [open the board page](Browser-B/README.md).

<a href="Browser-B/README.md"><img src="Browser-B/default.png" width="760" alt="Browser-B"></a>

### [Browser-C](Browser-C/README.md): Browser C: Inspect (device preview and console)

Built by U22. 13 states: [open the board page](Browser-C/README.md).

<a href="Browser-C/README.md"><img src="Browser-C/default.png" width="760" alt="Browser-C"></a>

### [Vectorscope-Home](Vectorscope-Home/README.md): Vectorscope: overview

Built by U27. 6 states: [open the board page](Vectorscope-Home/README.md).

<a href="Vectorscope-Home/README.md"><img src="Vectorscope-Home/default.png" width="760" alt="Vectorscope-Home"></a>

### [Vectorscope-Review](Vectorscope-Review/README.md): Vectorscope: one review run

Built by U28. 12 states: [open the board page](Vectorscope-Review/README.md).

<a href="Vectorscope-Review/README.md"><img src="Vectorscope-Review/default.png" width="760" alt="Vectorscope-Review"></a>

### [Settings-General](Settings-General/README.md): Settings: General

Built by U17 (shell), U37, U42 (usage and agents). 8 states: [open the board page](Settings-General/README.md).

<a href="Settings-General/README.md"><img src="Settings-General/default.png" width="760" alt="Settings-General"></a>

### [Settings-Models](Settings-Models/README.md): Settings: Default models

Built by U38. 4 states: [open the board page](Settings-Models/README.md).

<a href="Settings-Models/README.md"><img src="Settings-Models/default.png" width="760" alt="Settings-Models"></a>

### [Settings-Account](Settings-Account/README.md): Settings: Account

Built by U38. 11 states: [open the board page](Settings-Account/README.md).

<a href="Settings-Account/README.md"><img src="Settings-Account/default.png" width="760" alt="Settings-Account"></a>

### [Search](Search/README.md): Search palette (⌘K)

Built by U23. 4 states: [open the board page](Search/README.md).

<a href="Search/README.md"><img src="Search/default.png" width="760" alt="Search"></a>

### [Connections](Connections/README.md): Connected tools

Built by U31. 11 states: [open the board page](Connections/README.md).

<a href="Connections/README.md"><img src="Connections/default.png" width="760" alt="Connections"></a>

### [Automations](Automations/README.md): Automations

Built by U31. 4 states: [open the board page](Automations/README.md).

<a href="Automations/README.md"><img src="Automations/default.png" width="760" alt="Automations"></a>

### [Plan](Plan/README.md): Plan pane (side panel)

Built by U44. 9 states: [open the board page](Plan/README.md).

<a href="Plan/README.md"><img src="Plan/default.png" width="760" alt="Plan"></a>

### [Artifacts](Artifacts/README.md): Artifacts pane (side panel)

Built by U45. 5 states: [open the board page](Artifacts/README.md).

<a href="Artifacts/README.md"><img src="Artifacts/default.png" width="760" alt="Artifacts"></a>

### [Simulator](Simulator/README.md): iOS Simulator pane (side panel)

Built by U46. 11 states: [open the board page](Simulator/README.md).

<a href="Simulator/README.md"><img src="Simulator/default.png" width="760" alt="Simulator"></a>

### [Oncall](Oncall/README.md): On-call: @vector requests from GitHub, Slack, Linear and Jira

Built by U47. 9 states: [open the board page](Oncall/README.md).

<a href="Oncall/README.md"><img src="Oncall/default.png" width="760" alt="Oncall"></a>

### [Commands](Commands/README.md): Computer use and more as commands (/computer, /cloud …)

Built by U43. 6 states: [open the board page](Commands/README.md).

<a href="Commands/README.md"><img src="Commands/default.png" width="760" alt="Commands"></a>

### [Walkthrough](Walkthrough/README.md): Walkthrough: a quick tour for beginners

Built by U48. 6 states: [open the board page](Walkthrough/README.md).

<a href="Walkthrough/README.md"><img src="Walkthrough/default.png" width="760" alt="Walkthrough"></a>

### [More](More/README.md): More menu, Getting started, Deploy and the sidebar's menus

Built by U08, U09 (menus), U36 (Getting started, feedback, notes, update). 21 states: [open the board page](More/README.md).

<a href="More/README.md"><img src="More/default.png" width="760" alt="More"></a>

### [AgentDashboard](AgentDashboard/README.md): Agent Dashboard

Built by U25. 10 states: [open the board page](AgentDashboard/README.md).

<a href="AgentDashboard/README.md"><img src="AgentDashboard/default.png" width="760" alt="AgentDashboard"></a>

### [Workflows](Workflows/README.md): New agents, coordinated runs, workflows and Race

Built by U26. 13 states: [open the board page](Workflows/README.md).

<a href="Workflows/README.md"><img src="Workflows/default.png" width="760" alt="Workflows"></a>

### [Models](Models/README.md): Model picker

Built by U24. 10 states: [open the board page](Models/README.md).

<a href="Models/README.md"><img src="Models/default.png" width="760" alt="Models"></a>

### [Codium](Codium/README.md): Codium: limits, Done by Morning and the cloud computer

Built by U32, U49 (watch and control). 6 states: [open the board page](Codium/README.md).

<a href="Codium/README.md"><img src="Codium/default.png" width="760" alt="Codium"></a>

### [Brain](Brain/README.md): Memory, learned skills and the prompt guard

Built by U29. 9 states: [open the board page](Brain/README.md).

<a href="Brain/README.md"><img src="Brain/default.png" width="760" alt="Brain"></a>

### [Onboarding](Onboarding/README.md): First run

Built by U30 (welcome stage: U14). 14 states: [open the board page](Onboarding/README.md).

<a href="Onboarding/README.md"><img src="Onboarding/default.png" width="760" alt="Onboarding"></a>

### [SessionTools](SessionTools/README.md): In a session: editor, terminals, context, docks and sharing

Built by U34 (views), U35 (overlays). 15 states: [open the board page](SessionTools/README.md).

<a href="SessionTools/README.md"><img src="SessionTools/default.png" width="760" alt="SessionTools"></a>

### [Research](Research/README.md): Deep research

Built by U33. 3 states: [open the board page](Research/README.md).

<a href="Research/README.md"><img src="Research/default.png" width="760" alt="Research"></a>

### [Settings-More](Settings-More/README.md): Settings: the remaining pages

Built by U39, U40, U41. 39 states: [open the board page](Settings-More/README.md).

<a href="Settings-More/README.md"><img src="Settings-More/default.png" width="760" alt="Settings-More"></a>

