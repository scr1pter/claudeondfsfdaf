# Pictures of every screen of the boards

Only pictures and lists for the comparison of the app with its boards. Never merge this branch.

# Every screen of every board against the app

`board-screens.md` lists every screen that opens when a person uses the boards, with the way there, and says which of
them the state files already compare. This page says who goes through the rest, how, and which of the boards' words the
app does not have anywhere in its source. The owner's order: the app is a xerox copy of the boards.

## How

1. Merge the newest `redesign-batch-two`. Take the boards beside your name in the table.
2. The branch `board-pictures` has one picture per screen, `<Board>/<number>.webp`, and `<Board>/screens.md` with the way
   to each: `git fetch --depth 1 origin board-pictures`, then `git show FETCH_HEAD:<Board>/screens.md` and
   `git show FETCH_HEAD:<Board>/014.webp > <a folder outside the repository>/014.webp`. Never merge that branch.
   (`e2e/tools/board-play.ts` makes them; it needs the real canvas runtime, which only one machine has.)
3. Go through the screens the list does not call compared, by groups: one menu, one form, one confirm step is one
   group. Open the same thing in the app, the way a person does, in a window of 1360 x 860 with the board's sample
   data where there is one, and look at both pictures side by side once.
4. Repair what differs in the app: what is there at all, the words, the order, size and place, icons, what is lit under
   the pointer and with the keyboard, what a press does and where the focus goes after it.
5. Where it costs little, add the screen to `signature-states/<Board>.ts`, so that it stays compared.
6. In `status/<unit>.md`, one line per group: same, repaired, or a wanted difference with its reason.

One look per group, no whole suites, no second proof of what is proven. Push with [skip ci], the hash to the lead, stop.

## Wanted differences, do not "repair" these

- On-call (Artifacts stands there), the iOS Simulator and the Deploy console are not in this release.
- Settings takes the whole window, without the sidebar (`shell=takeover`).
- "Repository", never "project"; "organization", never "team"; Vector Hands, never another name; `/hands`.
- Codium in percentages, never in tokens, dollars or credits. No email address. No names of other AI coding products.
- Sample data (names, counts, times, prices) is the sample's. What the app counts is the app's.
- What a status file or HOW-TO.md already calls decided.

## Who

| Board | Screens | Not compared yet | Words the app does not have | Goes through it |
|---|---:|---:|---:|---|
| AgentDashboard | 24 | 14 | 0 | U33/U25 |
| Artifacts | 34 | 30 | 0 | U44 |
| Automations | 75 | 71 | 1 | U31A |
| Brain | 112 | 112 | 11 | U29 |
| Browser-A | 61 | 50 | 2 | U20 |
| Browser-B | 107 | 100 | 17 | U20 |
| Browser-C | 95 | 95 | 14 | U22 |
| Changes | 54 | 48 | 1 | U33/U25 |
| Chat | 118 | 109 | 6 | U34B |
| Codium | 32 | 26 | 1 | U49/U32 |
| Commands | 24 | 20 | 4 | U57 |
| Connections | 44 | 33 | 9 | U57 |
| Main | 29 | 29 | 6 | U07B/U16 |
| Models | 39 | 31 | 2 | U49/U32 |
| More | 106 | 91 | 11 | U31B |
| Onboarding | 44 | 30 | 3 | U48/U36 |
| Plan | 54 | 47 | 1 | U44 |
| Research | 44 | 41 | 1 | U29 |
| Search | 33 | 29 | 3 | U57 |
| SessionTools | 95 | 83 | 5 | U34C |
| Settings-Account | 27 | 17 | 0 | U17 |
| Settings-General | 68 | 61 | 3 | U17 |
| Settings-Models | 47 | 44 | 0 | U49/U32 |
| Settings-More | 274 | 244 | 31 | U17 (first half), U43A (from Vector Local on) |
| Sidebar | 6 | 6 | 9 | U07B/U16 |
| Tasks | 43 | 33 | 2 | U19 |
| Vectorscope-Home | 17 | 11 | 1 | U27/U28 |
| Vectorscope-Review | 59 | 48 | 4 | U27/U28 |
| Walkthrough | 8 | 2 | 0 | U48/U36 |
| Workflows | 66 | 53 | 6 | U35 |

## Words the app does not have

Read from the app's source, so a sentence the app puts together from parts, or a count, shows up here although it is
there. For each: it is there in other words (then take the board's words, unless they are not true in the app), it is
put together (fine), it is a wanted difference (say so), or it is missing (build it).

### Automations

- **002** press "New automation" (Automations): “Vector Local was on, so cloud models were refused”

### Brain

- **001** as the board opens: “Turned”; “6 loads · 1 pass after it · used 9d ago”
- **007** press "Memory 2" (Memory sections): “Vector will learn as it works. New entries wait for your review before it uses them.”
- **008** press "Workflow insights" (Memory sections): “Passed as often in the last 20 runs, for less of your Codium.”
- **014** press "Approve" (Skill draft learned-typecheck-app): “Approved by you · not loaded yet”
- **019** press "Warn on review model evidence Wants to edit .vector/agents/rev…" (Live items) > press "Learned default · Why" (Conversation): “Balanced effort, working solo, instead of Max effort with 3 helpers”
- **050** press "Documents" (Memory sections) > press "Codium tiers v3.pdf" (Settings): “7 requirements · 3 constraints · 2 decisions · 1 open question”; “6 suggestions from Codium Auto”; “Constraints”
- **092** press "Documents" (Memory sections) > press "Review 6" (Settings) > press "Keep" (Term suggested by a model, p.1 · Overview): “5 suggestions from Codium Auto”
- **100** press "Documents" (Memory sections) > press "Codium tiers v3.pdf" (Settings) > press "Find more with a model…" (Settings) > press "Send" (Settings): “8 suggestions from Codium Auto”

### Browser-A

- **018** press "Expand to full view" (Browser): “Full view”
- **022** press "Pick an element" (Browser controls): “Click an element to add it to the chat”

### Browser-B

- **002** press "Back" (Vector sidebar): “Browser › Site permissions”
- **023** press "More" (Browser window): “Site permissions…”; “Downloads, camera, microphone and location are off in Vector’s browser.”
- **026** press "Close browser" (Browser window): “Open it again from More › Browser or with /browser.”
- **029** press "Pick an element" (Browser controls): “Click an element · Esc leaves”
- **042** press "Model: Codium Auto" (Chat): “Vector picks a Codium model for each step”
- **049** type "/" in "Message Vector" (Chat): “Summarise the conversation to free context”
- **054** press "Terminal" (Check the Codium page at tablet width) > press "pnpm dev" (Terminal): “watching for file changes”
- **057** press "Take over" (Vector is driving the browser) > press "Browser You took over · vectordev.ai/docs/browser 2 steps" (Chat): “You took over the browser · screenshots paused”
- **064** press "More" (Browser window) > press "Site permissions…" (More): “Each site is set to Use and click, Read only or Blocked.”
- **067** press "Pick an element" (Browser controls) > press "Pick the Search docs field" (Page: vectordev.ai/docs/browser): “Add a note…”; “↵ attach · ⌘↵ send”
- **077** press "Add files" (Chat) > press "Queue" (Chat): “1 screenshot”
- **086** press "More" (Browser window) > press "Browsing data…" (More) > press "Clear browsing data…" (Vector’s browser profile): “No sites have saved cookies.”
- **090** press "More" (Browser window) > press "Hide the sidebar ⌘B" (More) > press "More" (Browser window): “Show the sidebar”
- **100** state=waiting > press "Steps 6" (Chat card view): “Wants to click and type on vectordev.ai”
- **106** state=empty > press "Steps 0" (Chat card view): “Each time Vector uses the page, the step shows up here with a screenshot.”

### Browser-C

- **001** as the board opens: “↵ attach · ⌘↵ send”
- **013** press "New tab" (Side panel): “Nothing logged yet”
- **014** press "Dev servers" (Side panel): “Local servers never ask for permission.”
- **015** press "More" (Side panel): “Add a screenshot of this device to the chat”; “Site permissions…”; “Downloads, camera, microphone and location are off in Vector’s browser.”
- **016** press "Expand to full view" (Side panel): “Full view”
- **023** press "Pick the Plus card" (region): “Add a note…”
- **027** press "Server log" (Tools): “watching for file changes”
- **046** press "New tab" (Side panel) > press "Network" (Tools): “No requests yet”
- **062** press "Server log" (Tools) > point at the row, press "Send to chat" (Server log): “server log · watching for file changes”
- **082** state=driving > press "Take over" (Side panel): “12s · Codium · Paused while you have control”
- **086** state=waiting: “Wants to open vectordev.ai”; “Allow always remembers this site. Local servers never ask.”

### Changes

- **018** press "en.ts packages/app/src/i18n +6 −0" (Changed files): “"review.finding.verified": "Double-checked",”

### Chat

- **023** press "Changes 6" (header): “if (!verified) return "missing"”
- **035** press "This Mac" (Conversation): “Move to Cloud computer…”
- **041** type "/" in "Message Vector" (Conversation): “Summarise the conversation to free context”
- **068** press "Changes 6" (header) > press "en.ts packages/app/src/i18n +13 −2" (Changes): “"review.finding.dismiss": "Dismiss",”
- **072** press "Dismiss" (Vectorscope finding, Concern) > press "Don’t flag this again Saves a repository rule in .vector/RULES…" (Dismiss finding): “Don’t flag this again · rule saved to .vector/RULES.md”
- **096** press "Ask the agent" (Vectorscope finding, Concern) > press "Send" (Conversation) > press "Stop" (Conversation): “You stopped this turn”

### Codium

- **030** view=limit > press "Choose another model" (Codium used up): “Models outside your plan”

### Commands

- **003** press "/cloud Move this session to your cloud computer" (Commands): “Move to your cloud computer?”; “Vector copies this repository to a computer Vector hosts and keeps working there, even with your laptop closed. Watch, take over or stop at any time. Passwords and codes are always handed to you.”; “Uses your Codium plan’s cloud computer hours.”; “Don’t ask again”

### Connections

- **004** press "Before a commit, push or PR: Offer" (Vectorscope details): “6 on”
- **028** press "Browse plugins" (Connected tools) > press "Remove Issue tracker" (Issue tracking): “See the cards on your board and move them as Vector finishes the work.”; “Search your product docs and bring the right page into the agent’s context.”; “Read pages from your team’s wiki so the agent follows your own conventions.”; “Monitoring”; “Pull recent errors and stack traces into a session to reproduce and fix them.”; “Open frames from your design files and compare them with what Vector built.”; “Keep colours and spacing in code in step with your design tokens.”
- **039** local=true > press "Vector Hands Uses apps on your computer" (Connected tools): “Vector Local refuses cloud models, and Vector Hands sends its screenshots to your agent’s model, Codium Auto, a cloud model.”

### Main

- **001** as the board opens: “Ask Vector to fix”; “Reply, @ for files, / for commands”
- **002** press "Back" (Vector sidebar): “Describe the outcome. @ to add files, / for commands”
- **005** press "Give the packaging dry-run a Windows-sized limit, Failed: Chec…" (This Mac): “3 checks failed on the last run.”
- **011** press "Dismiss finding" (Vectorscope finding, Medium): “Finding dismissed”
- **028** press "Swarm worker 2, Running" (This Mac) > press "Changes +142 −18" (header): “Files this session edits appear here with their diff.”

### Models

- **014** press "Free models inside of Vector, 6 models" (Choose model) > press "Free model 2 (name not shown in this mockup), may train on you…" (Choose model): “This free model may train on your prompts”; “Accepting covers every free model labelled “May train on your prompts”, including ones Vector has not reviewed yet, now and later. Withdraw it any time with”

### More

- **006** point at the row, press "Archive Fix Codium P8 CI" (Live items): “Archived. View › Show archived lists it.”
- **007** point at the row, press "More for Fix Codium P8 CI" (Live items): “Move to Cloud computer…”
- **032** point at the row, press "Archive Fix Codium P8 CI" (Live items) > point at the row, press "Unarchive Fix Codium P8 CI" (Live items): “Moved back to the sidebar”
- **033** point at the row, press "Archive Fix Codium P8 CI" (Live items) > point at the row, press "More for Fix Codium P8 CI" (Live items): “Unarchive”
- **034** point at the row, press "More for Fix Codium P8 CI" (Live items) > press "Copy session link" (Fix Codium P8 CI options): “Session link copied”
- **077** press "Help" (Vector sidebar) > press "Docs" (Help) > press "Documentation" (Help) > press "New session Start here" (Help): “Sidebar › New session, or ⌘N”
- **078** press "Help" (Vector sidebar) > press "Docs" (Help) > press "How do I run agents in parallel?" (Help) > press "Ask" (Help): “Use + next to a repository in the sidebar and choose New workspace, or press ⇧⌘W. Each agent works in its own copy of the repository.”
- **086** press "Help" (Vector sidebar) > press "Docs" (Help) > press "Where is the code editor?" (Help) > press "Ask" (Help): “Use the Agent | Editor switch at the top of the sidebar, or press ⌘⇧E.”
- **087** press "Help" (Vector sidebar) > press "Docs" (Help) > press "How do I connect a model provider?" (Help) > press "Ask" (Help): “Open the model chip under the message box and choose Connect a provider…, or go to Settings › Providers & keys.”
- **096** menu=notes > press "Next" (A calmer window): “Less-used tools live under More”; “Agent Dashboard, coordinated runs, MCP, plugins and Deploy now open from More in the sidebar.”

### Onboarding

- **009** press "Add a repository to This Mac" (This Mac) > press "Open" (Open a folder): “Until you trust it, Vector ignores these settings, your language servers and formatters stay off in it and your MCP servers start outside it. You can trust it later from the repository’s ⋯ menu or in Settings, under Repository trust.”
- **013** press "Use my own API key" (Setup steps) > press "Connect popular provider 2" (Connect a model): “Enter your”
- **032** press "Use my own API key" (Setup steps) > press "Connect popular provider 2" (Connect a model) > type "zzqq" in "Popular provider 2 API key" (Connect Popular provider 2) > press "Continue" (Connect Popular provider 2): “Connected with your own API key. Pick one of its models in the model picker.”

### Plan

- **002** press "Changes" (header): “No changes yet”

### Research

- **030** view=plan > press "Reply to the plan" (Research plan) > fill in every field (Research plan) > press "Send reply" (Research plan): “Updated the plan with your note. Check it once more, then start.”

### Search

- **003** press "Choose model Open the model picker ⌘'" (group): “for subagents”; “Settings › Agents & environment”; “Settings › General › Verified completion”

### SessionTools

- **026** press "Agent" (Agent or Editor) > press "View context usage" (Conversation) > press "Compact now" (Context): “Conversation compacted”
- **075** overlay=watch > press "Take over" (Vector Hands, Working): “Brought its window to the front”; “Settings navigation”; “Paused while you have control”; “No screenshots while you use the computer”

### Settings-General

- **020** shell=takeover > press "Usage & streak" (Personal) > press "Notify me when 80% of this month's usage is used" (Vector Codium): “Counted on this device and your Vector account.”
- **044** shell=takeover > press "Browser" (Workspace) > press "Clear browsing data…" (Profile): “Clear cookies, saved sign-ins and cached pages from Vector's browser on this computer? You will need to sign in to sites again.”
- **067** shell=takeover > press "Browser" (Workspace) > press "Remove vectordev.ai" (Access) > press "Remove localhost" (Access) > press "Remove docs.example.com" (Access): “No sites yet. Vector adds one each time you answer for a new site.”

### Settings-More

- **019** press "Use Vector Hands": “Use Vector Hands”; “Esc stops Vector Hands while it’s using your mouse and keyboard. This shortcut stops it any time:”; “⌘⇧Esc”; “Vector Hands never uses an app on these lists, and it never types passwords.”
- **035** press "Roadmap vote" (Personal) > type "zzqq" in "Feature" (Nominate a feature): “Session replay”; “Step back through a finished session, one tool call at a time.”; “Keep prompts you reuse and insert them with /.”; “Search Vector’s docs without a connection.”; “Pull request summaries”; “Dictation in more languages”
- **050** press "Vector Local" (Personal) > press "Set up Vector Local…" (Vector Local switch): “Reason: Pull requests and reviews on GitHub”; “Reason: Production checks: On Call’s incidents and domains, Release Guard’s releases and Ship Desk’s cards”
- **062** press "Vector Local" (Personal) > press "Run a check": “Web access: Your network only: only your network and sites your company lists.”; “It answers as it did when it was added. Not encrypted: prompts to this server travel in plain text on your network.”
- **067** press "GitHub" (Agents & environment) > press "Update GitHub permissions" (GitHub connection): “Runs with Codium (your plan, no key) · Last use: yesterday · Codium ready”
- **072** press "Agents" (Agents & environment) > press "Workflows": “Docs drift check”; “Dependency sweep”
- **104** press "Updates & about" (More) > press "Read bundled third-party notices" (Third-party licenses): “The notices list each bundled component, its license and its copyright holders.”
- **131** press "Vector Local" (Personal) > press "Web access Your network only" (Web access) > press "Ask" (Web access): “It lets more requests through: Web access becomes Ask.”
- **138** press "Vector Local" (Personal) > press "Remove Vector Remote" (Allowed services) > press "Run a check": “You allowed GitHub pull requests, Production checks. Free models provided by Vector and Vector Codium stay off with Vector Local on.”
- **139** press "Vector Local" (Personal) > press "Remove GitHub pull requests" (Allowed services) > press "Allow GitHub pull requests…" (Off in Vector Local): “github.com, api.github.com, vectordev.ai”
- **143** press "Vector Local" (Personal) > press "Allow Updates…" (Off in Vector Local) > press "Always allow" (Allow Updates?): “Reason: Checks for and downloads new versions”
- **152** press "GitHub" (Agents & environment) > press "Preview" (Brain proposals) > press "Import as proposals" (Brain proposals): “3 proposals queued. They wait for your review in Settings › Memory.”
- **173** press "Vector Local" (Personal) > press "Web access Your network only" (Web access) > press "None" (Web access) > press "Run a check": “Web access: None: Vector makes no internet requests. Deep research uses your brain and files.”
- **175** press "Vector Local" (Personal) > press "Remove Vector Remote" (Allowed services) > press "Run a check" > press "Remove GitHub pull requests" (Allowed services): “You allowed Production checks. Free models provided by Vector and Vector Codium stay off with Vector Local on.”
- **176** press "Vector Local" (Personal) > press "Remove Vector Remote" (Allowed services) > press "Run a check" > press "Remove Production checks" (Allowed services): “You allowed GitHub pull requests. Free models provided by Vector and Vector Codium stay off with Vector Local on.”
- **191** press "Vector Local" (Personal) > press "Web access Your network only" (Web access) > press "Ask" (Web access) > press "Apply" (This change would loosen Vector Local. Apply it?) > press "Run a check": “Web access: Ask: research and the browser can read the sites you approve.”
- **193** press "Vector Local" (Personal) > press "Allow Updates…" (Off in Vector Local) > press "Always allow" (Allow Updates?) > press "Run a check" > press "Remove Vector Remote" (Allowed services): “You allowed GitHub pull requests, Production checks, Updates. Free models provided by Vector and Vector Codium stay off with Vector Local on.”
- **201** press "Vector Local" (Personal) > press "Allow Updates…" (Off in Vector Local) > press "Always allow" (Allow Updates?) > press "Run a check" > press "Remove Vector Remote" (Allowed services) > press "Remove GitHub pull requests" (Allowed services): “You allowed Production checks, Updates. Free models provided by Vector and Vector Codium stay off with Vector Local on.”
- **202** press "Vector Local" (Personal) > press "Allow Updates…" (Off in Vector Local) > press "Always allow" (Allow Updates?) > press "Run a check" > press "Remove Vector Remote" (Allowed services) > press "Remove Production checks" (Allowed services): “You allowed GitHub pull requests, Updates. Free models provided by Vector and Vector Codium stay off with Vector Local on.”
- **205** press "Vector Local" (Personal) > press "Allow Updates…" (Off in Vector Local) > press "Always allow" (Allow Updates?) > press "Run a check" > press "Remove Vector Remote" (Allowed services) > press "Remove GitHub pull requests" (Allowed services) > press "Remove Production checks" (Allowed services): “You allowed Updates. Free models provided by Vector and Vector Codium stay off with Vector Local on.”

### Sidebar

- **001** as the board opens: “Sidebar states”; “1:1 · sidebar 264 px · default density · window material simulated over a wallpaper”; “Needs approval”; “Host switcher open”; “Nested child session”; “Collapsed parent”; “Keyboard focus”; “Reduce Transparency”; “Solid fallback”

### Tasks

- **030** press "Stop" (Cloud computer 1, Working) > press "Stop now" (Cloud computer 1, Working): “Vector stopped using its cloud computer”
- **039** hands=needs > press "Deny" (Vector Hands, Needs you): “You denied access to Vector Dev, so Vector Hands stopped.”

### Vectorscope-Home

- **016** state=local > press "Why" (Vectorscope): “GitHub pull requests sends pull requests, review comments, your GitHub sign-in, and in GitHub Actions the workflow’s identity token for the Vector GitHub App to github.com, api.github.com and vectordev.ai. Vector Local blocks it because it is outside the servers you listed.”

### Vectorscope-Review

- **002** press "New pull request" (Vectorscope): “Say what the change does”; “3 new”; “The double-check stopped at its step limit before it reached 1 finding. That finding reads as not double-checked.”
- **045** press "Run 2 of 2" (AI review) > press "Findings Run 1 · 9f8e7d6 2h ago Codium Auto · Vector Codium · …" (Runs on this pull request) > press "packages/app/src/features/pull-requests/ai-review.ts:147" (article): “if (!recorded) return "missing"”

### Workflows

- **056** surface=workflow > press "Back" (Run a saved workflow) > press "Dependency sweep deps · your config Checks outdated packages a…" (Saved workflows): “Dependency sweep”
- **057** surface=workflow > press "Back" (Run a saved workflow) > press "Docs drift check Playbook docs · your config Finds docs pages …" (Saved workflows): “Docs drift check”
- **058** surface=workflow > type "zzqq" in "version (required)" (Run a saved workflow) > press "Check plan" (Run a saved workflow): “Up to 4 agents, 2 at once · at most 2–5% of your month”
- **059** surface=workflow > press "Back" (Run a saved workflow) > press "Dependency sweep deps · your config Checks outdated packages a…" (Saved workflows) > press "Check plan" (Run a saved workflow): “Up to 3 agents, 3 at once · at most 1–3% of your month”
- **060** surface=workflow > press "Back" (Run a saved workflow) > press "Docs drift check Playbook docs · your config Finds docs pages …" (Saved workflows) > press "Check plan" (Run a saved workflow): “Up to 2 agents, 1 at once · at most 1–2% of your month”
- **065** surface=race > press "Preview race" (Race models): “Up to 3 agents, 2 at once · at most 2–5% of your month”
