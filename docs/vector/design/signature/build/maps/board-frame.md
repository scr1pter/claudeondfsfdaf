# Board-frame build spec: window, sidebar, headers, composer, chips, popover, docks, transcript, empty state

Source of truth: the boards `docs/vector/design/signature/canvas/Chat.dc.html` (called Chat below, line numbers are of that file), `canvas/Simulator.dc.html` (Sim) and `canvas/More.dc.html` (More). Where a board and a spec disagree the board wins (section 14 lists every case). All values below are quoted from board markup or resolved from the board script (Chat lines 1426-2563). Colours are given as literal values after resolving `t.*` tokens (section 1). The Chat board is dark only (`theme: 'dark'`, line 2476); light values are given only where the board's own CSS carries them.

Conventions: "px" values are CSS px. `T:name` means board token `t.name` (resolved in 1.2). Icon paths are SVG child elements for the stated viewBox; all line icons use `fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"` and the stated stroke-width unless noted. A "hover" is the `.vx-h` rule (1.4) unless another class is named.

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
| `founding` (Account) | boolean | true/false | `false` | When true a "Founding" pill is added to the account row (3.10) and the account button aria-label becomes "Account: You, Codium Max, Founding member". |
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
- Sample rows (reference content, Chat 1654-1688): vector project: [fresh session when a message was sent from New session], "Recheck keyboard focus across menu reads" (running, 12m) with children "Swarm worker 2" (running, +142 −18) and "Review: Hands Windows fixes" (ready, 12m); "Warn on review model evidence" (ready, +318 −32; status follows the `view` tweak: running, or needs you with line 2 "Wants to run pnpm --filter @vector/core test model-evidence"); "Give the packaging dry-run a Windows-sized limit" (failed, 2h, line 2 "Checks failed · 3"); "Shorten Windows installer progress copy" (done, 3h, unread dot until opened). vector-codium: "Fix Codium P8 CI" (needs, 2m, line 2 "Wants to run pnpm install --frozen-lockfile"). Cloud: Morning queue "Upgrade the site's framework on vectordev.ai" (queued, 6:00); vector "Reproduce Windows packaging limit" (running, 4m).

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

