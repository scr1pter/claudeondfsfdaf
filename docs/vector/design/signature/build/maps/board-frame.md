# Board-frame build spec: window, sidebar, headers, composer, chips, popover, docks, transcript, empty state

Source of truth: the boards `docs/vector/design/signature/canvas/Chat.dc.html` (called Chat below, line numbers are of that file), `canvas/Simulator.dc.html` (Sim) and `canvas/More.dc.html` (More). Where a board and a spec disagree the board wins (section 14 lists every case). All values below are quoted from board markup or resolved from the board script (Chat lines 1426-2563). Colours are given as literal values after resolving `t.*` tokens (section 1). The Chat board is dark only (`theme: 'dark'`, line 2476); light values are given only where the board's own CSS carries them.

Conventions: "px" values are CSS px. `T:name` means board token `t.name` (resolved in 1.2). Icon paths are SVG child elements for the stated viewBox; all line icons use `fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"` and the stated stroke-width unless noted. A "hover" is the `.vx-h` rule (1.4) unless another class is named.

Contents: 1 tweaks, tokens, shared CSS; 2 window frame; 3 sidebar (verbs, More menu, Live strip, Pinned, host groups, session rows, account row, Help menu, sidebar menus, hidden and rail states); 4 header row 1; 5 header row 2 and session menu; 6 transcript pieces; 7 docks above the composer, the composer box and its buttons; 8 the one-row chips row, its menus and compaction; 9 "/" and "@" popover; 10 panels beside and below the conversation (frame geometry, terminal); 11 the empty New session state; 12 every tweak value and what changes (Chat, Simulator, More); 13 Simulator and More differences; 14 board versus spec disagreements; 15 places a board still shows the deleted Deploy console. Not specified here (other maps): the Changes and Tasks panel contents, dialogs, the model picker, other screens.

---

## 1. Tweaks, tokens, shared CSS

### 1.1 Every tweak the Chat board supports (`data-props`, Chat line 1426)

| Tweak (section) | Type | Values | Default | What changes |
|---|---|---|---|---|
| `view` (State) | enum | `session`, `running`, `permission`, `new` | `session` | `session`: route=session, the "Warn on review model evidence" task in state Ready to review (full transcript, finding card, 6 changed files). `running`: same task, sidebar row status Running, header chip "Agent working", transcript shows the snapshot card (Vectorscope review, running) plus Tasks badge `1`, dock above composer shows the work line, send button becomes Stop. `permission`: sidebar row Needs you with line 2 "Wants to run pnpm --filter @vector/core test model-evidence", Live strip gets a Needs-you item with a Review button, permission dock above composer. `new`: route=new, the empty "Give Vector one concrete outcome." state with the stacked composer (section 11). Any unknown value resolves to `session` (`pv()`, line 1495). |
| `sidebar` (Layout) | enum | `expanded`, `hidden`, `rail` | `expanded` | `expanded`: 264 px sidebar (section 3). `rail`: 52 px icon rail (3.12), header left padding 26 px. `hidden`: no sidebar, header left padding 78 px and the header carries Show sidebar, Back, Forward (4.1). The user can also toggle at runtime with the sidebar button (`toggleSidebar`, line 2328): from expanded it goes to `rail` if the tweak is rail, else `hidden`. |
| `pickers` (Composer) | enum | `below`, `inside` | `below` | `below`: the model/mode/effort/speed controls sit in a one-row chips row under the box (section 8). `inside`: they sit inside the box in a stacked layout (box min-height 84, see 7.2). On `view=new` the box is always stacked (see 7.2) but the chips row still follows `pickers`. |
| `attach` (Composer) | enum | `left`, `right` | `left` | Position of the attach (plus) button: left of the text (inline layout) or right (stacked layout puts it in the bottom bar either way, see 7.3). |
| `effort` (Composer) | boolean | true/false | `true` | When false the effort chip is not rendered (chip width 0). |
| `active` (Header) | enum | `purple`, `neutral` | `purple` | Colour of the pressed state of header toolbar buttons (Tasks, Changes, Terminal), see 4.6. |
| `founding` (Account) | boolean | true/false | `false` | When true a "Founding" pill is added to the account row (3.9) and the account button aria-label becomes "Account: You, Codium Max, Founding member". |
| `glass` (Look) | range 0-100 step 1 unit % | | `50` | Sidebar translucency. alpha = `(1 - glass*0.0028)` to 3 decimals; sidebar background `rgba(32,31,36,alpha)`; at 50 that is `rgba(32,31,36,0.860)`; at 0 it is solid `#201F24` and backdrop blur is `none`; for glass>0 the backdrop is `blur(20px) saturate(1.15)`. Clamped to 0..100, non-numeric falls back to 50. |
| `accent` (Look) | colour | `#9274EC`, `#5B8DEF`, `#D97A9A`, `#A9A7B0` | `#9274EC` | Drives T:accent, T:accentStrong, T:accentText, T:running, derived fills (1.3). Other hex values fall back to computed mixes (see 1.3). |
| `$preview` | | width 1440, height 960 | | Board canvas size. |

Runtime-only states the board lets a viewer reach (not tweaks, but states a builder must support): sidebar collapse/expand, host and project group open/closed, Live collapse, menus (More, Help, Account, branch, session options, project picker), Tasks/Changes/Terminal panels, draft text with `/` `@` `!` triggers, dictation, screenshot attachment, queue, stop, permission allow/deny, finding dismiss/apply.

### 1.2 Colour and token table (Chat `renderVals`, lines 1535-1578; dark)

| Token | Value |
|---|---|
| main (chat background) | `#161519` |
| sidebar | `#201F24` |
| sbBg | `rgba(32,31,36,0.860)` at glass 50 (see 1.1) |
| edge | `rgba(255,255,255,0.08)` |
| hairline | `rgba(255,255,255,0.07)` |
| hairlineStrong | `rgba(255,255,255,0.12)` |
| raised | `#27262C`; raisedBorder `rgba(255,255,255,0.08)` |
| composerBox shadow | `inset 0 1px 0 rgba(255,255,255,0.045), 0 8px 24px rgba(0,0,0,0.22)` |
| menu fill | `#2A292F` |
| menuShadow | `inset 0 1px 0 rgba(255,255,255,0.04), 0 0 0 0.5px rgba(255,255,255,0.08), 0 2px 6px rgba(0,0,0,0.30), 0 14px 36px rgba(0,0,0,0.45)` |
| liveFill / liveBorder | `rgba(255,255,255,0.03)` / `rgba(255,255,255,0.07)` |
| rowHover | `rgba(255,255,255,0.045)` |
| rowSel | `rgba(255,255,255,0.085)`; rowSelShadow `inset 0 0 0 1px rgba(255,255,255,0.025)` |
| rowPressed | `rgba(255,255,255,0.11)` |
| segTrack / segActive / segShadow | `rgba(255,255,255,0.05)` / `rgba(255,255,255,0.10)` / `none` |
| connector (tree lines, done node) | `rgba(255,255,255,0.14)` |
| text | `#ECEBEF` |
| textRow | `#BDBBC4` |
| text2 | `#A9A7B0` |
| text3 | `#95929C` |
| textDisabled | `#5D5B63` |
| icon | `#A9A7B0` |
| iconQuiet | `rgba(255,255,255,0.38)` |
| needs | `#E2AB57` |
| ready | `#62C48D` |
| failed | `#E8777D` |
| diffAdd / diffDel | `#62C48D` / `#EE8388` |
| addBg / delBg | `rgba(98,196,141,0.10)` / `rgba(238,131,136,0.10)` |
| addText / delText | `#A8E2BF` / `#F0B0B3` |
| fieldDot | `rgba(236,235,239,0.03)` |
| windowShadow | `0 0 0 0.5px rgba(0,0,0,0.65), 0 30px 80px rgba(4,2,16,0.55), 0 10px 28px rgba(4,2,16,0.32)` |
| windowRim | `rgba(255,255,255,0.09)`; used as a 1 px inner ring over the whole window: last element of the window, `position:absolute; inset:0; z-index:8; border-radius:12px; box-shadow: inset 0 0 0 1px T:windowRim; pointer-events:none` (Chat line 1423) |
| code (code block fill) | `#121117` |
| card / card2 | `rgba(255,255,255,0.035)` / `rgba(255,255,255,0.055)` |
| chipFill / chipBorder | `rgba(255,255,255,0.025)` / `rgba(255,255,255,0.07)` |
| badgeFill / badgeText | `rgba(255,255,255,0.07)` / `rgba(255,255,255,0.64)` |
| badgeNeedsFill / badgeNeedsText | `rgba(226,171,87,0.16)` / `#E2AB57` |
| dots | neutral `#8A8595`, violet `#9B6CFF`, full access `#E6A15C`, quick `#70C7B1`, research `#6EA8FE` |
| glowText / glowShadow | `#C9B2FF` / `0 0 10px rgba(155,108,255,0.45)` |
| quickText / researchText | `#9CE0CF` / `#A9C8FF` |
| terminal fill | `#121115` |
| blur | `blur(20px) saturate(1.15)` (glass>0) else `none` |

Wall behind the window (board decoration only, not shipped in the app): base `#130F22`, plus radial gradients; the app window itself uses T:main for the chat and T:sbBg for the sidebar.

### 1.3 Accent presets (Chat `accents()`, lines 1445-1461) and derived tokens

Order of the array: accent, strong, text, running, avatarFg. Dark column is what the board renders.

| Accent | Dark: accent / strong / text / running / avatarFg | Light (not rendered by Chat) |
|---|---|---|
| `#9274EC` (purple, default) | `#9274EC` / `#7C5CE6` / `#B69FF7` / `#A58CF2` / `#E6DDFF` | `#6A4FD6` / `#6A4FD6` / `#5B3FC9` / `#6F52DA` / `#4B34A6` |
| `#5B8DEF` (blue) | `#5B8DEF` / `#3F6FD8` / `#93B4F5` / `#7BA3F2` / `#DCE7FD` | `#2F62CC` / `#2F62CC` / `#2556B8` / `#2F62CC` / `#1F4A9E` |
| `#D97A9A` (rose) | `#D97A9A` / `#B54A6F` / `#EDA6BE` / `#E08FAA` / `#FBE0EA` | `#B03A63` / `#B03A63` / `#9C2F55` / `#B03A63` / `#8A2447` |
| `#A9A7B0` (neutral grey) | `#A9A7B0` / `#5D5B66` / `#D2D0D8` / `#BDBBC4` / `#ECEBEF` | `#4F4D57` / `#4F4D57` / `#3B3942` / `#4F4D57` / `#2E2D33` |
| any other hex (fallback) | accent = the hex; strong = mix(hex,#000,0.2); text = mix(hex,#fff,0.4); running = mix(hex,#fff,0.15); avatarFg = mix(hex,#fff,0.8) | accent = mix(hex,#000,0.25); strong = mix(.,#000,0.3); text = mix(.,#000,0.4); running = mix(.,#000,0.25); avatarFg = mix(.,#000,0.5) |

Derived (all from the dark column): `accent40 = rgba(accent,0.4)`; `activeFill = rgba(accentText,0.11)`; `activeBorder = rgba(accentText,0.28)`; `badgeAccFill = rgba(accentText,0.14)`; `avatar = accent`; focus ring colour = accentText in dark.
Resolved for the four presets: purple accent40 `rgba(146,116,236,0.4)`, activeFill `rgba(182,159,247,0.11)`, activeBorder `rgba(182,159,247,0.28)`, badgeAccFill `rgba(182,159,247,0.14)`. Blue: `rgba(91,141,239,0.4)`, `rgba(147,180,245,0.11)`, `rgba(147,180,245,0.28)`, `rgba(147,180,245,0.14)`. Rose: `rgba(217,122,154,0.4)`, `rgba(237,166,190,0.11)`, `rgba(237,166,190,0.28)`, `rgba(237,166,190,0.14)`. Neutral: `rgba(169,167,176,0.4)`, `rgba(210,208,216,0.11)`, `rgba(210,208,216,0.28)`, `rgba(210,208,216,0.14)`.

Note: the board also has hard-coded purple values that do NOT follow the accent tweak: Live strip top edge gradient `linear-gradient(90deg, #7C4DFF 0%, #A883FF 52%, #D9C6FF 100%)`, empty-state logo tile gradient, link colour `#B69FF7`, Changes panel highlights `#b69ff7`/`rgba(182,159,247,.08)`, focus outline in `[data-cr]` `#9d84ee`. Builders should treat these as brand constants (do not bind to accent) unless the architect decides otherwise.

### 1.4 Shared CSS from the board's `<style>` (Chat lines 12-84), to be ported as global classes

- Font stack on the window: `-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif`; base `font-size: 13px; line-height: 18px; -webkit-font-smoothing: antialiased`. Mono stack everywhere: `'SF Mono', ui-monospace, 'Cascadia Code', Menlo, Consolas, monospace`. Display font for the empty-state heading: `Geist, -apple-system, BlinkMacSystemFont, 'SF Pro Display', 'Segoe UI', system-ui, sans-serif` (Geist 500/600 loaded from Google Fonts).
- Reset: `button,input,textarea{font:inherit;color:inherit;letter-spacing:inherit;margin:0}`; `button{cursor:default}`.
- `.vx-h` (every hoverable button): `transition: background-color 160ms cubic-bezier(.4,0,1,1)`; on hover duration 100ms; hover background `rgba(255,255,255,0.045)` (light `rgba(24,22,32,0.045)`); active background `rgba(255,255,255,0.11)` (light `rgba(24,22,32,0.08)`). Applied with `!important`.
- Focus: `button/input/a :focus-visible { outline: 2px solid #B69FF7; outline-offset: 2px }` (light `#6A4FD6`). Rows with class `vx-row`: `outline:none; box-shadow: inset 0 0 0 2px rgba(182,159,247,0.85)` (light `rgba(106,79,214,0.85)`). Inside the Changes panel (`[data-cr]`): outline `2px solid #9d84ee`, offset 2.
- Composer focus: `.vx-composer:focus-within { border-color: rgba(182,159,247,0.45) }` (light `rgba(106,79,214,0.45)`).
- Placeholder colour `#95929C` (light `#66636D`), opacity 1.
- Scrollbars: `.vx-scroll{scrollbar-width:thin}` colour `rgba(255,255,255,0.14) transparent` (light `rgba(24,22,32,0.18) transparent`); `.cr-scroll` colour `rgba(255,255,255,.12) transparent`.
- Popover entry animation `.vx-pop`: `vx-in 140ms cubic-bezier(.22,1,.36,1)`, keyframes from `opacity:0; transform: translateY(4px) scale(.98)` to `opacity:1; transform:none`.
- Running orbit: `vx-orbit` rotate 360deg, markup uses `animation: vx-orbit 1.6s linear infinite` with `transform-origin: 6px 6px`.
- `vxs-wave` (dictation bars): scaleY .3 to 1, 900ms ease-in-out infinite. `vxs-breath` (opacity 1 to .55, 1.6s). `vxs-caret` (blink, 1.1s steps(1)).
- Reduced motion: `.vx-orbit`, `.vx-pop` animations off, all transitions off; `.vxs-wave/.vxs-breath/.vxs-caret` off.
- Narrow window: `@media (max-width: 1100px){ .vxs-tl, .vxs-nw { display:none } }` hides the text labels of the header toolbar buttons (`.vxs-tl`) and the project name and status chip in header row 1 (`.vxs-nw`).
- Hover-colour helpers: `.vxs-mi:hover{color:#ECEBEF}` (menu items); `.vxs-tool:hover{background rgba(255,255,255,0.045); border-color rgba(255,255,255,0.06); color #ECEBEF}` (toolbar buttons); `.vxs-hchip:hover{background rgba(255,255,255,0.045); border-color rgba(255,255,255,0.12); color #ECEBEF}` (header branch chip); `.vxs-ih:hover` and `.vxs-gh:hover{color:#ECEBEF}` (icon and ghost buttons); `.vxs-pri:hover{background-color:#FFFFFF}` (primary light button); `.vxs-sec:hover{background rgba(255,255,255,0.045)}`; `.vxs-tint:hover{background rgba(182,159,247,0.16)}`; `.vxs-send:not(:disabled):hover{filter:brightness(1.1)}` and `:active{transform:translateY(0.5px) scale(0.98)}`.
- Tooltip helper `.vxs-tiph/.vxs-tip`: tip absolutely positioned, z 70, hidden; shown on hover or focus-within after a 300 ms delay (`opacity 140ms 300ms`), hide `opacity 100ms`.
- Reveal-on-hover helpers: `.vxs-um .vxs-umeta` (user message meta, opacity 0 to 1 over 120ms on hover or focus-within), `.vxs-cb .vxs-cbx` (copy button in code blocks), `.vxs-thumb .vxs-thx` (screenshot thumbnail remove), `.vxs-ttab .vxs-ttx` (terminal tab close), `.vxs-th:hover .vxs-thl{background: rgba(182,159,247,0.60)}` (resize handle line), `.vxs-loc:hover{text-decoration: underline}`.
- Chevron-on-hover for compacted chips: `.vxs-cc .vxs-cv{display:none}`; shown (`display:grid`) on `:hover`, `:focus-visible` and `[aria-expanded="true"]`. `.vxs-model .vxs-mg{opacity:.7; transition: opacity 120ms}` and on hover opacity 1.
- Changes panel helpers `.cr-*`: `.cr-tabx:hover,.cr-x:hover{background rgba(255,255,255,.07); color #FFFFFF}`; `.cr-row:hover{background rgba(255,255,255,.04)}`; `.cr-sel:hover{background rgba(255,255,255,.04); color #ebe7ee}`; `.cr-snip:hover{border-color rgba(182,159,247,.28)}`; `.cr-snip .cr-open` hidden until hover/focus-visible; `.cr-snip:hover .cr-more{color:#b69ff7}`; `.cr-commit:hover{background rgba(182,159,247,.16)}`; `.cr-mi:hover{background rgba(255,255,255,.06); color #ebe7ee}`.

---

## 2. Window frame (Chat lines 86-98)

- Outer window: `position: relative; z-index: 1; width: 100%; max-width: 1360px; min-height: 860px; display: flex; flex-wrap: wrap; align-items: stretch; border-radius: 12px; overflow: hidden; box-shadow: T:windowShadow`. Sidebar and main are flex siblings; the 860 height is the board's fixed height (the app uses window height).
- Traffic lights (board draws them; the app uses native ones on macOS): container `position: absolute; left: 16px; top: 16px; z-index: 9; display: flex; gap: 8px; pointer-events: none`; each dot 12x12, radius 50%, `#FF5F57`, `#FEBC2E`, `#28C840`, `box-shadow: inset 0 0 0 0.5px rgba(0,0,0,0.2)`. The sidebar top row reserves 78 px of left padding for them (3.1); with the sidebar hidden the header reserves 78 px too (4.1); in rail mode the header left padding is 26 px.
- Sidebar and main sizing: expanded sidebar `flex: 1 1 264px`, rail `flex: 1 1 52px`, main `flex: 999 1 560px; min-width: 0`. Because main has flex-grow 999 the sidebar stays at about 264 (or 52) px; the board's own width maths (`mainW = winW - sideB - max(0, winW - sideB - 560)/1000`, line 2000) confirms the sidebar is the basis plus a negligible share. Build: sidebar fixed 264 px expanded, 52 px rail, 0 hidden.
- Sidebar bg: T:sbBg with `backdrop-filter: T:blur`; right edge `box-shadow: inset -1px 0 0 T:edge`. Main bg T:main.


---

## 3. Sidebar (expanded, 264 px)

`<nav aria-label="Vector sidebar">`: `position: relative; z-index: 3; width 264; height 100% of window; display:flex; flex-direction: column; background: T:sbBg; backdrop-filter: T:blur; box-shadow: inset -1px 0 0 T:edge; color: T:textRow`. Order top to bottom: chrome row, verbs, Live strip, scroller (Pinned, host groups), account row. Sources: Chat 102-338, Sim 75-267, More 87-418. Where Chat and Sim/More differ the difference is listed under "Differences" in each subsection.

### 3.1 Chrome row (Chat 104-116)

Row: `flex:none; height:44; display:flex; align-items:center; padding: 0 8px 0 78px` (78 clears the macOS traffic lights; on Windows and Linux builds drop the 78 to 8).
- Hide sidebar: 28x28, radius 7, transparent, icon 16 in T:icon, `.vx-h`. aria-label "Hide sidebar", title "Hide sidebar  ⌘B". Icon (viewBox 0 0 24 24, stroke 1.75): `<rect x="3" y="4.5" width="18" height="15" rx="3"/>`, `<path d="M9 4.5v15"/>`.
- Back: 28x28, radius 7, icon 14 (viewBox 0 0 24 24, stroke 1.75) path `M14.5 6l-6 6 6 6`. title "Back  ⌘[". Colour T:icon when there is history, T:textDisabled (`#5D5B63`) and `disabled` when not.
- Forward: same, path `M9.5 6l6 6-6 6`, title "Forward  ⌘]".
- Agent | Editor switch (`role="group" aria-label="Agent or Editor"`), `margin-left:auto; position:relative; width:56; height:26; box-sizing:border-box; border-radius:8; border:1px solid T:hairline; background: T:segTrack`. Highlight: `position:absolute; top:1; left:1 (Agent) or 27 (Editor); width:26; height:22; border-radius:6; background: T:segActive; box-shadow:none; transition: left 140ms cubic-bezier(.22,1,.36,1)`. Two buttons absolutely placed at `top:1; left:1` and `left:27`, 26x22, radius 6, transparent, icon 14; active colour T:text, inactive T:text3; `aria-pressed`; titles "Agent  ⌘⇧E" and "Editor  ⌘⇧E". No hover rule on the segments.
  - Agent icon (viewBox 0 0 24 24, stroke 1.75): `<rect x="7" y="7" width="10" height="10" rx="2.5"/>`, `<path d="M10 3.5V7M14 3.5V7M10 17v3.5M14 17v3.5M3.5 10H7M3.5 14H7M17 10h3.5M17 14h3.5"/>`.
  - Editor icon: `<rect x="3.5" y="4" width="6" height="5" rx="1.5"/>`, `<path d="M6.5 9v8.5A1.5 1.5 0 0 0 8 19h4.5M6.5 12.5h6"/>`, `<rect x="12.5" y="10.5" width="8" height="4" rx="1.5"/>`, `<rect x="12.5" y="17" width="8" height="4" rx="1.5"/>`.
- Differences: Sim and More draw the highlight without the `left` transition and with Back and Forward permanently disabled (a static board). Build with Chat's behaviour.

### 3.2 Verbs (Chat 118-153, Sim 88-116)

Container: `flex:none; position:relative; padding: 4px 8px 0; display:flex; flex-direction:column; gap:2px`. Every verb is a `<button class="vx-h vx-row">`: `display:flex; align-items:center; gap:8; width:100%; height:28; padding: 0 10px; border:0; border-radius:7; background:transparent; color: T:textRow; font-size 13px; line-height 18px; text-align:left`. Inside: glyph slot `width 16; height 16; display:grid; place-items:center; flex:none; color: T:icon` holding a 16 px icon (viewBox 0 0 24 24, stroke 1.75 unless noted); label `flex:1; min-width:0`; optional meta `font-size 11px; line-height 14px; font-variant-numeric: tabular-nums; letter-spacing: 0.01em; color: T:text3`.

States: hover `rgba(255,255,255,0.045)`; pressed `rgba(255,255,255,0.11)`; focus-visible inset ring `inset 0 0 0 2px rgba(182,159,247,0.85)` (the `.vx-row` rule); selected route: `background T:rowSel; box-shadow T:rowSelShadow; color T:text; aria-current="page"` (More board draws this on the More row while a More route is open; the same applies to any verb whose route is on screen). Disabled: not drawn.

Verbs, in order (Sim and More draw six; Chat draws five, without On-call, see section 14):

| # | Label | Title (tooltip) | Meta | Icon |
|---|---|---|---|---|
| 1 | New session | "New session  ⌘N" | none | `<path d="M11 4.5H7A2.5 2.5 0 0 0 4.5 7v10A2.5 2.5 0 0 0 7 19.5h10a2.5 2.5 0 0 0 2.5-2.5v-4"/>` `<path d="M17.6 3.9a1.9 1.9 0 0 1 2.7 2.7L13 13.9l-3.4.8.8-3.4z"/>` |
| 2 | Search | "Search  ⌘K" | none | `<circle cx="10.5" cy="10.5" r="6"/>` `<path d="M15 15l5 5"/>` |
| 3 | Automations | "Automations · next run 2:00" | "2:00" (next run time) | `<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3"/>` `<path d="M19.5 4.5v3.8h-3.8"/>` `<path d="M12 8.5V12l2.5 1.8"/>` |
| 4 | On-call | "On-call · 1 needs you · 2 working · on until 6:00 PM"; aria-label "On-call, 1 needs you, 2 working" | diamond + count: `display:inline-flex; align-items:center; gap:3`; 10 px needs diamond in T:needs (svg 10x10 viewBox 0 0 12 12, `<rect x="2" y="2" width="8" height="8" rx="1.5" transform="rotate(45 6 6)" fill="currentColor"/>`) then "1" | `<circle cx="12" cy="12" r="8.5"/>` `<path d="M6.5 12h2.6l1.6-3.2 2.8 6.4 1.6-3.2h2.4"/>` |
| 5 | Vectorscope | "Vectorscope · 3 open pull requests" | "3" | `<circle cx="12" cy="12" r="7.5"/>` `<circle cx="12" cy="12" r="2.5"/>` `<path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3"/>` |
| 6 | More | "More" (More board: "More · Deploy is open" while the Deploy route was open; delete that, see section 15) | none | three filled dots, `<svg width=16 height=16 viewBox="0 0 24 24" fill="none" stroke="none">` `<circle cx="6" cy="12" r="1.4" fill="currentColor"/>` at cx 6, 12, 18 |

Notes: the meta values are live data (Automations: next run; On-call: needs-you count; Vectorscope: open PR count). Before a session exists (first run, Onboarding welcome) the verbs show no meta (app map 8). The row hides the meta when it is 0 or empty.

More row wiring (More board 129-130, Chat 132): `onClick toggle; aria-haspopup="menu"; aria-expanded`; open state `background: T:rowPressed (rgba(255,255,255,0.11)); color: T:text`; Chat draws the open state as `T:rowHover` (0.045): the More board wins (pressed), see section 14. Esc closes and returns focus to the row (app map 1).

### 3.3 More menu (final list) (More 129-150; app map 1 with the owner rulings)

`<div role="menu" aria-label="More" class="vx-pop">`: `position:absolute; z-index:40; top:154px (six verbs; the More row's top inside the verbs block; Chat's five-verb version is 124); left:252px; width:240; box-sizing:border-box; padding:4; border-radius:10; background:T:menu (#2A292F); border:1px solid T:raisedBorder; box-shadow:T:menuShadow; color:T:textRow`.

Row (`role="menuitem" class="vx-h vxs-mi"`): `display:flex; align-items:center; gap:8; width:100%; height:28; padding: 0 8px 0 10px; border:0; border-radius:6; background:transparent; font-size 13px; line-height 18px; text-align:left; color:T:textRow`; hover bg `rgba(255,255,255,0.045)` and text `#ECEBEF` (`.vxs-mi:hover`). Glyph slot 16x16 in T:icon; label `flex:1; min-width:0; nowrap; ellipsis`; meta `11/14 tabular +0.01em color T:text2` (T:text2 not T:text3, because every row can be hovered). Selected route row: `background T:rowSel; box-shadow T:rowSelShadow; color T:text; aria-current="page"`. Separator: `role="separator"; height:1; margin: 4px 6px; background T:hairline`.

Final rows (after the owner's rulings: no Deploy, no Browser, no Code editor, no Terminal; Getting started counts 2/3):

| # | Glyph (16 px) | Label | Meta | Shown when |
|---|---|---|---|---|
| 1 | `dashboard`, viewBox 0 0 16 16, stroke 1.25: `<rect x="2.3" y="2.6" width="4.7" height="4.7" rx="1.1"/>` `<rect x="9" y="2.6" width="4.7" height="4.7" rx="1.1"/>` `<rect x="2.3" y="8.7" width="4.7" height="4.7" rx="1.1"/>` `<rect x="9" y="8.7" width="4.7" height="4.7" rx="1.1"/>` | Agent Dashboard | none | always |
| 2 | `runs`, viewBox 0 0 16 16, stroke 1.25: `<circle cx="8" cy="3.4" r="1.6"/>` `<circle cx="3.6" cy="12.4" r="1.6"/>` `<circle cx="12.4" cy="12.4" r="1.6"/>` `<path d="M7.2 4.8 4.4 11M8.8 4.8l2.8 6.2M5.2 12.4h5.6"/>` | Coordinated runs | "2 running" (More board; Workflows board says "1 running" from its own data; live count) | only once a coordinated run exists (More tweak `runs`) |
| | separator | | | between 2 and 3 (drawn before MCP; More board puts `sep:true` on the MCP row) |
| 3 | `mcp`, viewBox 0 0 16 16, stroke 1.25: `<path d="M3.25 5.25a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm9.5 0a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM8 14.75a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM4.95 4.3l1.8 6.5M11.05 4.3l-1.8 6.5M5.1 3.25h5.8"/>` | MCP | none | always |
| 4 | `plugin`, viewBox 0 0 16 16, stroke 1.25: `<path d="M6.1 1.6v2.7M9.9 1.6v2.7M4.6 4.3h6.8v1.7a3.4 3.4 0 0 1-6.8 0V4.3ZM8 9.4v.9c0 1.5-3.2.9-3.2 2.4 0 1.4 2.7 1.6 4.6.9"/>` | Plugins | none | always |
| 5 | `connected`, viewBox 0 0 24 24, stroke 1.75: `<circle cx="6" cy="12" r="2.5"/>` `<circle cx="18" cy="6" r="2.5"/>` `<circle cx="18" cy="18" r="2.5"/>` `<path d="M8.3 11l7.4-3.8M8.3 13l7.4 3.8"/>` | Connected tools | none | while the connected workspace is on (More tweak `connect`) |
| | separator | | | the board draws its third separator before Deploy; with Deploy gone keep one separator before Getting started, and draw none if Getting started is not shown (decision for the architect, section 14) |
| 6 | progress ring: `<svg width=14 height=14 viewBox="0 0 14 14">` `<circle cx="7" cy="7" r="5.5" fill="none" stroke="rgba(255,255,255,0.12)" stroke-width="2"/>` `<circle cx="7" cy="7" r="5.5" fill="none" stroke="T:accent" stroke-width="2" stroke-dasharray="23 34.6" transform="rotate(-90 7 7)"/>` (dash = share done x 34.6; 2/3 gives 23) | Getting started | "2/3" | until all three steps are done or hidden (More tweak `setup`) |

Tooltips (titles): "Agent Dashboard · drawn on the Agent Dashboard board" is board commentary, do not copy; use the label. Coordinated runs: "Coordinated runs · 2 running". Getting started: "Getting started · 2 of 3 first steps done". The old Chat list (Agent Dashboard, Coordinated runs, Browser, Code editor, Terminal | MCP, Plugins | Vector Cloud, Getting started 3/7, Chat 137-152) is superseded.

### 3.4 Live strip (Chat 154-213; Sim 118-154)

`<section aria-label="Live">`: `flex:none; position:relative; margin: 12px 8px 0; padding:4; border-radius:10; background:T:liveFill (rgba(255,255,255,0.03)); border:1px solid T:liveBorder (rgba(255,255,255,0.07))`. Hidden when no repository is open (More board `live.show`, first-run boards).
- Top edge (Chat only): `span position:absolute; top:-1; left:10; right:10; height:1; background: linear-gradient(90deg,#7C4DFF 0%,#A883FF 52%,#D9C6FF 100%); opacity .55`; on the New session route and while the Changes panel is open it becomes `background: T:accent40; opacity 1` (SIG: the gradient tile is on screen). Sim and More omit the edge.
- Header: `display:flex; align-items:center; gap:6; height:24; padding: 0 0 0 5px`. "Live" 12/16 weight 600 T:text2. Count 11/14 tabular +0.01em T:text3 (number of live items). When collapsed and something needs you: `margin-left:4; inline-flex; gap:4; 11/14 tabular T:text3` with a 10 px T:needs diamond then the needs count (tooltip "1 needs you" or "N need you"). Toggle button: `margin-left:auto; 24x24; radius 6; transparent; icon colour T:text3`, aria-label "Collapse Live" / "Expand Live", `aria-expanded`; inner chevron (viewBox 0 0 24 24, stroke 1.75, size 14, path `M6 9.5l6 6 6-6`) rotated 0deg open, -90deg closed, `transition: transform 140ms cubic-bezier(.22,1,.36,1)`.
- Items `<ul aria-label="Live items" style="list-style:none; margin:0; padding:0">`, at most 4 rows, then "+N more" (N = total - 4). Row `li: position:relative; display:flex; align-items:center; height:28`. Row button (`.vx-h .vx-row`): `flex:1; min-width:0; height:28; display:flex; align-items:center; gap:8; padding: 0 {5 or 66}px 0 5px; border:0; border-radius:7; background:transparent; text-align:left`. Padding-right is 66 for rows that carry a Review button, else 5.
  - Glyph slot 16x16; needs = diamond (12 px, T:needs), running = orbit (12 px, T:running; markup in 3.9).
  - Title: `flex:1; min-width:0; nowrap; overflow:hidden; 13/18; mask-image: linear-gradient(90deg,#000 calc(100% - 20px),transparent)`; colour T:text when needs you, else T:textRow.
  - Meta (non-review rows): `flex:none; inline-flex; gap:6; 11/14 tabular +0.01em T:text3`: optional kind glyph (12 px, stroke 1.75) then the time ("1m", "12m", "4m"). Kind glyphs: Vectorscope review = lens (3.2 Vectorscope icon at 12 px); cloud session = cloud `<path d="M7 18.5a4.5 4.5 0 0 1-.4-8.98 5.5 5.5 0 0 1 10.6 1.1A3.9 3.9 0 0 1 17 18.5z"/>` `<rect x="9.25" y="12" width="5.5" height="3.5" rx="0.8"/>`.
  - Review button (needs-you rows): `position:absolute; right:5; top:2; height:24; padding:0; transparent; display:grid`; inner pill `inline-flex; align-items:center; height:20; padding: 0 8px; box-sizing:border-box; border-radius:6; border:1px solid T:hairlineStrong; 11/14 weight 500; color T:text`, hover `.vx-h`. aria-label "Review {title}", title "Open the session at its permission prompt".
  - Tooltip: `{Status word} · {title} · {time}` (e.g. "Running · Recheck keyboard focus across menu reads · 12m").
- "+N more": `width:100%; height:24; display:flex; align-items:center; padding: 0 5px 0 29px; border-radius:7; transparent; 12/16 T:text3`, title "Show every live item in Search". Shown only with more than 4 items.
- **Listed once** (owner, 2026-12-22; SIG 4.3): a session that the strip draws has no row in Pinned or in its project. Its row moves here whole. The rows under "+N more" stay in their project, and with Live collapsed every row is back there. Project and host counts do not change.
  - Second line (needs-you rows): the row is 44 high instead of 28; 12/16 T:text2, ellipsis. Selected: `aria-current="page"`, T:rowSel and T:rowSelShadow.
  - Child rows: the ones the tree lists, at most 3, then "+N more". Connector relative to the row: trunk and elbow at left 12, node at left 18, text padding-left 23 (in the tree 25, 31 and 28). The rest is 3.8's child recipe.
  - Hover: 3.8's archive and "More for {title}" buttons and menu.
- Sample items (Chat, state `session`): "Fix Codium P8 CI" (needs, Review), "Recheck keyboard focus across menu reads" (running 12m), "Vectorscope review · PR #2184" (running 1m, lens), "Reproduce Windows packaging limit" (running 4m, cloud). State `permission` adds "Warn on review model evidence" (needs, Review) first; state `running` adds it as running 1m after the cloud item (so count 5, "+1 more").
- Items are ordered: needs-you first, then running. Stopped or finished items leave the strip.

### 3.5 Scroller (Chat 215-300)

`class="vx-scroll"`: `flex:1; min-height:0; overflow-x:hidden; overflow-y:auto; padding-bottom:12; mask-image: linear-gradient(180deg,#000 0,#000 calc(100% - 12px),transparent 100%)`; when scrolled more than 2 px the mask becomes `linear-gradient(180deg,transparent 0,#000 12px,#000 calc(100% - 12px),transparent 100%)`. (Sim and More draw only a 24 px bottom fade, `calc(100% - 24px)`; Chat's is built.) Scrollbar thin (1.4).

### 3.6 Pinned (Chat 217-235)

`role="group" aria-label="Pinned"`, `padding-top:16`. Label: `height:24; display:flex; align-items:center; padding: 0 18px; 12/16 weight 600 T:text3`, text "Pinned". Row wrapper `position:relative; padding: 0 8px`. Row button: `min-height:28; display:flex; align-items:flex-start; gap:8; padding: 5px 10px 5px 10px; box-sizing:border-box; border-radius:7; transparent; transition: background-color 120ms`. A pinned row has an empty 16x18 glyph slot (no status glyph, no logo), title 13/18 T:textRow with the 20 px fade mask, and the time (or diff) as meta 11/14 tabular T:text3. Selected pinned row uses the selected recipe (3.7). Sample: "Release 1.99.114 checklist", meta "1d", aria-label "Release 1.99.114 checklist, Done", tooltip "Release 1.99.114 checklist · Done · 1d". The group is hidden when nothing is pinned (More board `pinsShow`) and on first run.

### 3.7 Host groups (Chat 237-301)

For each host: `role="group" aria-label="{name}"`, `padding-top:16` for the first host, `12` for the next.
- Host header row: `display:flex; align-items:center; height:28; margin: 0 8px; gap:2`. Head button (`.vx-h .vx-row`): `flex:1; min-width:0; height:28; display:flex; align-items:center; gap:8; padding: 0 10px; border-radius:7; transparent; color:T:text2; aria-expanded`. Content: host glyph slot 14x14 in T:icon (This Mac: laptop `<rect x="5" y="5" width="14" height="10" rx="2"/>` `<path d="M3 19h18"/>`; Cloud computer: cloud (3.4 paths); server (More board, offline build-box): `<path d="M5.5 4.5h13A1.5 1.5 0 0 1 20 6v3a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 9V6a1.5 1.5 0 0 1 1.5-1.5zM5.5 13.5h13A1.5 1.5 0 0 1 20 15v3a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18v-3a1.5 1.5 0 0 1 1.5-1.5zM7.5 7.5h1M7.5 16.5h1"/>`, all viewBox 0 0 24 24 stroke 1.75 size 14); name 12/16 weight 600 nowrap ("This Mac", "Cloud computer"); ready dot `6x6; margin-left:-2; border-radius:50%; background:T:ready`; then a spacer; when the host is collapsed the right end shows counts `inline-flex; gap:6; 11/14 tabular T:text3`: optional needs diamond (10 px T:needs, `gap:3`) + needs count, then the active count (This Mac "3", Cloud computer "2"). Tooltip "This Mac · Runtime ready". Collapse state is per host; default both open.
- Add button: 24x24, radius 6, transparent, icon 14 T:icon plus `<path d="M12 5.5v13M5.5 12h13"/>`, `.vx-h`, aria-label and title "New session on This Mac" / "New session on Cloud computer".
- More board additions: (a) a "View" ghost button (`vxs-hv`: hidden until the host row is hovered or focused, then `inline-flex; height:24; padding: 0 6px; radius 6; 12/16 T:text2`, title "View options"); (b) when three or more hosts exist the head shows a 12 px chevron-down after the name (`margin-left:-4; T:text3`) and opens the Hosts menu; (c) offline host: dot becomes a hollow ring (`6x6; border:1.5px solid T:text3; margin-left:-2`) with "Offline" 11/14 T:text3, and under the header `padding: 4px 18px 0 40px; 12/16 T:text3` "Offline. Its sessions show again when it reconnects."; (d) empty host line "No sessions yet" same style.
- Project group row (`isProject`): wrapper `padding: 4px 8px 0`; button `.vx-h .vx-row`, `width:100%; height:28; display:flex; align-items:center; gap:8; padding: 0 10px; border-radius:7; transparent`. Chevron slot 16x16 T:text3 with a 12 px chevron (`M6 9.5l6 6 6-6`, stroke 1.75) rotated 0deg open, -90deg closed (`transition: transform 140ms cubic-bezier(.22,1,.36,1)`), always visible (no letter tile, BLEND 3.1). Name 13/18 weight 500 T:text, ellipsis. Branch (only codium "codium" and hands "hands"): mono 11/14 T:text3, margin-left -2. Spacer. Meta `inline-flex; gap:3; 11/14 tabular +0.01em T:text3`: needs diamond (10 px) when the project has a needs-you session, then the active count. Tooltip "{name} · {branch} · 1 needs you" or "{name} · {n} active". aria-expanded. Hover (More board): the meta is replaced (visibility hidden) by two 24x24 icon buttons at `position:absolute; right:12; top:6; gap:2`: "New session in {name}" (plus 14) and "More for {name}" (three dots 14), each `.vx-h`, radius 6; the dots button shows `T:rowPressed` while its menu is open.
- Label group (`isLabel`, "Morning queue" on the Cloud computer): wrapper `padding: 4px 8px 0`; row `height:24; padding: 0 10px; display:flex; align-items:center; 12/16 weight 600 T:text3` with the count right-aligned 11/14 weight 400 tabular.
- Session rows and "Show N more": 3.8.
- "N in Live": when every row of an open project is in Live and there is no "Show N more" row, one button stands in their place: `width:100%; height:26; padding: 0 10px 0 34px; radius 7; 12/16 T:text3`, text "1 in Live", title "Go to it in Live". Pressing it focuses that project's first row in Live.
- Defaults: This Mac projects open: vector, vector-codium; closed: vector-hands, vectordev.ai. Cloud: Morning queue and vector open. Project counts on the board: vector "4", vector-codium "1" (with diamond), vector-hands "5", vectordev.ai "2", Cloud vector "1", Morning queue "1".

### 3.8 Session rows (Chat 273-300; script mkRow 1654-1700)

Wrapper `position:relative; padding: 0 8px`. Button (`class "vx-row vx-h"`, or `vx-row` only when selected): `position:relative; width:100%; min-height:28 (44 when the row has a second line); display:flex; align-items:flex-start; gap:8; padding: 5px 10px 5px {10 + 18*level}px; box-sizing:border-box; border:0; border-radius:7; background: transparent (selected: T:rowSel); box-shadow: none (selected: T:rowSelShadow); text-align:left; transition: background-color 120ms`; `aria-current="page"` when selected. aria-label "{title}, {status word}[: {line2}][, unread]". Tooltip "{title} · {status word}[ · {line2}] · {meta}".
- Glyph slot `width:16; height:18; display:grid; place-items:center; flex:none; color: status colour` holding a 12 px glyph (viewBox 0 0 12 12):
  - Running (T:running `#A58CF2`): `<circle cx="6" cy="6" r="4.25" fill="none" stroke="currentColor" stroke-width="1.5" opacity="0.3"/>` + `<g style="transform-origin:6px 6px; animation: vx-orbit 1.6s linear infinite"><circle cx="6" cy="1.75" r="1.5" fill="currentColor"/></g>`.
  - Needs you (T:needs `#E2AB57`): `<rect x="2" y="2" width="8" height="8" rx="1.5" transform="rotate(45 6 6)" fill="currentColor"/>`.
  - Failed (T:failed `#E8777D`): `<circle cx="6" cy="6" r="5.5" fill="currentColor" fill-opacity="0.18"/>` + `<path d="M3.6 3.6l4.8 4.8M8.4 3.6L3.6 8.4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>`.
  - Ready to review (T:ready `#62C48D`): `<circle cx="6" cy="6" r="4.75" fill="none" stroke="currentColor" stroke-width="1.5"/>` + `<path d="M3.9 6.1l1.4 1.4 2.8-2.9" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>`.
  - Queued (T:text3): `<circle cx="6" cy="6" r="4.4" fill="none" stroke="currentColor" stroke-width="1.25" stroke-dasharray="2 2"/>`.
  - Done: no glyph (empty slot). Archived (More board, "Show archived" on): 12 px archive glyph (viewBox 0 0 24 24, stroke 2) `<path d="M4 5.5h16v3.5H4zM5.5 9v8.5A1.5 1.5 0 0 0 7 19h10a1.5 1.5 0 0 0 1.5-1.5V9M10 12.5h4"/>` in T:text3, title colour T:text3.
- Body `flex:1; min-width:0; display:flex; flex-direction:column`. Line 1 `display:flex; align-items:center; gap:8; height:18`: title `flex:1; min-width:0; nowrap; overflow:hidden; 13/18; mask-image linear-gradient(90deg,#000 calc(100% - 20px),transparent)`; colour T:text when emphasised (selected, needs you, failed, unread) else T:textRow. Meta `flex:none; inline-flex; align-items:center; gap:6; 11/14 tabular +0.01em`; colour T:text2 when selected else T:text3; contents: the diff (`inline-flex; gap:4`; "+318" in T:diffAdd, "−32" in T:diffDel) when the row has a diff, otherwise the time ("12m", "2h", "3h", "1d", "6:00"); an unread dot (`6x6; border-radius:50%; background:T:text`) before the time on unread rows. Line 2 (only when set; needs-you and failed rows): `white-space:nowrap; overflow:hidden; text-overflow:ellipsis; 12/16 T:text2`.
- Hover (More board only): archive and "More for {title}" 24x24 buttons at `position:absolute; z-index:2; right:12; top:2; gap:2` replace the meta (meta `visibility:hidden`); archive icon is the 14 px archive path above; the dots button shows T:rowPressed while its menu is open.
- Child rows (level 1; padding-left 28): connector spans (wrapper-relative): trunk `position:absolute; left:25; top:{-8 for the first child else 0}px; width:1; height:{end - top}px; background:T:connector (rgba(255,255,255,0.14))` where end = row height, or 8 for the last child; elbow `left:25; top:8; width:7; height:6.5; border-left:1px solid T:connector; border-bottom:1px solid T:connector; border-bottom-left-radius:6`; node `z-index:1; left:31; top:12; 4x4; border-radius:50%`, colour T:text when the row is selected, T:connector for done rows, else the status colour.
- "Show N more": wrapper `padding: 0 8px`; button `.vx-h .vx-row`, `width:100%; height:26; padding: 0 10px 0 34px; radius 7; 12/16 T:text3`; label "Show 7 more" when rows are listed, "Show 5 sessions" when the project is open but lists none.
- Sample rows (reference content, Chat 1654-1688): all rows, before the ones Live draws are taken out (3.4). vector project: [fresh session when a message was sent from New session], "Recheck keyboard focus across menu reads" (running, 12m) with children "Swarm worker 2" (running, +142 −18) and "Review: Hands Windows fixes" (ready, 12m); "Warn on review model evidence" (ready, +318 −32; status follows the `view` tweak: running, or needs you with line 2 "Wants to run pnpm --filter @vector/core test model-evidence"); "Give the packaging dry-run a Windows-sized limit" (failed, 2h, line 2 "Checks failed · 3"); "Shorten Windows installer progress copy" (done, 3h, unread dot until opened). vector-codium: "Fix Codium P8 CI" (needs, 2m, line 2 "Wants to run pnpm install --frozen-lockfile"). Cloud: Morning queue "Upgrade the site's framework on vectordev.ai" (queued, 6:00); vector "Reproduce Windows packaging limit" (running, 4m).

### 3.9 Account row and footer (Chat 303-373; More 300-326)

`display:grid; grid-template-columns: minmax(0,1fr) auto auto; (More board, with Update: minmax(0,1fr) auto auto auto); align-items:center; gap:4; padding: 8px 12px; height:50; box-sizing:border-box; flex:none; position:relative; border-top:1px solid T:hairline`.
- Account chip: `min-width:0; height:34; display:flex; align-items:center; gap:8; padding:4; border-radius:6; transparent` (open: T:rowHover in Chat, T:rowPressed in More); `aria-haspopup="dialog"`, aria-label "Account: You, Codium Max" (+ ", Founding member" when `founding`), title "Account" (Chat) or "You · Codium Max" (More and the rail; More wins because the Update button truncates the text and the tooltip carries the full words). Avatar `24x24; border-radius:50%; background:T:avatar (= accent); color:#FFFFFF; display:grid; place-items:center; 11/14 weight 500; flex:none`, text "Y". Text `min-width:0; nowrap; ellipsis; 12.5/16 weight 400`: "You" T:text, " · " T:text3, "Codium Max" T:text2. Founding pill (`founding` tweak): `flex:none; margin-left:-2; inline-flex; align-items:center; height:16; padding: 0 6px; border-radius:8; border:1px solid T:accent40; 10/14 weight 500; color T:accentText`, text "Founding".
- Help: 28x28, radius 7, icon 14 (viewBox 0 0 16 16, stroke 1.25): `<circle cx="8" cy="8" r="6.1"/>`, `<path d="M6.2 6.25a1.85 1.85 0 0 1 3.6.55c0 1.15-1.8 1.35-1.8 2.4"/>`, `<circle cx="8" cy="11.35" r="0.7" fill="currentColor" stroke="none"/>`; colour T:iconQuiet `rgba(255,255,255,0.38)`; hover colour `#ECEBEF`; open: background T:rowHover (Chat) or T:rowPressed (More, Sim) with colour T:text (Chat). aria-haspopup="menu", title "Help".
- Update (More board only; always shown on that board, see section 8 of the app map): button `flex:none; height:24; inline-flex; align-items:center; gap:5; padding: 0 10px; border-radius:6; border:1px solid T:activeBorder; background:T:activeFill; 12/16 weight 500; color T:accentText; white-space:nowrap`; hover `rgba(182,159,247,0.16)`; icon 14 (viewBox 0 0 14 14, `fill none; stroke currentColor; stroke-width 1.3`) `<path d="M7 11V3M3.5 7.63L7 11L10.5 7.63"/>`; label "Update"; installing: 12 px spinner (`<circle cx="6" cy="6" r="4.5" fill="none" stroke="currentColor" stroke-width="1.5" opacity="0.3"/>` + `<path d="M6 1.5a4.5 4.5 0 0 1 4.5 4.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>`, rotating 0.9s linear) and label "Updating…", `aria-busy`. Tooltip "Restart to update to Vector 2.0.1" ("Updating to Vector 2.0.1" while installing). Click opens the restart dialog (More 903-950: "Restart to update to Vector 2.0.1?", Later / Restart now). Chat's footer has no Update button: the update state is not a Chat tweak; build the footer as More draws it, showing Update only when an update waits (BLEND 3.2) except that the app map 8 says the board shows it always; the real app shows it only when there is one.
- Settings: 28x28, radius 7, transparent, colour T:iconQuiet, hover `#ECEBEF`; icon 14 (viewBox 0 0 16 16, stroke 1.25) `<path d="M8 10.35A2.35 2.35 0 1 0 8 5.65a2.35 2.35 0 0 0 0 4.7Zm4.72-1.35a4.8 4.8 0 0 0 0-2l1.2-.92-1.2-2.08-1.42.58a5.1 5.1 0 0 0-1.72-1L9.4 2H6.6l-.18 1.58a5.1 5.1 0 0 0-1.72 1L3.28 4l-1.2 2.08 1.2.92a4.8 4.8 0 0 0 0 2l-1.2.92L3.28 12l1.42-.58a5.1 5.1 0 0 0 1.72 1L6.6 14h2.8l.18-1.58a5.1 5.1 0 0 0 1.72-1l1.42.58 1.2-2.08-1.2-.92Z"/>`; title "Settings  ⌘,". Selected (Settings open): the gear takes the selected recipe (app map 4.2 "Settings gear selected").
- Account dialog (Chat 307-330): `role="dialog" aria-label="Account" class="vx-pop"`, `position:absolute; z-index:40; left:8; bottom:54; width:280; padding:4; radius 10;` menu fill, border, shadow as the menu recipe. Blocks: (1) header `flex; gap 8; padding: 8px 10px 4px` avatar 24 + "You · Codium Max" 12.5/16; (2) `padding: 6px 10px 10px`: meter `role="meter" aria-label="Share of this month's Codium usage left" aria-valuenow=64`, track `height:4; radius 2; background T:hairlineStrong; overflow hidden`, fill `width:64%; height:100%; radius 2; background T:accent`; caption `margin-top:6; 12/16 tabular T:text2` "64% of this month left · renews Dec 1"; (3) separator; (4) heading `padding: 6px 10px 4px; 11/14 weight 500 T:text3` "Activity"; (5) `padding: 2px 10px 8px`: row "5 day streak" 12/16 T:text + spacer + seven 6x6 dots gap 4 (days: off off on on on on on; on = T:accent, off = T:hairlineStrong); then `margin-top:4` "Favourite model: Codium Auto" and "14 chats completed this week" 12/16 T:text2; (6) separator; (7) rows "Pair a phone…", "Account settings", "Plans"; (8) separator; (9) "Sign out". Rows are the menu row recipe (28 tall, padding 0 10, text-row).
- Help menu (Chat 331-346; More/Sim add the first two rows): `role="menu" aria-label="Help" class="vx-pop"`, `position:absolute; z-index:40; left:104; bottom:54; width:220; padding:4; radius 10`, menu recipe. Rows (28 tall, padding 0 10, 13/18 T:textRow, hover T:text): [More and Sim: "Take the tour" (title "Replays the five-card walkthrough (Walkthrough board)"), separator], Docs, Best practices, Changelog (title "Opens vectordev.ai/docs/changelog in your browser"), Send feedback, separator, Diagnostics, Open debug tools. Build with "Take the tour" (the newer boards; the Walkthrough board exists).

### 3.10 Menus opened from the sidebar (More board 327-417)

All use the menu recipe (`position:absolute; z-index:40; padding:4; radius:10; bg T:menu; border 1px T:raisedBorder; shadow T:menuShadow; text-align:left; class vx-pop`), rows 28 tall, `padding: 0 8px 0 10px` (or `0 10px` when no meta or check), 13/18 T:textRow, hover text T:text. Key chips: `flex:none; height:18; inline-flex; align-items:center; padding: 0 5px; radius:4; border:1px solid T:hairlineStrong; 11/14 T:text2`. Check slot 14x14 in T:accentText with the path `M5.5 12.5l4.2 4.2 8.8-9.4` (stroke 2).
- Host "+" menu (`role="menu" aria-label="New on {host}"`; top = the host row's top clamped; `left:252; width:240`): "New session on {host}" with key chip "⌘N" (flex 1), "Open a folder…" (aria-haspopup dialog), "Clone from GitHub…". (Workflows adds "New workspace… ⇧⌘W"; app map 8 item 5 is open: the board wins, i.e. three rows.)
- Hosts menu (three or more hosts; `aria-label="Hosts"`; `top: first host top + 32; left:8; width:280`): radio rows with the host glyph slot (16, glyph 14), name, status dot (ready) or "Offline" (ring + 11/14 T:text2), then run count (10 px orbit T:running + count) and needs count (10 px diamond T:needs + count), 14 px check slot at the end; separator; "All hosts" radio (`padding: 0 8px 0 34px`); "Pair a phone…" and "Add server…" (`padding: 0 10px 0 34px`).
- View menu (`aria-label="View options"`; `left:252; width:248`): four submenu rows "Group by" (value "Project"), "Sort projects" ("Manual"), "Second line" ("Attention only"), "Density" ("Default"), each `flex:1` label, value 12/16 T:text2, 12 px chevron-right (`M9.5 6l6 6-6 6`); separator; "Show archived" (checkbox, check at the end); "Mark all read"; "Status legend" (submenu); separator; "Host settings…"; "Disconnect" (only for a remote server host). Submenu `left:496; width:200` radio rows: Group by Project / Status / Recent; Sort projects Manual / Recent activity; Second line Attention only / All rows; Density Compact / Default / Comfortable. Legend `role="group" aria-label="Status legend"` `left:496; width:216`: heading "What the marks mean" (11/14 weight 500 T:text3, padding 6 10 4), then 28 tall rows with the 12 px glyph in a 16 slot: Running, Needs you, Failed, Ready to review, Queued or scheduled, Paused (`<path d="M4.5 3v6M7.5 3v6" stroke-width="1.5" stroke-linecap="round"/>` in T:text2), Stopped (`<rect x="2" y="2" width="8" height="8" rx="2" fill="none" stroke="currentColor" stroke-width="1.5"/>` in T:text3), Unread (6 px dot in T:text).
- Project menu (`aria-label="{project} options"`; `left:252; width:240`): New session, Edit repository… (dialog), Trust this repository… (only while the repository is untrusted), Clear notifications, separator, Close repository (title "Removes it from the sidebar. Files stay where they are.").
- Session row menu (`aria-label="{title} options"`; `left:252; width:240`): Open in new window, Rename, Pin/Unpin, Mark as unread/Mark as read, Move to Cloud computer… (dialog), Copy session link, separator, Archive/Unarchive.
- Position rule: menus open beside the row that opened them: `top` = that row's top, clamped to `max(52, min(top, windowHeight - menuHeight - 8))`.
- Dialogs opened from the sidebar (Getting started 560 wide, Edit repository 480, Send feedback 520, release notes 560, restart-to-update): `role="dialog" aria-modal`, `border-radius:12; background:T:main; border:1px solid T:raisedBorder; box-shadow:T:menuShadow; max-height:80%`, title 15/20 weight 600, 24x24 close button; over a scrim `rgba(0,0,0,0.32)` with `padding:16`. Their contents belong to the dialogs map; not specified here.

### 3.11 Hidden sidebar (`sidebar=hidden`)

No sidebar. The main column fills the window. Header row 1 gets `padding-left: 78px` and starts with a group `display:flex; margin-right:8` holding Show sidebar (28x28 r7, same icon as Hide sidebar, aria "Show sidebar", title "Show sidebar  ⌘B"), Back, Forward (same buttons and disabled rule as 3.1). The Live pill appears in the header (4.4 item 1).

### 3.12 Collapsed rail (`sidebar=rail`, Chat 348-383)

`<nav aria-label="Vector sidebar, collapsed">`: 52 wide, `display:flex; flex-direction:column; align-items:center`, same fill, blur and edge as the sidebar. Contents top to bottom:
1. Spacer `height:44` (traffic lights).
2. Group `display:flex; flex-direction:column; align-items:center; gap:2` of 36x32 buttons (radius 8, transparent, `.vx-h`, icon 16 in T:icon): Show sidebar (title "Show sidebar  ⌘B", the sidebar icon plus `<path d="M13.5 10l2 2-2 2"/>`), New session (title "New session  ⌘N"), Search ("Search  ⌘K"), Live (title "Live"; aria-label "Live: N items, M needs you"; icon `<circle cx="12" cy="12" r="2"/>` + `<path d="M8.2 8.2a5.4 5.4 0 0 0 0 7.6M15.8 8.2a5.4 5.4 0 0 1 0 7.6M5.4 5.4a9.3 9.3 0 0 0 0 13.2M18.6 5.4a9.3 9.3 0 0 1 0 13.2"/>`; corner badge `position:absolute; right:3; top:2; 14x14`: a 10x10 radius-2 square rotated 45deg in T:needs with `box-shadow: 0 0 0 1.5px T:sidebar` and the count centred at 8/8 weight 700 `#161519`; click opens the Live popover anchored `left:8`), Vectorscope (aria-label "Vectorscope, 3 open pull requests"). No Automations or On-call in the rail on the board (section 14).
3. Separator `20x1; margin: 8px 0; background T:hairline`.
4. Attention tiles, `gap:4`: one 36x32 tile per running, needs-you or unread session; glyph alone, 14 px, centred (needs = diamond; running = ring plus dot (static); unread = 6 px dot in T:text). Colour = status colour (unread T:text). Selected: `T:rowSel` + `T:rowSelShadow`, aria-current. Tooltip "{title} · {project}"; aria-label "{title}, {status}".
5. Spacer `flex:1`, account button 36x32 holding the 24 px avatar (title "You · Codium Max"), Settings button 36x32 `margin: 2px 0 8px` with the 16 px gear (same path, size 16).
Header padding-left is 26 px with the rail.


---

## 4. Header row 1 (Chat 380-475; script 1769-1880)

`<main aria-label="{session title | New session}">`: `position:relative; z-index:1; flex: 999 1 560px; min-width:0; display:flex; flex-direction:column; background:T:main; color:T:text`.

`<header>`: `flex:none; position:relative; z-index:20; height:44; display:flex; align-items:center; gap:4; padding: 0 12px 0 {padL}; background:T:main; box-shadow: 0 1px 0 {line}; transition: box-shadow 120ms`.
- `padL`: 20 expanded, 26 rail, 78 hidden (traffic lights).
- `line`: `T:hairline` once the transcript has scrolled (`scrollTop > 0`, session view only), otherwise `transparent`. The header never draws a permanent bottom line.
- Left to right: [hidden only: Show sidebar group, 3.11] / title group / flexible spacer / Live pill / branch chip / status chip / Tasks / Changes / Terminal.

### 4.1 Title group

- Session route (`isSession`): `flex: 0 1 auto; min-width:0; max-width:52%; display:flex; align-items:center; gap:6`.
  - Branch-fork glyph slot (`display:grid; place-items:center; flex:none; color:T:icon`), svg 14, viewBox 0 0 16 16, stroke 1.25: `<path d="M4.1 2.3v6.1a2.7 2.7 0 0 0 2.7 2.7h2.45M4.1 2.3a1.1 1.1 0 1 0 0 2.2 1.1 1.1 0 0 0 0-2.2Zm7.8 8.8a1.1 1.1 0 1 0 0 2.2 1.1 1.1 0 0 0 0-2.2Zm0 0V5.85A2.7 2.7 0 0 0 9.2 3.15H7.45"/>`.
  - Title: `flex: 0 1 auto; min-width:0; nowrap; overflow:hidden; ellipsis; 13px/18px; weight 500; color T:text`. Content: the session title.
  - Project name (`.vxs-nw`): `flex: 0 100 auto; min-width:0; margin-left:2; nowrap; ellipsis; 11px/14px; color T:text3`; `title` = project path (for example `~/code/vector`). Shrinks first (shrink factor 100). Hidden below 1100 px window width.
- New-session route: a single span "New session", `nowrap; 13px/18px; color T:text2`. No glyph.
- Rename: the title is not a control in row 1; renaming is in the session menu (5.4) and by clicking the child crumb (5.2).

### 4.2 Live pill (header, visible only when the sidebar is not expanded and at least one live item exists)

Condition: `pillShow = !expanded && liveItems > 0`. Button: `flex:none; height:24; display:inline-flex; align-items:center; gap:4; margin-right:4; padding: 0 8px; box-sizing:border-box; border-radius:12; border:1px solid T:hairlineStrong; background:transparent; 11px/14px; tabular-nums; color T:text2`; class `.vx-h`; `aria-expanded`; aria-label "Live: 1 needs you, 3 running" (singular "needs you", plural "need you"); title "Live  ⌘⇧L". Content: needs diamond (10 px, T:needs, 3.2 path) + needs count, a "·" separator (`margin: 0 2px; color T:text3`), running orbit (10 px, T:running, static ring plus dot: `<circle cx="6" cy="6" r="4.25" fill="none" stroke="currentColor" stroke-width="1.5" opacity="0.3"/>` `<circle cx="6" cy="1.75" r="1.5" fill="currentColor"/>`) + running count. Count of running = total live items minus needs-you items.

### 4.3 Live popover (header pill or rail Live button)

`<div role="dialog" aria-label="Live" class="vx-pop">`: `position:absolute; z-index:60; top:40; right:12 (from the pill) or left:8 (from the rail button, `left:8; right:auto`); width:320; padding:4; box-sizing:border-box; border-radius:10; background:T:menu; border:1px solid T:raisedBorder; box-shadow:T:menuShadow; color:T:textRow`.
- Header: `display:flex; align-items:center; gap:6; height:28; padding: 0 2px 0 10px`: "Live" 12/16 weight 600 T:text2; count 11/14 tabular T:text3; spacer; close button 24x24, radius 6, T:text3, aria-label "Close Live", icon 14 (viewBox 0 0 24 24, stroke 1.75) `M6.5 6.5l11 11M17.5 6.5l-11 11`.
- List (all items, no 4-item cap): rows `.vx-h .vx-row`, `width:100%; height:32; display:flex; align-items:center; gap:8; padding: 0 10px; border-radius:7`. Glyph slot 16 (needs diamond 12 px T:needs; running ring and dot 12 px T:running, static); title `flex:1; nowrap; ellipsis; 13/18`, colour T:text when needs you else T:textRow; needs-you rows show a "Review" pill (`flex:none; inline-flex; height:20; padding: 0 8px; radius 6; border:1px solid T:hairlineStrong; 11/14 weight 500; T:text`); other rows show the time (`flex:none; 11/14 tabular; T:text2`). Clicking a row closes the popover and opens that session (the Vectorscope row only closes the popover on this board; in the app it opens the review).
- Dismiss: Esc, outside click, or the close button.

### 4.4 Branch chip and Switch-branch popover (session route only)

Wrapper `position:relative; flex:none; display:inline-flex`. Chip (`class vxs-hchip`, or none when open): `height:22; max-width:180; margin: 1px 0; display:inline-flex; align-items:center; gap:6; padding: 0 7px; box-sizing:border-box; border-radius:6; border:1px solid T:chipBorder; background:T:chipFill; mono 11px/14px; color T:text2; nowrap; transition: background-color 120ms, border-color 120ms`. Contents: branch name (`min-width:0; overflow:hidden; text-overflow:ellipsis`) and a chevron-down (12 px, viewBox 0 0 20 20, stroke 1.75, path `M6.67 8.33L10 11.67L13.33 8.33`, opacity 0.7). aria-haspopup="dialog", aria-label "Branch {name}. Switch branch", title "Switch branch". Hover (`.vxs-hchip:hover`): bg `rgba(255,255,255,0.045)`, border `rgba(255,255,255,0.12)`, text `#ECEBEF`. Open: bg T:rowPressed, border T:hairlineStrong, colour T:text.

Popover (`role="dialog" aria-label="Switch branch" class="vx-pop"`): `position:absolute; z-index:60; top: calc(100% + 6px); left:0; width:300; padding:4; radius 10`, menu recipe.
- Search field: wrapper `padding: 4px 4px 6px`; visually hidden label "Switch to or create a branch"; `input type=search`, placeholder "Switch to or create a branch", `display:block; width:100%; height:28; padding: 0 10px; radius 7; border:1px solid T:hairline; background:T:rowHover; 13/18; color T:text; outline:none`.
- Branch rows: `.vx-h .vxs-mi`, `height:28; padding: 0 10px; gap:8; radius 6`, mono 12px/16px; colour T:text for the current branch, else T:textRow; check at the end (14 px, T:accentText, viewBox 0 0 24 24, stroke 1.75, path `M5.5 12.5l4 4 9-9`; `visibility:hidden` on other rows). `aria-current` on the current one. Sample list: main, scope-evidence, codium, hands.
- Separator (`margin: 4px 6px`, T:hairline).
- "Create branch": menu row, glyph slot with a 14 px plus (`M12 5.5v13M5.5 12h13`, T:icon), 13/18.
- Blocked state (agent working): branch rows and "Create branch" are `disabled` with colour T:textDisabled (`#5D5B63`), and a note appears at the bottom: `padding: 6px 10px; 12/16; T:text3` "Wait for the agent to finish before switching branches."

### 4.5 Status chip (session route only)

`role="status"`, aria-label = word. `flex:none; height:22; margin: 1px 0; display:inline-flex; align-items:center; gap:6; padding: 0 7px; box-sizing:border-box; border-radius:6; border:1px solid T:chipBorder; background:T:chipFill; 11px/14px; color T:text2; nowrap` (`.vxs-nw`, hidden below 1100 px). Ready: 6x6 dot in T:ready and the word "Ready". Working (running or needs you): the 10 px running orbit (`vx-orbit 1.6s linear infinite`, T:running) and "Agent working". Never interactive.

### 4.6 Toolbar toggle buttons (Tasks, Changes, Terminal)

Shared shape: `flex:none; height:24; display:inline-flex; align-items:center; gap:5; padding: 0 7px 0 6px; box-sizing:border-box; border-radius:6; border:1px solid {border}; background:{bg}; box-shadow:{shadow}; color:{color}; 12px/16px; nowrap; transition: background-color 120ms, border-color 120ms`; icon 14 (viewBox 0 0 20 20, stroke 1.5, round); label `.vxs-tl` (hidden below 1100 px, leaving the icon; keep the tooltip). `aria-pressed`.
- Off: class `.vxs-tool`, transparent bg and border, colour T:text2; hover bg `rgba(255,255,255,0.045)`, border `rgba(255,255,255,0.06)`, colour `#ECEBEF`.
- On, purple accent (`active` tweak default): bg T:activeFill, border T:activeBorder, colour T:accentText, no shadow, no hover class. On, neutral accent: bg T:rowSel, border transparent, `box-shadow: T:rowSelShadow`, colour T:text.
- Tasks (`margin-left:4`; session route only): icon path `M10 2.08V17.92M7.08 3.75H2.08V16.25H7.08M12.92 16.25H17.92V3.75H12.92`; label "Tasks"; title "Background tasks  ⌘⇧B" (or "Background tasks, 1 running  ⌘⇧B"); badge while the agent works (`min-width:14; height:14; padding: 0 3px; radius 4; mono 10px/14px weight 600; tabular`; bg T:badgeAccFill, text T:accentText) with "1", aria-label "1 running". Badge appears only when a background task is running (Chat: warn session, state not `session`).
- Changes (session route only): icon `<rect x="2" y="2" width="16" height="16" fill="currentColor" fill-opacity="{0.1 when open else 0}" stroke="none"/>` `<path d="M7 14.5H13M7 8H13M10 5V11M18 18V2L2 2L2 18H18Z"/>`; label "Changes"; title "Toggle review  ⌘⇧R"; badge always when files changed: bg T:badgeFill, text T:badgeText, "6", aria-label "6 changed files".
- Terminal (always, including New session): icon `M6.5 8L8.64 10L6.5 12M10.93 12H13.5M2 18H18V2H2V18Z`; label "Terminal"; title "Toggle terminal  ⌃`" (Ctrl+backtick).
- Panels button and menu (Simulator 299-328 and script 1021-1060; More draws the same): after Terminal the Simulator board adds a fourth button `flex:none; height:24; display:inline-flex; align-items:center; gap:2; padding: 0 4px 0 5px; border-radius:6; border:1px solid {border}`, `class vxs-tool` when closed; aria-label "Panels", `aria-haspopup="menu"`, `aria-expanded`, title "Panels  ⌥⌘0". Contents: a 14 px side-panel glyph (viewBox 0 0 20 20, stroke 1.5) `<path d="M2.08 3.75H17.92V16.25H2.08Z M12.5 3.75V16.25"/>` then a 12 px chevron-down (`M6.67 8.33L10 11.67L13.33 8.33`, stroke 1.75, T:text3). Pressed (a side panel is open): bg T:activeFill, border T:activeBorder, colour T:accentText. Menu: `role="menu" aria-label="Panels" class="vx-pop"; position:absolute; z-index:60; top:30; right:0; width:252; padding:4; radius 10` menu recipe; heading "Beside the chat" (`padding: 6px 10px 4px; 11/14 weight 500 T:text2`); rows `role="menuitemradio"`, 28 tall, `padding: 0 8px 0 10px; gap:8`, 16 slot with 14 px glyph T:icon, label flex 1, check (14 px, T:accentText, `M5.5 12.5l4.2 4.2 8.8-9.4`, stroke 2) when on, key chip (`height:18; padding: 0 5px; radius 4; border:1px solid T:hairlineStrong; 11/14 T:text2`). Rows: Changes (`⇧⌘R`, glyph = the Changes icon), Browser (`⌥⌘2`, window glyph `<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><path d="M3.5 9.5h17"/>`), Plan (`⌥⌘3`, checklist `M9.58 13.75H17.08M9.58 6.25H17.08M2.92 6.67L4.58 7.92L7.08 4.17M2.92 14.17L4.58 15.42L7.08 11.67`, viewBox 0 0 20 20), Artifacts (`⌥⌘4`, `M6.25 2.5H17.5V13.75H6.25Z M2.5 6.25V17.5H13.75`), iOS Simulator (`⌥⌘5`, phone `<rect x="7" y="3" width="10" height="18" rx="2.5"/><path d="M11 18h2"/>`), separator, Context (no key; glyph `<circle cx="7" cy="7" r="5.5" opacity="0.4"/><path d="M7 1.5a5.5 5.5 0 0 1 4.6 2.5"/>`, viewBox 0 0 14 14), separator, "Hide side panel" / "Show side panel" (`⌥⌘0`, side-panel glyph). Chat (the primary board) draws Tasks, Changes and Terminal as three direct buttons and no Panels menu. Build both: the three direct buttons, then the Panels menu for the rest, and flag the Browser and iOS Simulator rows for the owner (section 14, items 4 and 5).
- No Share, Open-in or More buttons in row 1; they live in row 2 (5.4).


---

## 5. Header row 2 and session menu (Chat 489-550)

Row 2 is the first child of the conversation `<section>` on session routes only. It does not exist on New session.

### 5.1 Strip

`flex:none; position:relative; z-index:6; height:32; display:flex; align-items:center; gap:4; padding: 0 12px 0 20px; background: linear-gradient(180deg,#161519 0%,#161519 70%,rgba(22,21,25,0) 100%)` (a fade into the transcript; `#161519` = T:main). Left: the sub-agent breadcrumb (child sessions only). Right: usage chip, context ring, More options.

### 5.2 Sub-agent breadcrumb (`<nav aria-label="Subagent of">`, only when the session has a parent)

`min-width:0; display:flex; align-items:center; gap:4`. Parent button (`.vx-h .vxs-gh`): `min-width:0; max-width:260; height:24; padding: 0 6px; margin-left:-6; radius 6; transparent; nowrap; ellipsis; 12/16 weight 500; T:text3` (hover text `#ECEBEF`); clicking goes to the parent session. Separator "/" `11/14 T:text3`, aria-hidden. Child name span (`.vx-h`, title "Rename"): `min-width:0; height:24; inline-flex; align-items:center; padding: 0 6px; radius 6; nowrap; ellipsis; 12/16 weight 500; T:text`.

### 5.3 Usage chip and context ring (right cluster; each wrapped in `.vxs-tiph` for the 300 ms tooltip)

- Usage chip: button `height:24; display:grid; place-items:center; padding:0; border:0; radius:10; transparent`, aria-label "Session usage: Codium", aria-describedby the tooltip. Inner pill (`.vx-h`): `height:20; inline-flex; align-items:center; gap:5; padding: 0 8px; box-sizing:border-box; radius:10; border:1px solid T:hairline; background: rgba(236,235,239,0.03); 11/14 weight 500 tabular; color T:accentText`; text "Codium". The pill never shows tokens or a price (owner direction: "Codium" label, percentages only).
- Tooltip (`role="tooltip" class="vxs-tip"`): `top:28; right:0; width:230; padding: 8px 10px; radius:10; bg T:menu; border T:raisedBorder; shadow T:menuShadow; 12/16`. Rows `display:flex; align-items:center; gap:8; min-height:20`: label T:text3 (weight 500 for the "Of which" heading, 400 else) and value T:text tabular. Rows: "Session cost" Codium; "This run" Codium; "Tokens" Codium; "Of which" (heading, no value); "Helpers" Codium (indent 10); "Subagents" Codium (indent 10); "Desktop task spend" Codium. Footer: `margin-top:6; padding-top:6; border-top:1px solid T:hairline; 11/14 T:text3` "Codium sessions count toward your plan, not a bill."
- Context ring: button 24x24, radius 6, transparent, `.vx-h`, aria-label "View context usage"; svg 14 viewBox 0 0 14 14: track circle `cx=7 cy=7 r=5.5 stroke T:hairlineStrong stroke-width 1.5 fill none`; value circle same with `stroke T:text3; stroke-linecap round; stroke-dasharray="13.1 34.6"; transform="rotate(-90 7 7)"` (38% of the 34.6 circumference = 13.1; compute dash = share x 34.6). Tooltip `top:28; right:0; width:120`: rows "Cost" Codium, "Usage" 38% (tabular), "Tokens" Codium (labels T:text3, values T:text).

### 5.4 Session menu ("More options", not shown for child sessions)

Trigger: 24x24, radius 6, icon T:icon, `.vx-h`; open bg T:rowPressed; aria-haspopup="menu", aria-label and title "More options". Icon: svg 14, viewBox 0 0 16 16, three `rect`s 1.6x1.6 rx 0.4 at (2.2,7.2), (7.2,7.2), (12.2,7.2) filled currentColor.
Menu: `role="menu" aria-label="Session options" class="vx-pop"; position:absolute; z-index:60; top:28; right:0; width:220; padding:4; radius 10`, menu recipe. Rows (28 tall, `padding: 0 10px`, 13/18, `.vx-h .vxs-mi`): "Share publicly…", "Rename", "Pin", "Copy link", "Open in" (submenu: label flex 1, 12 px chevron-right T:text2, `padding: 0 8px 0 10px`), "Transcript view" (submenu, value "Normal" 12/16 T:text2 then chevron), separator, "Archive", "Delete…" (colour T:diffDel). aria-haspopup="menu" on the two submenu rows. Esc closes and returns focus to the trigger.

---

## 6. Transcript (Chat 552-805)

Scroller: `class="vx-scroll"; flex:1; min-height:0; overflow-y:auto; padding: 0 32px; mask-image: linear-gradient(180deg,transparent 0,#000 24px)`; onScroll sets the header hairline (4). Column: `max-width:720; margin: 0 auto; padding: 8px 0 28px; display:flex; flex-direction:column; gap:16`. Body text everywhere is 14px/22px T:text unless noted. Rail rows share one geometry ("activity row"):

Activity row (collapsed tool group, thinking, shell): `display:flex; align-items:center; gap:8; width: calc(100% + 16px); min-height:28; margin: 0 -8px; padding: 4px 8px; box-sizing:border-box; border-radius:7; transparent; 13px/20px; color T:text3`, `.vx-h` when it is a button. Lead glyph slot `display:grid; place-items:center; flex:none` holding a 16 px icon (T:text3), verb in `flex:none; weight 500; color T:text2`, then the object in `min-width:0; nowrap; ellipsis` (mono 12px for paths and commands), `flex:1` spacer, result `flex:none; 12px`, chevron (12 px, `M9.5 6l6 6-6 6`, rotates 0deg closed and 90deg open, `transition: transform 140ms cubic-bezier(.22,1,.36,1)`), `aria-expanded`.

### 6.1 User message

Wrapper `.vxs-um; position:relative; align-self:flex-end; max-width:80%`. Bubble: `box-sizing:border-box; padding: 10px 14px; border-radius:12; background:T:rowHover; 14/22 T:text; white-space:pre-wrap`. Screenshot thumb (when attached): `margin-top:6; display:flex; justify-content:flex-end`, tile 40x40, radius 8, `border:1px solid T:hairline`, `background: linear-gradient(160deg,#2C2A33 0%,#1C1B21 100%)`, aria-label "Attached screenshot.png". Hover meta (`.vxs-umeta`, hidden until hover or focus-within, 120 ms fade): `position:absolute; z-index:1; top:100%; right:0; height:24; display:flex; align-items:center; gap:2` with the time (11/14 tabular T:text3, e.g. "11:42") and a Copy button (24x24, r6, T:icon, aria-label "Copy message", title "Copy", icon 14: `<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2"/>`).

### 6.2 Assistant text

`<p style="margin:0; 14/22; color T:text">`. Inline code: mono 12.5px, `padding: 1px 4px; border-radius:4; background: rgba(255,255,255,0.06); color:#D6D3DB`. Diff counts inline: T:diffAdd and T:diffDel with tabular-nums.

### 6.3 Tool groups (collapsed activity rows; stack gap 4)

- "Explored" (search plus reads): glyph search (3.2 Search icon, 16), verb "Explored", object "1 search, 2 reads"; open: children indented `margin: 4px 0 0 24px; gap 4`: "Searched" + mono "modelEvidence" + "in" + mono "packages/app/src" + right "6 results" (12px); "Read" + mono file name, with the file glyph `<path d="M13.5 3.5H7.5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V8.5z"/><path d="M13.5 3.5v5h5"/>` (viewBox 0 0 24 24, 16 px).
- Failed tool call: padding `4px 8px 4px 12px`, a 2x(row height - 12) rail `position:absolute; left:0; top:6; bottom:6; width:2; radius 1; background T:failed`; glyph 16 px T:failed (viewBox 0 0 16 16, stroke 1.4): `<circle cx="8" cy="8" r="6"/><path d="M3.76 12.24 12.24 3.76"/>`; verb "Read" weight 500 T:text; object (T:text2) "File not found: packages/app/src/vectorscope/findings.ts"; chevron T:text3. Open: error block (6.4).
- "Shell": glyph terminal (16 px, viewBox 0 0 20 20 stroke 1.5, `M6.5 8L8.64 10L6.5 12M10.93 12H13.5M2 18H18V2H2V18Z`), verb "Shell", mono command, result "passed · 41s"; open shows the output block (6.4). While waiting for approval: glyph is the 12 px needs diamond in T:needs, result "Waiting for you". While running: 12 px orbit in T:running and the result is the elapsed time.

### 6.4 Code and output block (`.vxs-cb`)

`position:relative; margin: 4px 0 4px 24px; padding: 8px 40px 8px 12px; border-radius:8; border:1px solid T:hairline; background:T:code; mono 12px/18px; color T:text2; white-space:pre-wrap`. A command line inside is T:text and starts with "$ ". Copy button (`.vxs-cbx`, hidden until hover or focus): `position:absolute; top:4; right:4; 24x24; r6; T:icon`, aria-label "Copy error" or "Copy output", title "Copy".

### 6.5 Edited-files card

`<section aria-label="Edited 2 files" style="border-radius:10; border:1px solid T:hairline; overflow:hidden">`. Header row `height:36; display:flex; align-items:center; gap:8; padding: 0 6px 0 12px`: "Edited 2 files" 12/16 weight 500 T:text2; counts `inline-flex; gap:4; 11/14 tabular` ("+125" T:diffAdd, "−18" T:diffDel); spacer; "Rewind" ghost (`.vx-h .vxs-gh; height:24; inline-flex; gap:5; padding: 0 8px; r6; 12/16 weight 500 T:text2`, title "Rewind these edits", icon 12 stroke 2 `M4.5 9.5h9a5 5 0 0 1 0 10H9` `M8 6L4.5 9.5 8 13`); "Review" tint button (`.vxs-tint; height:24; padding: 0 10px; r6; border:1px solid T:activeBorder; bg T:activeFill; 12/16 weight 500; T:accentText; hover bg rgba(182,159,247,0.16)`; title "Open these files in Changes"). File rows `height:32; display:flex; align-items:center; gap:10; padding: 0 6px 0 12px; box-shadow: inset 0 1px 0 T:hairline`: file glyph 14 T:text3; path mono 12/16 (directory T:text3, file name T:text2; `flex:1; min-width:0; ellipsis`); counts 12/16 tabular; "Open diff ›" ghost (`height:24; padding: 0 8px; r6; 12/16; T:text3`, aria-label "Open diff for {file}"), which opens Changes expanded on that file.

### 6.6 Vectorscope review (in transcript)

- Summary row (button): `display:flex; align-items:center; gap:10; width:100%; height:36; padding: 0 12px; border-radius:10; border:1px solid T:hairline; transparent`; ready glyph (3.8, T:ready, 16 slot), "Vectorscope review" 13/18 T:text, "1 finding" 12/16 T:text3, spacer, chevron-right 12 T:text3; title "Vectorscope review · Ready to review · 1 finding".
- Finding card (`<article aria-label="Vectorscope finding, Concern">`): `padding: 12px 14px; border-radius:10; border:1px solid T:hairlineStrong`. Head `height:20; gap:6`: lens icon 14 T:text2, "Vectorscope" 12/16 weight 600 T:text2, "·", 8 px dot T:needs, "Concern" 12/16 T:text, spacer, "correctness" 11/14 T:text3, pill "Double-checked" (`height:18; inline-flex; gap:4; padding: 0 7px 0 6px; radius 9; border:1px solid T:hairline; 11/14 T:text2`, check 10 px stroke T:ready 2.5, title "A second reviewer confirmed this finding"). Title `margin-top:8; 13/18 weight 500 T:text`. Location button (`.vxs-loc`, mono 12/16 T:text2, hover underline, title "Open Changes at this line") + "outside the changed lines" 11/14 T:text3. Body `margin: 6px 0 0; 13/20 T:text2`. Suggested-change box: `margin-top:10; padding-bottom:4; r8; border:1px solid T:hairline; bg T:code; overflow hidden`; caption row `height:24; padding: 0 10px; 11/14 T:text3` "Suggested change"; deleted line `padding: 0 10px; bg T:delBg; color T:delText; mono 12/18; white-space:pre`; added line T:addBg and T:addText. Actions `margin-top:12; display:flex; flex-wrap:wrap; align-items:center; gap:8`: primary "Apply fix" (`.vxs-pri; height:28; gap:6; padding: 0 12px; r7; bg T:text; color T:main; 12/16 weight 600; hover bg #FFFFFF`; wand icon 14 `M4.5 19.5l10-10M13 5v2.5M11.75 6.25h2.5M18.5 9v2M17.5 10h2M17 3.5v1.5M16.25 4.25h1.5`; title "Replaces the reviewed lines in your checkout with the suggested change. Nothing is committed."); after applying a status pill "Fix applied" (`height:28; padding: 0 12px 0 10px; r7; border:1px solid T:hairlineStrong; 12/16 weight 500 T:text`; check 14 T:ready stroke 2); secondary "Ask the agent" (`.vxs-sec; height:28; gap:6; padding: 0 10px; r7; border:1px solid T:hairlineStrong; 12/16 weight 500 T:text`; chat icon `M5 5.5h14a1.5 1.5 0 0 1 1.5 1.5v8a1.5 1.5 0 0 1-1.5 1.5H10l-4 3.5V16.5H5A1.5 1.5 0 0 1 3.5 15V7A1.5 1.5 0 0 1 5 5.5Z`; title "Sends this finding to the agent in the task you have open, to check it and fix it in your checkout."); "Fix in a new workspace" (same style, plus icon; title "Opens an isolated agent workspace with this finding as its task. You start it."); spacer; "Dismiss" ghost (`height:28; padding: 0 10px; r7; 12/16 weight 500 T:text2`; open bg T:rowPressed) opening the menu (`aria-label="Dismiss finding"; bottom: calc(100% + 6px); right:0; width:240; z-index:30`): note "Dismiss with a reason." (11/14 T:text3, padding 6 10 4), reason rows, separator, row "Don't flag this again" with sub-line "Saves a repository rule in .vector/RULES.md that every review reads" (13/18 + 11/14 T:text2; document glyph `M6 4.5h9l3 3v12H6z` `M9 11.5h6M9 15h4`).
- Dismissed state: card with `border:1px dashed T:hairlineStrong`, dot at opacity 0.5, title line-through T:text3, footer `Dismissed · {reason}` 12/16 T:text3 + "Undo" ghost (24 tall).
- Re-check note after fixing: a rule row ("note" below).

### 6.7 Notes, thinking, snapshot, failed and queued cards

- Divider note (`role="note"`): `display:flex; align-items:center; gap:12; padding: 4px 0; 12/16 T:text3`, two `flex:1; height:1; background T:hairline` rules around the text. Copy used: "Vectorscope re-checked · no open findings", "You denied the command · Vector stopped this turn", "You stopped this turn", brief "started by" text.
- Thinking row: activity row with orbit 12 px T:running, verb "Thinking", topic text.
- Background-task snapshot card (button): `display:block; width:100%; padding: 10px 12px; r10; border:1px solid T:hairline; text-align:left`; row 1 `height:20; gap:8`: 12 px glyph (orbit running, or filled stop square `<rect x="2.5" y="2.5" width="7" height="7" rx="1.5" fill="currentColor"/>` when stopped), "Vectorscope review" 13/18 weight 500 T:text, "41s" 11/14 tabular T:text3, chevron 12; row 2 `margin-top:2; 12/16 T:text2` meta; step dots `margin-top:8; gap:3` of 8 px circles (one in T:running or T:ready, one `rgba(236,235,239,0.30)`); title "Show this task in Tasks".
- Checks-failed card (`<article aria-label="Checks failed">`): `display:flex; align-items:center; gap:12; padding: 12px 14px; r10; border:1px solid T:hairlineStrong`; glyph 16 failed (viewBox 0 0 12 12, `<circle cx="6" cy="6" r="5.5" fill="currentColor" fill-opacity="0.18"/>` `<path d="M3.9 3.9l4.2 4.2M8.1 3.9L3.9 8.1" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round"/>`, T:failed); title "Checks failed · 3" 13/18 weight 500 T:text; line "The packaging dry-run hit the size limit on the Windows runner." 12/16 T:text2; button "Ask the agent" (`.vxs-sec`, height 28, padding 0 10, r7, border T:hairlineStrong, 12/16 weight 500).
- Queued card (`aria-label="Queued"`): same shell with `border:1px solid T:hairline`; glyph 16 dashed ring `<circle cx="6" cy="6" r="4.4" fill="none" stroke="currentColor" stroke-width="1" stroke-dasharray="1.6 1.6"/>` T:text3; "Queued in the Morning queue" 13/18 weight 500 T:text; "Starts at 6:00 on Cloud computer." 12/16 T:text2.
- Permission and needs-you transcripts end in the Permission dock (7.1), not in the transcript.



---

## 7. Composer dock: docks above the box, the box, its buttons

### 7.0 Dock region (Chat 868-1090)

`<div style="position:relative; z-index:5; flex:none; padding: 0 32px {16 on a session route | 0 on New session}">` holds one inner column `position:relative; max-width:720; margin: 0 auto`. The composer width on the board is `min(720, chatColumnWidth - 64)`. Children, top to bottom: the "/" and "@" popover (absolute, 9), the work line, the permission dock, the follow-up queue, the composer box, the chips row (8) with its menus. Every dock has `margin-bottom: 8`. Only these three docks are drawn on Chat; the others in BLEND 4.6 are listed in 7.1.4. On a session route the dock region sits under the transcript scroller (`flex:1`), so the page bottom padding below the chips row is 16 px; on New session it is 0 and the recent-projects block follows (11).

### 7.1 Docks (Chat 900-940)

**7.1.1 Working line** (`role="status"`; Chat condition: `view=running` or `view=permission` on the Warn session, or a fresh session that is running; Sim: while the agent works). `display:flex; align-items:center; gap:6; margin-bottom:8; padding: 0 4px 2px; 12/16; tabular-nums; color T:text3`. Leading 10 px orbit in T:running (`<svg 10x10 viewBox 0 0 12 12>` circle r 4.25 stroke 1.5 opacity 0.3 plus the orbiting dot, `vx-orbit 1.6s linear infinite`, 3.2). Text `min-width:0; nowrap; ellipsis`. Copy on the board: with the snapshot task running "1m 12s · Codium · 1 running task · Double-checking 1 finding"; otherwise "3s · Codium · Thinking". Sim: "{8s | 24s | 1m 10s} · Codium · Using the iOS Simulator". Never tokens or price.

**7.1.2 Permission dock** (`<section aria-label="Permission required">`; shown while a session needs you). `margin-bottom:8; padding: 12px 14px; border-radius:12; border:1px solid T:hairlineStrong; background:T:raised (#27262C); box-shadow: inset 0 1px 0 rgba(255,255,255,0.045)` (Sim adds `transition: border-color 160ms` and flashes the border to `rgba(182,159,247,0.60)` when the Live strip Review button is pressed).
- Header row `display:flex; align-items:center; gap:8`: warning glyph 16 in T:needs (`<svg 16x16 viewBox 0 0 16 16 fill none stroke currentColor stroke-width 1.4 round>` path `M8 2.5 14.2 13.5H1.8Z M8 6.6v3.1 M8 11.7v.01`); title "Permission required" 13/18 weight 500 T:text.
- Hint `margin-top:4; 12/16 T:text2`: "Vector wants to run a command in " + project name in T:text + ".". Board values: project "vector" (Warn session) or "vector-codium" (Fix Codium P8 CI).
- Command block `margin-top:8; padding: 8px 10px; border-radius:8; border:1px solid T:hairline; background:T:code (#121117); mono 12/18; color T:text; white-space:pre-wrap`. Board values: `pnpm --filter @vector/core test model-evidence` (Warn session), `pnpm install --frozen-lockfile` (P8).
- Buttons `margin-top:12; display:flex; flex-wrap:wrap; justify-content:flex-end; gap:8`: Deny (ghost: `.vx-h .vxs-gh; height:28; padding: 0 10px; border:0; radius 7; transparent; 12/16 weight 500 T:text2`), Allow always (secondary: `.vxs-sec; height:28; padding: 0 10px; box-sizing:border-box; radius 7; border:1px solid T:hairlineStrong; transparent; 12/16 weight 500 T:text; transition: background-color 120ms`; title on the board `Always allow {first two words of the command} in this project`, which gives the unfinished text "Always allow pnpm --filter in this project": build the title from the real rule that will be saved; Sim's title is "Don’t ask again in this project"), Allow once (primary: `.vxs-pri; height:28; padding: 0 12px; border:0; radius 7; background:T:text; 12/16 weight 600; color T:main; transition: background-color 120ms`; hover `#FFFFFF`). Deny on the board ends the turn ("You denied the command · Vector stopped this turn" note in the transcript, 6.7); Allow once and Allow always both resume the run.
- Sim's variant (tool permission, not a command): below the header `margin-top:6; 13/18 T:text` "Use the " + `<strong weight 600>iOS Simulator</strong>`, then `margin-top:4; 12/16 T:text2` "Vector can install and open apps in the simulator, tap, type and take screenshots there. It can’t reach anything outside the simulator."; same buttons.
- States: buttons use hover/pressed/focus from 1.4. No disabled state is drawn. Focus returns to the dock's first button when it appears (not drawn; build for keyboard users).

**7.1.3 Follow-up queue** (`<section aria-label="Follow-up queue">`; shown when messages were sent while the agent works). `margin-bottom:8; border-radius:12; border:1px solid T:hairlineStrong; overflow:hidden`. Row `height:36; display:flex; align-items:center; gap:10; padding: 0 6px 0 12px; box-shadow: none (first row) | inset 0 1px 0 T:hairline`. Parts: queue glyph 14 (T:text3, viewBox 0 0 24 24, stroke 1.75, `M4.5 7h11M4.5 12h11M4.5 17h7M17.5 14.5v5M15 17h5`); text `flex:1; min-width:0; nowrap; ellipsis; 13/18 T:text`; Steer ghost (`.vx-h .vxs-gh; flex:none; height:24; inline-flex; gap:5; padding: 0 8px; radius 6; 12/16 weight 500 T:text2`; title "Send now and steer the current turn"; icon 12, stroke 2, `M19 5.5v6a3 3 0 0 1-3 3H6.5M10 10.5l-4 4 4 4`; label "Steer"); remove button 24x24 radius 6 `.vx-h` T:icon, aria-label and title "Remove from queue", icon 14 trash `M5 7h14M10 4.5h4M7 7l.8 11.2a1.5 1.5 0 0 0 1.5 1.3h5.4a1.5 1.5 0 0 0 1.5-1.3L17 7`. Paused footer (after Stop with items queued): `height:32; gap:8; padding: 0 6px 0 12px; box-shadow: inset 0 1px 0 T:hairline; 12/16 T:text3`: "Queue paused" (flex 1) and Resume ghost 24 (`padding: 0 8px; 12/16 weight 500 T:text2`). Steer removes the item and sends it as a user message; Resume sends the first item.

**7.1.4 Docks BLEND 4.6 lists but Chat does not draw** (build from the spec, same recipes; order top to bottom after the work line: question dock, permission, todo, revert, interrupted, queue, delegation suggestion, model recommendation, Codium cloud-computer bar, then the box or the child notice):
- Todo dock: card radius 12, 1 px T:hairlineStrong, transparent; header 32 tall, padding 0 6 0 12: "2 of 5 todos completed" 12/16 T:text2 (tabular digits), 8 gap, current todo 12/16 T:text3 ellipsis, 24 chevron button (180deg when open); list max-height 168, padding 0 12 8, rows 24 tall, 12 px glyph (done: check ring T:ready; running: orbit; pending: 10 px ring 1.25 stroke T:text3), text 13/18 (done: T:text3 line-through).
- Revert dock and interrupted dock: card radius 12, padding 10 14, 13/18 text + one secondary button.
- Delegation suggestion: pill 28 tall, radius 14, 1 px T:hairlineStrong, padding 0 4 0 12, gap 8: "⑂" T:accentText, 12/16 T:text2 "Looks like 3 independent tasks — delegate to parallel agents?", "Delegate" accent pill (20 tall, radius 10, padding 0 10, 11/14 weight 600, T:accentStrong fill, white), "Dismiss" ghost 20 (11/14 T:text3).
- Model recommendation: same pill with "✦"; text "Suggested for this {category}: {model} · {effort} effort — {evidence}"; "Use" accent pill, "Dismiss". The "· n/N priced" fragment is hidden on Codium.
- Codium cloud-computer bar: card radius 12, 1 px `rgba(146,116,236,0.50)` (dashed while you have control; `rgba(226,171,87,0.55)` when Vector needs you), fill `rgba(146,116,236,0.07)`, padding 8 12; title 13/18 weight 500 "Vector is using its cloud computer" or "You have control of the cloud computer"; buttons 24 tall (Watch ghost, Take over primary, Open control ghost, Give back primary, Files ghost, Stop ghost then "Stop now" danger).
- Child session (subagent) notice instead of the box: card radius 12, 13/18 "This is a subagent of {parent}", "Talk to this subagent" and "Back to parent" ghosts. Chat itself draws the normal composer on a child session (section 14, item 18); build the notice.
- First-run model card (no model connected): card radius 12 above the box, 16 px icon, "Connect a model to start" 13/18 weight 500, subline 12/16 T:text2, primary pill "Connect".

### 7.2 Composer box: three layouts (Chat 942, script 1994 and 2074-2078)

Frame element `<div class="vx-composer">`: `position:relative; display:flex; flex-wrap:wrap; align-items:{align}; column-gap:2; row-gap:{rowGap}; min-height:{minH}; box-sizing:border-box; padding:{pad}; border-radius:{radius}; background:T:raised (#27262C); border:1px solid T:raisedBorder (rgba(255,255,255,0.08)); box-shadow: inset 0 1px 0 rgba(255,255,255,0.045), 0 8px 24px rgba(0,0,0,0.22); transition: border-color 120ms`. Focus-within: `border-color: rgba(182,159,247,0.45)` (light `rgba(106,79,214,0.45)`), no glow. Layout is chosen by `stack = (route is New) OR (pickers = inside)`:

| Value | Inline (session, pickers below; the default) | Stacked, New session | Stacked, session with pickers inside |
|---|---|---|---|
| padding | `10px` | `0 10px 10px` | `0 8px 8px` |
| align-items | `flex-end` | `center` | `center` |
| row-gap | 0 | 6 | 0 |
| min-height | 48 | 112 | 84 |
| radius | 14 | 16 | 14 |
| textarea flex | `1 1 0px` | `0 0 calc(100% + 20px)` | `0 0 calc(100% + 16px)` |
| textarea margin | 0 | `0 -10px` | `0 -8px` |
| textarea padding | `3px 4px` | `16px 16px 8px` | `12px 14px 4px` |
| textarea min-height | 28 | 66 | 46 |
| textarea font size | 14 | 15 | 14 |
| `rows` attribute | `max(1, lines)` capped 10 | `max(2, lines)` capped 10 | `max(1, lines)` capped 10 |
| attachment row padding (`topPad`) | `0 0 8px` | `14px 6px 0` | `12px 6px 0` |
| research row padding (`resPad`) | `8px 0 0 4px` | `0 6px 2px` | `0 6px 6px` |
| `order` of: attach / textarea / research row / right-hand buttons | 1 / 2 / 4 / 3 | 3 / 1 / 2 / 6 | 3 / 1 / 2 / 6 |

Why the negative margins: in a stacked box the textarea spans the full box width (`calc(100% + 2 x padding)` with `margin: 0 -padding`) so its own padding supplies the text inset; the bottom bar (attach, chips, mic, send) sits below it inside the box padding. In the inline layout everything is one wrapped row: attach, textarea (flex 1), mic, send.

Textarea (`<textarea id="vx-prompt">` plus a visually hidden `<label for="vx-prompt">Message Vector</label>`): `min-width:0; max-height:280; box-sizing:border-box; border:0; outline:none; resize:none; background:transparent; align-self:stretch; font-family: inherit (mono stack in terminal mode); font-size 14 (13 in terminal mode; 15 on New); line-height 22; color T:text; field-sizing: content` (it grows with its content up to 280, then scrolls). Placeholder colour `#95929C`. Placeholder copy: "Ask anything, / for commands, @ for context..." (three ASCII dots, as the board writes it); in Deep research "What should Vector research?". The textarea carries `aria-autocomplete="list" aria-controls="vx-pop" aria-expanded` for the popover (9).

Keys (script `onKey`, 2314-2336): ArrowDown / ArrowUp move the popover selection (wrapping) while it is open with rows; Enter or Tab inserts the selected row; Escape: closes the popover first, otherwise closes an open menu, otherwise leaves terminal mode (drops the leading "!"), otherwise stops the turn when the agent works; Enter without Shift (and not composing) sends; Shift+Enter inserts a newline.

### 7.3 Box contents, left to right (and which slot each lives in)

All icon buttons below are `.vx-h`, 28x28, `display:grid; place-items:center; padding:0; border:0; border-radius:7; background:transparent; color:T:icon; flex:none`, icon 14.

1. Attached-image row (`order:0; flex: 0 0 100%`, padding `topPad`, `display:flex; gap:8`), only with an attachment. Tile `.vxs-thumb`: `position:relative; 48x48; box-sizing:border-box; border-radius:8; border:1px solid T:hairline; flex:none; transition: border-color 120ms` (hover border `rgba(255,255,255,0.12)`); inner `role="img" aria-label="screenshot.png"` `position:absolute; inset:0; radius 7; overflow hidden; background: linear-gradient(160deg,#2E2B38 0%,#1B1A20 100%)` with four placeholder bars (board art only; the app shows the real thumbnail); filename strip `position:absolute; left:0; right:0; bottom:0; padding: 1px 3px; background: rgba(0,0,0,0.5); color:#FFFFFF; 10/12; nowrap; ellipsis`; title "screenshot.png · 1.2 MB". Remove button `.vxs-thx`: `position:absolute; top:-6; right:-6; 18x18; radius 50%; border:1px solid T:raisedBorder; background:T:menu; color:T:text`, glyph 10 px `M6.5 6.5l11 11M17.5 6.5l-11 11` stroke 2.5; hidden until hover or focus-within; aria-label "Remove screenshot.png", title "Remove". Sim's variant: title "iPhone 17 Pro · 402 × 874", caption beside it 11/14 tabular T:text2, and a log chip (`height:22; gap:5; padding: 0 3px 0 6px; radius 6; background:T:rowSel`, 12 px failed glyph, mono 11/14 label, 16 px close). BLEND 4.3 adds context chips (file comments), remember chips and the drag-over state; not drawn on Chat, values in BLEND 4.3.
2. Attach (`aria-label "Add files"`, title "Add files  ⌘U"): paperclip, viewBox 0 0 16 16, stroke 1.4: `M12.8 7.2 8.3 11.7a2.6 2.6 0 0 1-3.68-3.68l4.6-4.6a1.75 1.75 0 0 1 2.47 2.47l-4.6 4.6a.9.9 0 0 1-1.27-1.27l4.24-4.25`. Slot: tweak `attach=left` (default) puts it first (inline: order 1; stacked: order 3, so bottom-left of the bar); `attach=right` puts it with the right-hand buttons (order of the right-hand group), after mic and before the stop menu and Send.
3. Textarea (7.2).
4. Research row (only in Deep research, `research = speed is Deep research and not terminal mode`; order per 7.2): `flex: 0 0 100%; display:flex; flex-wrap:wrap; gap:6; padding: resPad`. Chips 22 tall, radius 11, `border:1px solid T:hairline; background: rgba(255,255,255,0.03); 11/14 T:text; padding: 0 6px 0 8px; gap:4`: "Depth" (T:text3) + "Auto" + 12 px chevron (title "Research depth"); "Sources" (T:text3) + "Web and brain" + chevron (title "Where Vector looks"); static chip "Up to 40 sources" (padding 0 8, T:text3, title "Deep research reads at most 40 sources for one report").
5. "Pickers inside" group (tweak `pickers=inside`, order 4): the model, mode, effort, speed chips and the Codium ring in the bottom bar (chip recipes in 8.3), `flex: 0 1 auto; min-width:0; display:flex; nowrap; gap:2`; followed by a spacer `order:5; flex:1; min-width:8`.
6. Terminal-mode hint: `order:cl; flex:none; align-self:center; padding: 0 6px; 11/14 T:text3` "esc to exit", shown left of the mic while the draft starts with "!".
7. Mic (`aria-label "Dictate prompt"`, title the same; hidden while dictating): viewBox 0 0 16 16, stroke 1.4: `M8 9.6a2.1 2.1 0 0 0 2.1-2.1V4.1a2.1 2.1 0 1 0-4.2 0v3.4A2.1 2.1 0 0 0 8 9.6Zm4-2.1a4 4 0 0 1-8 0M8 11.5v2M6 13.5h4`.
8. Dictation pill (replaces the mic): `role="group" aria-label="Dictating, {m:ss}"; flex: 1 1 240px; min-width:160; height:28; display:flex; align-items:center; gap:8; padding: 0 2px 0 8px; box-sizing:border-box; radius 14; border:1px solid T:hairline; background: rgba(255,255,255,0.045)`. Record mark `18x18; radius 50%; color T:failed; box-shadow: 0 0 0 4px rgba(232,119,125,0.18)` holding a 12 px mic (stroke 1.6). Wave `flex:1; min-width:0; height:14; gap:2; overflow:hidden` of 18 bars (`2px wide; radius 1; background T:text2; flex:none; animation vxs-wave 900ms ease-in-out infinite; animation-delay -((i*137)%900)ms`) with heights in px: 6, 10, 14, 8, 12, 5, 9, 14, 7, 11, 4, 13, 8, 10, 6, 12, 9, 5. Timer `11/14 weight 600 tabular; color rgba(255,255,255,0.58)` "0:07". Stop: 24x24 round, `background: rgba(255,255,255,0.09)`, an 8 px radius-2 square T:text inside, aria-label and title "Stop dictation". The board counts 1 s per tick and stops at 120 s. Reduced motion: bars static.
9. Stop-menu button (only while a turn runs with helper agents live; Chat: `view=running` or `permission`): 28x28, radius 7, background T:rowPressed while open, icon 12 chevron-down (`M6.67 8.33L10 11.67L13.33 8.33`, stroke 1.75), aria-label and title "Choose what to stop", `aria-haspopup="menu"`. Menu `role="menu" aria-label="Choose what to stop"`: `position:absolute; z-index:60; bottom:(24 + 8 + padB + 34)px; right:(padSide + 30)px; width:232; padding:4; radius 10`, menu recipe; rows 28 tall, `padding: 0 10px`, 13/18: "Stop the main turn"; "Stop including helpers" with a right-aligned count "2" (12/16 tabular T:text2). With pickers below: padB = 10 (inline), so bottom = 76; with 8 (stacked in session) 74; New session 76.
10. Send, Queue, Stop: 7.4.

### 7.4 Send, Queue, Stop

All three: `order:cl; width:28; height:28; margin-left:2; display:grid; place-items:center; padding:0; box-sizing:border-box; border-radius:8; border:1px solid T:hairlineStrong; flex:none`, class `.vxs-send` (hover `filter: brightness(1.1)` and active `transform: translateY(0.5px) scale(0.98)` only when not disabled).
- Send, idle and empty (no text, no attachment): `disabled`; background T:rowPressed (`rgba(255,255,255,0.11)`); glyph colour T:textDisabled (`#5D5B63`); aria-label "Send"; title "Send  ↵".
- Send with text or an attachment: background T:accentStrong (`#7C5CE6`), glyph `#FFFFFF`; `transition: background-color 120ms`. Glyph: arrow-up, viewBox 0 0 24 24, 14 px, stroke 2: `M12 19V5.5M6.5 11L12 5.5l5.5 5.5`.
- Terminal mode (draft starts with "!"): same fills; glyph `M18.5 5v7a3 3 0 0 1-3 3H6M10 11l-4 4 4 4`; aria-label "Run command"; title "Run  ↵". The Speed chip is removed and the other three chips fade (8.3).
- Agent working and the draft is empty: Stop: background T:text (`#ECEBEF`), a 10x10 radius-2 square in T:main; aria-label "Stop"; title "Stop  esc".
- Agent working and the draft has text or an attachment: Queue: background T:accentStrong, glyph `#FFFFFF` arrow-up; aria-label "Queue"; title "Queue  ↵".
- Submitting: text trimmed; empty with no attachment does nothing; the message is added to the transcript (user message, 6.1) with the time (board "11:58"); on New session it starts a session (11); while the agent works it goes to the follow-up queue (7.1.3).

---

## 8. Chips row under the box (Chat 1043-1090 and script 2082-2200)

One row, always (owner, 2026-11-11), at every width, in every tweak state. Container: `position:relative; margin-top:8; height:24; display:flex; flex-wrap:nowrap; align-items:center; justify-content:space-between; gap:12`. Left group "where": `flex:none; display:flex; nowrap; align-items:center; gap:2`. Right group "how" (pickers below): `flex: 0 1 auto; min-width:0; display:flex; nowrap; align-items:center; gap:2`, holding an inner group (`flex: 0 1 auto; min-width:0; display:flex; nowrap; gap:2; opacity: 1 (0.4 in terminal mode); pointer-events: auto (none in terminal mode); transition: opacity 120ms`) with the model, mode, effort and speed chips, then the Codium ring outside that inner group (so the ring stays at full strength in terminal mode). With `pickers=inside` the row holds only the where group and the how group lives in the box bar (7.3 item 5).

All chips: `height:24; flex:none (speed: 0 1 auto); display:inline-flex; align-items:center; gap:5; padding: 0 6px; box-sizing:border-box; border:0; border-radius:6; background:transparent; white-space:nowrap; 12/16`, class `.vx-h`; open background T:rowPressed and text T:text; trailing chevron `span.vxs-cv` (12 px chevron-down, `margin-left:-1; color T:text3; display:grid`). Menus open upward with a 6 px gutter: `bottom: 30px` (row 24 + 6) from the row container.

### 8.1 Where group

1. Host button: 24x24, radius 6, T:icon; open: T:rowPressed and T:text; `aria-haspopup="menu" aria-expanded`; aria-label and title "This Mac" or "Cloud computer"; icon 14 (viewBox 0 0 24 24, stroke 1.75): This Mac `<rect x="5" y="5" width="14" height="10" rx="2"/><path d="M3 19h18"/>`; Cloud computer `<path d="M7 18.5a4.5 4.5 0 0 1-.4-8.98 5.5 5.5 0 0 1 10.6 1.1A3.9 3.9 0 0 1 17 18.5z"/><rect x="9.25" y="12" width="5.5" height="3.5" rx="0.8"/>`. Menu `role="menu" aria-label="Host"`: `position:absolute; z-index:60; left:0; bottom:30; width:240; padding:4; radius 10`, menu recipe; heading "Run on" (`padding: 6px 10px 4px; 11/14 weight 500 T:text3`); two `menuitemradio` rows (28 tall, `padding: 0 10px; gap 8`, 13/18, class `.vx-h .vxs-mi`): glyph 14 T:icon, label (flex 1) "This Mac" / "Cloud computer", right "Ready" 12/16 T:text2; `aria-checked` on the current host; on a session route also a separator and a `menuitem` "Move to Cloud computer…".
2. Project chip: label = project name in T:text, trailing chevron; no tile. New session: title "Choose a project", `aria-haspopup="dialog"`, opens the project picker (below). Session: title "Project · {path}" (for example "Project · ~/vector"), `aria-haspopup="menu"`, opens the Project menu: `role="menu" aria-label="Project"; position:absolute; z-index:60; left:26; bottom:30; width:240; padding:4`; header block `padding: 6px 10px 6px; flex column`: name 13/18 weight 500 T:text and path mono 12/16 T:text3; separator; rows "Reveal in Finder" and "Copy path" (28 tall, `padding 0 10px`, 13/18). Sim's chip: aria-label "Project: vector", title "Project · ~/vector".
3. Branch chip (New session only, and only while the row still fits with it, `brFits`, 8.4): `title="Branch · local checkout or new worktree"`, `aria-haspopup="menu"`; contents: 12 px branch glyph in T:icon (`<circle cx="7" cy="5.5" r="2"/><circle cx="7" cy="18.5" r="2"/><circle cx="17" cy="7.5" r="2"/><path d="M7 7.5v9M17 9.5c0 3.5-2.5 4.5-6 5L7 16"/>`, viewBox 0 0 24 24, stroke 1.75), the branch name in mono 12 (T:text2, T:text when open), chevron. Menu `role="menu" aria-label="Branch"; position:absolute; z-index:60; left: round(26 + projW + 2)px; bottom:30; width:240`: heading "Start from"; `menuitemradio` rows (28 tall, mono 12/16) main, scope-evidence, codium, hands with a 14 px check (`M5.5 12.5l4 4 9-9`, stroke 1.75, T:accentText, `visibility:hidden` when not current); separator; `menuitemradio` rows "Local checkout" and "New worktree…" (13/18, same check). Default selection: main and Local checkout.
4. Project picker (New session; `role="dialog" aria-label="Choose a project"`): `position:absolute; z-index:60; left:26; bottom:30; width:320; max-width: calc(100% - 26px); max-height:420; overflow-y:auto; padding:6; radius 10`, menu fill, border, shadow, `text-align:left`. Search `input type=search` (visually hidden label "Search projects", placeholder "Search projects"): `display:block; width:100%; height:28; padding: 0 10px; radius 7; border:1px solid T:hairline; background:T:rowHover; 13/18 T:text; outline:none`. Group headings `display:flex; align-items:center; gap:8; padding: 10px 10px 4px; 11/14 weight 500 T:text3` with a 14 px host glyph in T:icon: "This Mac" (4 rows: vector ~/vector, vector-codium ~/vector-codium, vector-hands ~/vector-hands, vectordev.ai ~/vectordev.ai) and "Cloud computer" (vector ~/vector). Row (`.vx-h .vx-row .vxs-mi`, `aria-pressed`): `width:100%; height:32; padding: 0 10px; gap:8; radius 6; text-align:left`; name 13/18 T:text; path `flex:1; min-width:0; nowrap; ellipsis; 12/16 T:text2`; selected row background T:rowHover plus a 14 px check in T:accentText at the end. When the branch chip does not fit, the picker also holds (after a `margin: 6px 4px` separator) a "Start from" heading (`padding: 4px 10px; 11/14 weight 500 T:text3`, branch glyph 14), the four branch rows (28 tall, mono 12/16 T:text, check), a separator, the two worktree rows (13/18 T:textRow, check). Finally a `margin: 6px 4px` separator and two rows (28 tall, 13/18 T:textRow, 14 px glyph T:icon): "Open a folder…" (`M3.5 7.5a2 2 0 0 1 2-2h3.6l2 2h7.4a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z`) and "Clone from GitHub…" (`M12 4v10M8 10.5l4 4 4-4M5 19.5h14`). Picking a project closes the picker and sets the project (and host) for the new session.

### 8.2 How group, chip by chip (resolved from `c` in script 2140-2262)

| Chip | Content, sizes | Colours and states | Title (tooltip) / aria |
|---|---|---|---|
| Model | glyph 14 (`.vxs-mg`, opacity .7, 1 on hover, 120 ms) + name "Codium Auto" in a span `max-width: 200px` (or the truncated width) + chevron. Glyph viewBox 0 0 24 24, stroke 1.75: `<rect x="4" y="4" width="16" height="7" rx="2"/><rect x="4" y="13" width="16" height="7" rx="2"/><path d="M8 7.5h.01M8 16.5h.01M12 7.5h4M12 16.5h4"/>` | text T:text2, glyph T:icon; weight 400 | title "Choose model  ⌘'" (at compaction step 5: "Codium Auto · Choose model  ⌘'"); aria-label "Model: Codium Auto". Opens the model picker (not drawn: BLEND 4.4 item 2 says menu 340 wide, max 420 tall, search on top, 28 px rows, section headings) |
| Mode | 6 px dot + label + chevron; weight 500 | dot: Manual `#8A8595`, Plan `#9B6CFF`, Full access `#E6A15C`; text T:text2, T:text when open; background T:rowPressed when open | aria-label "Mode: {label}"; no title; `aria-haspopup="menu"` |
| Effort (tweak `effort`, default on) | label + chevron; weight 400; `max-width:160` | colour T:text2 (T:text when open); Max: `#C9B2FF` with `text-shadow: 0 0 10px rgba(155,108,255,0.45)` | title "{label} · {description}  Cycle thinking effort ⇧⌘D"; aria-label "Effort: {label}"; `aria-haspopup="dialog"` |
| Speed (hidden in terminal mode) | 6 px dot + label + chevron (+ "Preview" pill on Deep research); weight 500; `flex:0 1 auto; min-width:0; max-width:116 (184 for Deep research)`; label span `min-width:0; overflow:hidden; text-overflow:ellipsis` | Normal: dot `#8A8595`, text T:text2 (T:text while its menu is open); Quick: dot `#70C7B1`, text `#9CE0CF`; Fast: dot `#9B6CFF`, text `#C9B2FF` + glow shadow; Deep research: dot `#6EA8FE`, text `#A9C8FF`. Preview pill: `flex:none; height:14; padding: 0 5px; radius 7; border:1px solid rgba(107,166,221,0.45); 10/14 weight 500; color #A9C8FF` | title "" (dot-only state: "Speed: Normal"); aria-label "Speed: {label}"; `aria-haspopup="menu"` |
| Codium ring | svg 14 viewBox 0 0 14 14: track `<circle cx="7" cy="7" r="5.5" fill="none" stroke="rgba(255,255,255,0.12)" stroke-width="2"/>`, arc `<circle cx="7" cy="7" r="5.5" fill="none" stroke="T:accent" stroke-width="2" stroke-dasharray="22.1 34.6" transform="rotate(-90 7 7)"/>` (dash = share x 34.6; 64% is 22.1) + "64%" 11/14 tabular T:text3 | transparent button, no menu on the board | title "Codium · 64% of this month left · renews Dec 1"; aria-label "Codium: 64% of this month left, renews December 1" |

Chevron visibility: Model and ring have no compaction chevron rule except at step 5 for the model (`.vxs-cc`). Mode, Effort and Speed get class `.vxs-cc` from step 3, which hides their chevron until `:hover`, `:focus-visible` or `[aria-expanded="true"]` (CSS in 1.4).

Mode menu (`role="menu" aria-label="Mode"`): `position:absolute; z-index:60; width:248; padding:4; radius 10`, menu recipe; heading "Mode" (`padding: 6px 8px 4px; 11/14 weight 500 T:text3`); rows `menuitemradio`, `display:flex; align-items:flex-start; gap:8; width:100%; padding: 6px 8px; radius 6; transparent; text-align:left`: 8 px dot (`margin-top:5`), body (flex 1, column: label 13/18 weight 500 T:text; description 11/14 T:text2), 14x18 check slot (`T:accentText`, `visibility:hidden` unless current). Rows: Manual "Ask before editing files or running commands"; Plan "Plan and explain only — no file changes"; Full access "Edit files, run commands, and use the browser without asking". Default Manual.

Effort popover (`role="dialog" aria-label="Effort"`): `width:248; padding: 10px 12px 12px; radius 10`, menu fill/border/shadow. Title line `display:flex; justify-content:space-between; 12/16`: "Effort" weight 500 T:text, value (T:text2, Max in `#C9B2FF` + glow). Track `role="radiogroup" aria-label="Effort level"; margin-top:10; display:flex; gap:4; height:24` of five `role="radio"` segments in the order Light, Default, Balanced, Extra, Max (`flex:1; height:24; padding:0; border:0; transition: background-color 120ms, box-shadow 120ms`; aria-label and title = the word): segments up to and including the current one are lit with `background:T:accent`; the rest `rgba(255,255,255,0.06)` with `box-shadow: inset 0 0 0 1px rgba(255,255,255,0.045)`; at Max every segment is lit and has `box-shadow: 0 0 10px rgba(146,116,236,0.45)`; radii: first `7px 3px 3px 7px`, last `3px 7px 7px 3px`, others 3. Under the track `margin-top:4; display:flex; justify-content:space-between; 10/12 T:text3`: "Light" and "Max". Description card `margin-top:10; padding: 8px 10px; radius 8; border:1px solid T:hairline; background: rgba(0,0,0,0.25); 11/16 T:text2` with: Default "Uses the model provider's recommended effort level."; Light "Prioritizes speed and lower cost for small, well-scoped tasks."; Balanced "Balances response speed with careful reasoning for everyday engineering work."; Extra "Spends more effort on multi-file changes, debugging, and complex decisions."; Max "Uses maximum effort for difficult, high-impact engineering tasks." Default value Balanced. Note: the lit count for "Default" is 2 (it is the second segment).

Speed menu (`role="menu"`, aria-label on the board "Mode", the same word as the Mode menu: BLEND uses today's string; app map section 6 decision list item 3 is open): `width:268`; heading "Mode"; four rows built like the Mode rows, the label line `display:flex; align-items:center; gap:6; 13/18 weight 500 T:text` and the Preview pill after "Deep research". Rows: Normal "Standard execution speed and token use."; Quick "Answers simple questions quickly with minimal context and fewer tokens."; Fast "Targets 1.5x speed with priority capacity and wider parallel execution. Uses more tokens."; Deep research "Researches a question across the web and this repository's brain, then writes a report with each claim cited. Makes no code changes." Picking Deep research turns on the research row (7.3 item 4) and the placeholder "What should Vector research?".

Menu placement (script 2152-2181): each menu is anchored to its chip, opens upward, and clamps inside the composer box. With pickers below: the menu's right edge lines up with the chip's right edge (right offset from the row's right edge: speed = ring width + 2; effort = that + speed width + 2; mode = that + effort width + 2; ring width = 55.5 or 26); if the menu would pass the box's left edge (offset + menu width greater than the composer width) it takes `left:0` instead. With pickers inside: left edge of the menu lines up with the chip's left edge (mode x = 1 + padSide + (attach right ? 0 : 30) + model width + 2; effort x = mode x + mode width + 2; speed x = effort x + effort width + 2), `bottom: 24 + 8 + padB + 34` (74 or 76 px), clamped to `right:0` when it would pass the right edge. Stop menu: 7.3 item 9.

### 8.3 Pickers inside (tweak)

The bottom bar holds, in order: attach (28), the how group (model, mode, effort, speed, ring, 2 px gaps), a flexible spacer (`order:5; flex:1; min-width:8`), terminal hint, mic or dictation pill, attach-right, stop menu, send. The row under the box then shows only the where group. The box becomes the stacked-session layout (7.2, min-height 84).

### 8.4 Compaction (script 2092-2133; BLEND 4.4)

Rule: the row never wraps and never scrolls; the board measures what each step saves and applies the fewest steps that fit. Steps, in order, each only if the previous ones did not make the row fit:
1. The Codium ring drops "64%" (ring only; button keeps its 24 px height; the tooltip keeps the percentage).
2. The model name truncates: name span `max-width = max(72, 73 - overflow)` px with `mask-image: linear-gradient(90deg, #000 calc(100% - 16px), transparent)`.
3. Mode, Effort and Speed chevrons wait for hover, focus or open (`.vxs-cc`); the row keeps 16 px free for them (the fit test adds 16 from this step).
4. Speed shows only its 6 px dot while Normal: chip 24 wide (`padding: 0 9px`), the label leaves the chip, the tooltip becomes "Speed: Normal"; aria-label stays "Speed: Normal". Quick, Fast and Deep research keep their labels.
5. (Only where steps 1-4 cannot fit; the owner has not approved it: BLEND open decision 11, and the same fallback is drawn on Chat only) the model shows its glyph only (26 px wide, `.vxs-cc` on the model chip) and the name moves into the title.

Measured widths the board uses for its 12 px chips (text only; the build should measure real DOM widths and keep the thresholds in the table): vector 35.9, vector-codium 82.7, vector-hands 75.5, vectordev.ai 68.6, "Codium Auto" 73, Manual 41.9, Plan 25, Full access 64.2, Normal 41.9, Quick 33.3, Fast 24.4, Deep research 84.2, Default 40.8, Light 28.6, Balanced 52.2, Extra 29, Max 23.4; branches (mono 12) main 29.7, scope-evidence 103.9, codium 44.6, hands 37.1. Chip widths: model `47 + nameWidth` (26 at step 5); mode `23 + text + 16` (16 only before step 3); effort `12 + text + 16`; speed `min(116 | 184, 23 + text + 16 (+56 for Deep research))` or 24 when dot-only; ring 55.5 (26 from step 1); gaps 2 between chips. "Where" width: `24 + 2 + (projectText + 28)` (+ `2 + (branchText + 45)` with the branch chip). Room: with pickers below `composerWidth - whereWidth - 12`; with pickers inside `composerWidth - 2 - 2 x padSide - (28 + 8 + terminalHint 67 + (dictation 160 | mic 28) + stopMenu 28 + 30) - 2 x (barN - 1)`, barN = 5 + (terminal hint ? 1 : 0) + (stop menu ? 1 : 0)`. The branch chip on New session shows only when where + 12 + full how-group width fits the composer width (pickers below) or where fits alone (inside).

Resulting breakpoints for the default content (project vector, Manual, Balanced, Normal), as the board computes them, by composer width in px: pickers below, session: step 0 down to 528, step 1 at 527, step 3 at 496, step 4 at 464, step 5 at 423. With vectordev.ai: step 1 at 560, step 3 at 529, step 4 at 497, step 5 at 456. New session (pickers below) shows the branch chip down to 604, then follows the session thresholds. Pickers inside: step 1 at 545, step 3 at 514, step 4 at 482, step 5 at 442 (with the branch chip on New: 549, 518, 486, 446). Full access shifts them up by about 22 (steps at 549, 519, 487, 446). Composer widths the board draws: 720 (no side panel), 705 (Tasks docked), 536 (Changes open), 465 (Tasks docked and Changes open), 363 (Tasks docked and expanded). So the default board at 536 shows no steps and the 465 and 363 cases show steps 3 to 4 and step 5.

---

## 9. "/" and "@" popover (Chat 870-898; script 2263-2308)

`<div id="vx-pop" role="listbox" aria-label="Commands | Agents and files" class="vx-pop vx-scroll">`: `position:absolute; z-index:70; left:0; right:0; bottom: calc(100% + 8px)` of the dock column (so it spans the composer width and sits 8 px above the top of the stack, above any docks); `max-height:320; overflow-y:auto; box-sizing:border-box; padding:4; border-radius:10; background:T:menu; border:1px solid T:raisedBorder; box-shadow:T:menuShadow; color:T:textRow`. Entry animation `vx-in 140ms`.

Triggers: "/" mode when the draft starts with "/" and has no whitespace (query = text after the slash, lower-cased); "@" mode when the draft ends with `(^|\s)@([^\s@]*)$` and "/" mode is not active. Filter: case-insensitive substring match on the trigger without its slash (commands) or the name (agents and files). A closed popover stays closed (Escape) until the draft changes. The selected row index resets to 0 after a pick.

Row (`role="option" aria-selected`): `display:flex; align-items:center; gap:8; width:100%; height:28; padding: 0 10px; border:0; border-radius:6; text-align:left`. Selected row: background T:rowSel, `box-shadow: T:rowSelShadow`, no hover class; other rows: class `.vx-h .vxs-mi` (hover background and text T:text), transparent.
- "/" row: trigger `flex:none; 13/18 T:text`; description `flex:1; min-width:0; nowrap; ellipsis; 12/16 T:text2`; optional badge (`flex:none; height:18; padding: 0 6px; radius 6; border:1px solid T:hairlineStrong; 11/14 T:text2`); optional key `11/14 tabular T:text2` (the board gives no row a key). Picking sets the draft to "/trigger " and keeps focus.
- "@" row: 14x14 glyph slot in T:icon: agent glyph (`<rect x="7" y="7" width="10" height="10" rx="2.5"/><path d="M10 3.5V7M14 3.5V7M10 17v3.5M14 17v3.5M3.5 10H7M3.5 14H7M17 10h3.5M17 14h3.5"/>`) or file glyph (`<path d="M13.5 3.5H7.5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V8.5z"/><path d="M13.5 3.5v5h5"/>`), viewBox 0 0 24 24, stroke 1.75; name `flex:none; 13/18 T:text`; directory or description `flex:1; min-width:0; ellipsis; 12/16 T:text2`. Picking replaces the trailing "@query" with "@name " (an @file mention renders in T:accentText in the editor; an @agent mention in `#A9B7F2`, BLEND 4.3).
- Empty: `height:32; display:grid; place-items:center; 12/16 T:text3`, "No commands" ("/") or "No results" ("@").

Rows on the board: "/" list: `/review` "Review the current changes" [Skill]; `/browser` "Open Vector's controlled browser beside the current task"; `/workflow` "Run a saved workflow" [Workflow]; `/vectorscope` "Review uncommitted changes with Vectorscope" [Custom]; `/compact` "Summarise the conversation to free context". "@" list: Explore "Agent · searches the codebase" (agent glyph); ai-review.ts and pull-requests.tsx in `packages/app/src/features/pull-requests`; model-evidence.ts in `packages/core/src/review`. The "/" list in the real app comes from today's command registry (app map section 8 item 11: no "/agent" or "/workspace"; the Commands board draws more rows than Chat). Badge kinds in BLEND 4.5: Workflow, Skill, MCP, Custom.

---

## 10. Panels beside and below the conversation (frame parts only)

The Changes panel, the Tasks panel and the Terminal panel are detailed on their own boards (Changes, Tasks) and in their own maps; this section keeps the frame geometry the Chat board fixes.
- Layout: the stage row below header row 1 is `position:relative; flex:1; min-height:0; display:flex; flex-wrap:wrap; align-items:stretch`: the conversation `<section aria-label="Conversation | New session">` (`position:relative; flex: 999 1 280px; min-width:0; min-height:0; display:flex; flex-direction:column; max-width: none | min(600px, max(280px, calc(100% - 240px)))`, the latter while Changes is open; with Changes and a docked Tasks panel `calc(100% - 560px)`), then the Tasks aside.
- Tasks aside docked: `flex: 0 0 320px` (expanded without Changes: `0 0 clamp(320px, 46vw, 720px)`); fill T:main; `box-shadow: inset 1px 0 0 T:edge`; header 40 tall, padding 0 8 0 16, title "Background tasks" 13/18 weight 500, three 24x24 icon buttons (Pop out or Dock, Expand or Collapse, Close "Close  ⌘⇧B"); floating (popped out): `position:absolute; z-index:15; top:8; right:12; width:320 (460 expanded); height:560; radius 12; border:1px solid T:raisedBorder; box-shadow:T:menuShadow` with class `vx-pop`. Contents are specified by the Tasks board (BLEND 4.9).
- Terminal panel (Chat 1235-1257): `<section aria-label="Terminal">` at the bottom of the conversation column: `flex:none; position:relative; z-index:4; height:240; display:flex; flex-direction:column; background:T:terminal (#121115); box-shadow: inset 0 1px 0 T:edge`; drag handle `position:absolute; left:0; right:0; top:-3; height:6; cursor:row-resize` with a 1 px line that becomes `rgba(182,159,247,0.60)` on hover (title "Drag to resize"); tab strip `role="tablist" aria-label="Terminals"; height:32; padding: 0 6px; gap:2; box-shadow: inset 0 -1px 0 T:hairline`; tab (`role="tab"`): `height:24; padding: 0 24px 0 8px; radius 6; gap:6; 12/16 weight 500`, selected background T:rowSel and text T:text, others T:text2 with `.vx-h`; agent-opened tab starts with a 12 px task glyph (`M10 2.08V17.92M7.08 3.75H2.08V16.25H7.08M12.92 16.25H17.92V3.75H12.92`, viewBox 0 0 20 20, stroke 1.6, aria-label "Opened by an agent") and may end with a suffix "exited 0" (11/14 T:text3); close button `position:absolute; right:4; top:4; 16x16; radius 4; T:text2` visible on tab hover or focus, aria-label "Close {name}", title "Close"; trailing "+" 24x24 (title "New terminal  ⌃⌥T"); spacer; hide button 24x24 chevron-down 12 px (title "Hide terminal  ⌃`"). Body `role="tabpanel"; flex:1; overflow:auto; padding: 8px 12px; mono 12/18 T:text`; lines `min-height:18; white-space:pre`: path in T:accentText (`~/vector`), branch in T:text3 (two spaces either side), command T:text; output lines T:text2, success T:ready, exit line T:text3; caret `7x14; margin-left:1; vertical-align:-2; background:T:text2; animation vxs-caret 1.1s steps(1) infinite`. Board sample: tab "Terminal 1" with `$ pnpm --filter @vector/app typecheck`, "> @vector/app@1.99.114 typecheck ~/vector/packages/app", "> tsc --noEmit -p tsconfig.json", "Done in 41s"; tab "typecheck" (agent, "exited 0") with the same output ending "Process exited with code 0". Opening the terminal on New session moves the hero up (hero top padding 176 becomes 56).

---

## 11. Empty state: New session (Chat `view=new`; Chat 397, 490-498, 1219-1232; script 1864-1868)

The owner's ruling applies: this screen is built from the boards, not from today's new-session component. Three board sources agree on the layout and differ on the heading text (section 14, item 10).

- Header row 1 (4): title group is a single span "New session" (13/18 T:text2, no glyph, no project name); spacer; Live pill when the sidebar is not expanded; no branch chip, no status chip, no Tasks, no Changes; Terminal button only. No row 2. `aria-label` of `<main>` is "New session"; the conversation section's aria-label is "New session".
- Live strip top edge turns solid: `background: T:accent40 (rgba(146,116,236,0.4)); opacity 1` (3.4).
- Backdrop dot field: `aria-hidden; position:absolute; inset:0; pointer-events:none; background-image: radial-gradient(circle at center, rgba(236,235,239,0.03) 1px, transparent 1.5px); background-size: 20px 20px; mask-image: radial-gradient(ellipse 60% 50% at 50% 30%, #000, transparent 70%)` (same on Onboarding and Main).
- Hero: `position:relative; flex:none; padding: 176px 32px 0` (56 px while the terminal is open); inner `max-width:720; margin: 0 auto; display:flex; flex-direction:column`.
  - Brand tile (`aria-hidden`): `32x32; margin: 0 auto; border-radius:8; background: linear-gradient(135deg, #D9C6FF 0%, #A883FF 52%, #7C4DFF 100%); color:#0F0D19; display:grid; place-items:center; box-shadow: inset 0 1px 0 rgba(255,255,255,0.35), 0 4px 14px rgba(124,77,255,0.22)`; glyph 18 px, viewBox 0 0 24 24, stroke 1.75, the agent glyph (`<rect x="7" y="7" width="10" height="10" rx="2.5"/><path d="M10 3.5V7M14 3.5V7M10 17v3.5M14 17v3.5M3.5 10H7M3.5 14H7M17 10h3.5M17 14h3.5"/>`). One brand moment per screen; not bound to the accent tweak.
  - Heading `h1`: `margin: 16px 0 24px; text-align:center; font-family: Geist, -apple-system, BlinkMacSystemFont, 'SF Pro Display', 'Segoe UI', system-ui, sans-serif; font-size:24; line-height:30; font-weight:600; letter-spacing:-0.015em; color T:text`. Copy: Chat and Main: "Give Vector one concrete outcome."; Onboarding: "What should we build?". Bundle Geist 600 with the app; do not fetch it from a font service at run time (the board loads it from Google Fonts only because it is a board).
- Composer: stacked New layout (7.2, minH 112, radius 16, textarea 15 px, `rows` 2), immediately under the heading, in the dock region with bottom padding 0. Bottom bar: attach at the left (inside the box), mic, send at the right; chips row below (8) with the branch chip when it fits.
- Recent projects block (`class vx-scroll; position:relative; flex:1; min-height:0; overflow-y:auto; padding: 20px 32px 24px`), inner `max-width:720; margin: 0 auto; display:flex; flex-direction:column; align-items:center; gap:8`: label "Recent projects" 12/16 T:text3; then a centred wrapping row `gap:8` of pills: project pills (vector, vector-codium, vector-hands, vectordev.ai) `.vx-h; height:28; padding: 0 12px; radius 8; border:1px solid T:hairline (selected: T:hairlineStrong); transparent; 13/18 T:textRow; nowrap; aria-pressed; title = path`; then "Open a folder…" (14 px plus `M12 5.5v13M5.5 12h13` in T:icon) and "Clone from GitHub…" (14 px download glyph) as pills with `gap:6; padding: 0 12px 0 10px; border:1px solid T:hairline`. Clicking a project pill selects it as the new session's project (updates the chips row). No logo tiles.
- Behaviour: sending creates a session titled by the text (more than 44 characters: cut to 44, drop a trailing partial word, add "…"; empty text with only an attachment: "Look at this screenshot"); the route becomes the session, the sidebar gets a new row under the project (3.8), history gets a back entry; the agent starts working (work line, Stop button).
- Sidebar and rail on this route: no session row is selected, and the board does not mark the New session verb as selected either (every verb is drawn transparent); marking it with the selected recipe (3.2) would be a build addition, so leave it unmarked.

---

## 12. Every tweak value and what changes

### 12.1 Chat board (data-props line 1426)

| Tweak | Value | What changes |
|---|---|---|
| `view` | `session` | Route session, Warn session ready. Header row 1 with branch chip "scope-evidence", status chip "Ready" (6 px green dot), Tasks button without badge, Changes badge "6", Terminal. Row 2 with usage and context ring. Transcript: user message, assistant text, Explored group, failed Read, Shell, Edited-files card (+125 −18), Vectorscope review (summary row, finding card), note "Vectorscope re-checked · no open findings" after Apply/Dismiss. No dock. Composer idle, Send disabled. Live strip 4 items. Sending a message from here turns the session into `running` without the snapshot: transcript gets the thinking row ("Thinking", topic "Reading your message") and the work line reads "3s · Codium · Thinking". |
| `view` | `running` | Warn session status running (sidebar row running glyph, meta +318 −32 unchanged). Live strip 5 items, "+1 more". Status chip "Agent working". Tasks badge "1". Transcript adds the snapshot card (6.7). Work line above the box: "1m 12s · Codium · 1 running task · Double-checking 1 finding". Send becomes Stop; stop-menu chevron appears. Branch popover blocked state. |
| `view` | `permission` | Warn session needs you: its row is in Live, not in vector (3.4), with the diamond and line 2 "Wants to run pnpm --filter @vector/core test model-evidence". Live strip: Warn row first (needs, Review button), 5 items, "+1 more". Status chip "Agent working". Work line plus the permission dock (7.1.2); the transcript's Shell row shows the diamond and "Waiting for you". Stop button and stop menu. Allow once or Always resumes into `running`; Deny returns to `session` with the denied note. |
| `view` | `new` | Route new: 11. |
| `view` | anything else | Treated as `session`. |
| `sidebar` | `expanded` | 3. Header padL 20. |
| `sidebar` | `rail` | 3.12; header padL 26; Live pill shows in header; Back and Forward not in header. |
| `sidebar` | `hidden` | 3.11; header padL 78 and the Show sidebar group; Live pill shows. |
| `pickers` | `below` | Inline box on sessions (7.2); chips row has where + how (8). |
| `pickers` | `inside` | Stacked box on sessions (min-height 84); how group moves into the bar; row under the box shows where only; menus raise to 74 px (8.2). |
| `attach` | `left` | Paperclip first (inline) or bottom-left (stacked). |
| `attach` | `right` | Paperclip with the right-hand buttons (after mic). The textarea text then starts 14 px from the box edge (10 padding + 4). |
| `effort` | true / false | Effort chip present or absent (its width and menu leave the compaction maths). |
| `active` | `purple` | Pressed toolbar buttons: T:activeFill, T:activeBorder, T:accentText. |
| `active` | `neutral` | Pressed toolbar buttons: T:rowSel, transparent border, T:rowSelShadow, T:text. Applies to Tasks, Changes, Terminal (and the Panels button on boards that draw it). |
| `founding` | true | "Founding" pill in the account row; aria-label adds ", Founding member". |
| `glass` | 0 / 25 / 50 / 75 / 100 | Sidebar fill alpha 1.000 (solid `#201F24`, blur none) / 0.930 / 0.860 / 0.790 / 0.720; blur `blur(20px) saturate(1.15)` above 0. |
| `accent` | `#9274EC` / `#5B8DEF` / `#D97A9A` / `#A9A7B0` | Tokens in 1.3 (accent, strong, text, running, avatar foreground, derived fills). Users of accent: Send fill (T:accentStrong), ring arc, check marks, focus accent text, active toolbar buttons, avatar fill, effort segments, selected-state glyph colours, running glyphs. Not affected: brand tile gradient, Live strip top gradient, link colours. |

### 12.2 Simulator board (data-props line 839; 1600 x 1000; frame effects only, the device pane belongs to the Simulator pane map)

`state` values and the frame:
| Value | Sidebar | Header status chip | Dock | Composer |
|---|---|---|---|---|
| `driving` (default) | Sim session row ("Check Remote’s Sessions screen on iPhone", 1m, selected) running; vector count 5; the row is in the Live strip, running 1m (5 items, "+1 more"), not in vector (3.4) | "Working" with orbit | work line "1m 10s · Codium · Using the iOS Simulator" | Stop button |
| `control` | same as driving | "Working" | same | Stop |
| `permission` | row Needs you, line 2 "Wants to use the iOS Simulator"; the row is in the Live strip with Review, after "Fix Codium P8 CI", not in vector (3.4) | "Needs you" with diamond | permission dock (Sim variant, 7.1.2) | Stop |
| `building` | running | "Working" | work line "24s · …" | Stop |
| `idle`, `off`, `noapp` | running | "Working" | work line "8s · …" | Stop |
| `failed` | ready (not working) | "Ready" | none | Send |
After the user stops the run (`stopped`), the board counts the session as not working: status "Ready", no work line, Send. `logs` (boolean): opens the pane's logs strip (28 px closed, 200 px open); no frame change. The panel (device) open or closed changes the conversation width: `flex: 0 0 600px` open, `1 1 auto` closed; with the panel open the Sim composer hand-sets ring text off and model name `max-width:72px` (section 14, item 22).

### 12.3 More board (data-props line 1012; 1600 x 1000)

| Tweak | Value | What changes (frame) |
|---|---|---|
| `open` | `more` (default) | More menu open (3.3), More row pressed, Agent Dashboard row shown hovered. |
| `open` | `getting` | Getting started dialog open (steps Connect a model, Open a repository, Try a safe first task; 2 of 3 done; "Try it", "Take the tour", "Hide"; "where things are" list). Dialogs map. |
| `open` | `deploy`, `deploy-deployments`, `deploy-connections`, `deploy-env`, `deploy-empty` | Deploy console route. All five are to be dropped (section 15). |
| `runs` | true / false | Coordinated runs row shown (meta "2 running") or hidden. |
| `connect` | true / false | Connected tools row shown or hidden. |
| `setup` | true / false | Getting started row (ring, "2/3") shown or hidden. |
| `menu` | `none` | no extra menu. |
| `menu` | `hostadd` | host "+" menu (3.10). |
| `menu` | `hosts` | Hosts menu with the offline build-box host added (three hosts). |
| `menu` | `view` | View options menu with submenus (3.10). |
| `menu` | `project` | Project options menu. |
| `menu` | `edit` | Edit repository dialog. |
| `menu` | `row` | Session row menu. |
| `menu` | `help` | Help menu open (Take the tour, Docs, Best practices, Changelog, Send feedback, Diagnostics, Open debug tools); Docs opens the Help drawer: a 400 px right-hand `role="dialog"` over the main column (`position:absolute; z-index:25; top:0; right:0; bottom:0; width:400; background:T:menu; box-shadow: -1px 0 0 T:edge, -18px 0 40px rgba(0,0,0,0.30)`, title "Help" 15/20 weight 600, line "Answers only from Vector’s documentation", Assistant and Docs tabs, a free-models notice). |
| `menu` | `feedback`, `notes`, `update` | Send feedback dialog; release notes dialog (three slides); restart-to-update dialog (3.9). |

---

## 13. Simulator and More: what they add or change against Chat (the frame parts)

Simulator (reference for shared parts, app map 4.1: head 1-8; helmet 9-61; wallpaper and window 62-74; sidebar 75-267; main and header 269-329; row 2 333-347; docks 431-452; composer 454-525; script 839):
- Sidebar: six verbs (On-call fourth, More sixth), the footer without Update, Help menu with "Take the tour". Same Live strip, Pinned, host groups, rows, connectors.
- Header row 1: the Panels button and menu after Terminal (4.6); Tasks, Changes and Terminal have no count badges; the hairline under the header is always drawn (`box-shadow: 0 1px 0 T:hairline`); branch chip is a static "main"; status chip words "Needs you", "Working", "Ready".
- Main column: `flex: 1 1 auto`, height 900 (board), conversation `flex: 0 0 600px` with the panel open.
- Composer: same recipes; the model chip is `flex: 0 1 auto; min-width:0` with the name span `min-width:72` and the two compaction values set by hand; chips have the tooltips "Model · Codium Auto", "Mode · Manual", "Effort · Balanced", "Speed · Normal".

More (menus only; app map 3.1): verbs six, the More menu (3.3 here), the Help menu with "Take the tour", footer with Update, View options, Hosts, host "+", project and row menus (3.10), the dialogs (Getting started, Edit repository, Send feedback, release notes, restart-to-update) and the Help drawer. The session stage is the Warn session. Every other part follows Chat.

---

## 14. Where the boards and the specs disagree (the board wins), and what stays open

1. Verbs: Chat draws five (no On-call); Simulator and More draw six, with On-call fourth; the app map 4.1 says six. Build six. The rail on Chat has New session, Search, Live, Vectorscope only (no Automations or On-call); the spec says the rail copies the sidebar: add Automations and On-call to the rail or leave them out is open for the architect; the owner prefers fewer controls.
2. More menu: Chat draws the old first list (Agent Dashboard, Coordinated runs, Browser, Code editor, Terminal | MCP, Plugins | Vector Cloud, Getting started 3/7, `top:124`). The More board is final (3.3): top 154, no Browser, Code editor, Terminal, and no Vector Cloud or Deploy row. Chat's row-set must not be copied.
3. Separators in More: the board draws a separator before MCP and a separator before Deploy (`sep:true`). With Deploy gone, Getting started (the last row) has no separator above it on the board's data. Decision: keep one separator before Getting started (spec section 1 shows it; the owner prefers clean grouping).
4. Panels menu, Browser row (`⌥⌘2`): Chat has no Panels menu; Simulator and More draw it. BLEND 4.1 lists only Tasks, Changes and Terminal. App map section 1 says Browser left More because the Panels button opens it. Owner to confirm the row stays (fewer controls).
5. Panels menu, iOS Simulator row (`⌥⌘5`): drawn unconditionally on Simulator and More; no board or spec says whether it hides where no simulator exists. Owner or architect to decide.
6. Help menu: Chat omits "Take the tour"; Simulator and More have it; BLEND 3.2 lists the shorter menu. Build with "Take the tour".
7. Footer Update button: Chat has none; More always shows it; BLEND 3.2 and app map 8 disagree on always or only when an update waits. The real app shows it only while an update is waiting. Version text differs: More "2.0.1", BLEND "1.99.114"; use the real version.
8. Open states: Chat draws the More row, the account chip and the Help button open as `T:rowHover` (0.045); More and Simulator draw `T:rowPressed` (0.11) for More row, account chip and Help (app map 1 says pressed). Build pressed.
9. Account chip title: Chat "Account"; More and the rail "You · Codium Max". Build "You · Codium Max".
10. Empty-state heading: Chat, Main, SIG 4.7 and BLEND 4.8 say "Give Vector one concrete outcome."; the Onboarding welcome board says "What should we build?"; the app map (2026-11-21) says "What should we build?" in today's look and is overridden by the owner ruling that the screen follows the boards. The two boards differ only in this string (layout and the Onboarding "Get set up" card above the composer are the same hero). The owner calls the screen "What should we build?": recommended copy "What should we build?" with every other value from 11; the architect confirms.
11. Header left padding with the sidebar hidden: BLEND says "pads left to 170 and the toggle, Back and Forward move into it"; the board pads 78 then draws the three buttons (84 px + 8 margin), so the title starts at 170. Same result, build 78 + group.
12. Title width: BLEND "max 45% of the header"; board `max-width: 52%`. Build 52%.
13. Header hairline: Chat draws it only after the transcript scrolls (`T:hairline` over 120 ms); Simulator and More draw it permanently. Build Chat's (BLEND 4.1). Live strip top edge turns accent40 on New session and with Changes open (Chat only).
14. Branch chip width: BLEND 160 (180 as a picker); board 180. Build 180.
15. Composer popover is attached to the dock column (8 px above the whole stack of docks), not the box; BLEND says "8 px above the box (above any docks)". Same result.
16. Composer on New session: BLEND 4.8 says min-height 112 and max 320 and a bottom row 44 tall with padding 0 10 10; the board has min-height 112, no max on the box (textarea max-height 280), the bottom bar is the 28 px buttons with row-gap 6 and box padding-bottom 10. Build the board.
17. "Pickers inside": BLEND says a 36 tall controls row and editor row padding 12 14 4; the board has no fixed row height (28 px buttons, row-gap 0, padding 0 8 8) and editor min-height 46. Build the board.
18. Child sessions: Chat draws the normal composer; today and app map 8 item 10 replace it with the subagent notice (SessionTools view=child). Build the notice (7.1.4).
19. Terminal-mode placeholder: BLEND 4.3 says "Run a terminal command... git status"; the board never shows it (the draft is not empty in terminal mode). Add the hint "esc to exit" as drawn; placeholder optional.
20. Speed menu heading and aria-label are "Mode" on the board (same as the Mode menu), as BLEND says is today's string (BLEND open decision 3). Open; board value kept.
21. Compaction step 5: BLEND says the owner has not approved it (open decision 11); Chat draws it; Changes and Tasks boards scroll the how group sideways instead. Build the model-glyph-only step on Chat's rule; do not add horizontal scroll.
22. Simulator composer sets "no 64%, model name 72 px" by hand at 536 px where the Chat algorithm needs no steps (the row needs 527). Build Chat's measured rule; the Simulator board is not a source for compaction.
23. Dock set: BLEND 4.6 lists more docks than Chat draws (7.1.4); the Simulator permission dock has extra body copy (7.1.2). The first-run model card and the "May train on your prompts" line under the chips are spec-only (BLEND 4.4, 4.6).
24. Chips: BLEND 3.1 says the "·" separators stay either side of the project chip; BLEND 4.4 and the boards have none. Build none.
25. Chat's Always-allow tooltip builds its text from the first two words of the command ("Always allow pnpm --filter in this project"); it is placeholder logic. Use the real rule text.
26. The Chat board is dark only; light values exist only for the shared CSS rules in 1.4 and the accent table 1.3. Light-theme values for every other token are not on these boards (check the styling map).
27. Where Chat and the app map's "keep today's look for the new-session screen" conflict, the owner ruling in the task text (follow the boards) wins; the old note in 5-app-map.md (lines 6, 64, 374 and 503) should be updated.
28. Board numerals: the account dialog and ring use "64% of this month left · renews Dec 1" while BLEND 3.3 asked for the same; no conflict. The Codium ring thresholds (needs below 20%, failed below 5%, BLEND 4.4 item 7) are not drawn.

---

## 15. Places where a board still shows the deleted Deploy console (and the Vector Cloud row)

Remove all of these; the cloud computer host, cloud workspaces and cloud agents stay (hosts, "Move to Cloud computer…", the Cloud computer group, Morning queue).

Chat.dc.html
- Line 148: More menu row "Vector Cloud" (old list, lines 137-152, with Browser, Code editor, Terminal; see section 14 item 2). Delete the whole old list.

More.dc.html (the More board is the main carrier)
- Line 140: the `gDeploy` glyph (`M12 15V4.5M7.5 9L12 4.5 16.5 9M5 14.5V19h14v-4.5`) in the More row template. Delete the glyph branch.
- Lines 1433-1437: the "Deploy" More row (label "Deploy", `sep:true`, tip "Deploy · releases, logs and the database for this repository", opens route `deploy`). The separator before it goes with it (section 14 item 3).
- Lines 1420-1422, 1442-1447: `onDeploy` state: More row becomes selected on the Deploy route and the tooltip reads "More · Deploy is open". Delete the `onDeploy` branch; the More row only has pressed and rest states, plus selected while a real More route (Agent Dashboard, Connected tools) is on screen.
- Line 1471: `head.mainLabel` "Deploy". Line 1049 and 1040: `route` `deploy`.
- Lines 584-799: the whole Deploy route (`route.deploy`): header "Deploy" (587), Refresh (592), Close "Close Deploy" (594), "Open a folder or clone a repository to deploy it." (601), sections nav "Deploy sections" (611), publish card, environment switch (642), "Latest deployments" (689-703), connections and environment sections, toasts.
- Lines 1012 and 1029: tweak `open` values `deploy`, `deploy-deployments`, `deploy-connections`, `deploy-env`, `deploy-empty` (keep `more` and `getting`).
- Lines 1104-1112 and 1501-1704: the Deploy scenario state (`dp`, `dep`, `secByOpen`, section list "Deploy and observe", Deployments, Logs, Observability, Connections, Hosting settings, kickers, publish pipeline messages, "Hosting and database" subtitle, toasts "Deployments refreshed").
- Lines 1718-1724: Help drawer docs entry `{ kicker: 'Deploy', title: 'Deployments', where: 'Sidebar › More › Deploy' }`. Line 1783: Getting started "where things are" row `{ title: 'Deploy', where: 'Sidebar › More › Deploy' }`. Line 1809: release-notes slide copy "Agent Dashboard, coordinated runs, MCP, plugins and Deploy now open from More in the sidebar." (reword to "Agent Dashboard, coordinated runs, MCP and plugins now open from More in the sidebar."). Line 1809's slide art label can stay.
- Getting started on `deploy-empty` ("vector is open." with 2/3 and Try it opening a repository session): app map 8 item 9; goes away with the state.

Other boards that still draw the old More list with a "Vector Cloud" row (one match each, the board's sidebar copy of the old menu): Automations 118, Browser-A 137, Browser-B 139, Browser-C 130, Changes 153, Connections 134, Models 149, Main 103, Oncall 113, Onboarding 140, Research 149, Search 112, Settings-Account 113, Settings-General 116, Settings-Models 116, Tasks 124, Vectorscope-Home 113, Vectorscope-Review 119, Workflows 165; Codium line 1016 draws a "Deploy" More row (`mkMore({ label: 'Deploy', gDeploy: true, sep: true, ... })`). Connections 972 and 1261 name a "Vector cloud" place in Connected tools: that is a connected-workspace place, not the deploy console, but check with the owner that its words do not imply the console. Simulator.dc.html has no Deploy reference. App map and BLEND text that still describe the Deploy row: 5-app-map.md section 1 (row 6 "Deploy", rows count, "Vector Cloud is kept and renamed Deploy"), decision D1, section 3.1 and 8 ("Deploy" sentences); retire D1.
29. Hover on icon buttons: BLEND 2.5 says the icon also turns `--vxs-text` on hover; in the composer and header the board's `.vx-h` rule changes only the background (0.045, pressed 0.11). Icon colour changes on hover only for the helper classes in 1.4 (`.vxs-ih`, `.vxs-gh`, `.vxs-mi`, `.vxs-tool`, `.vxs-hchip`) and for the account-row Help and Settings buttons. Build the board.
