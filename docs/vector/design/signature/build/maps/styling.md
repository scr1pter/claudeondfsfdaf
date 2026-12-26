# Map of today's styling system (for the Vector Signature build)

Status: read-only map of branch `redesign` (same as `origin/main`), written 2026-12-08. Nothing was run: no app, no dev server, no tests, no typecheck. Every fact below was read from source. Where a statement is a conclusion drawn from the CSS cascade rules rather than something I saw in a running app, it says "by the cascade rules". Check those in DevTools on a dev build before relying on them.

All paths are relative to the repo root. Line numbers are for this checkout.

Terms used below:
- SIG, BLEND, SCREENS, PLACES, app map: `docs/vector/design/signature/specs/1-concept.md`, `2-blend.md`, `3-screens.md`, `4-places.md`, `5-app-map.md`.
- "Legacy" means everything that exists today. "Signature" means the new redesign layer.
- "Layered" means inside an `@layer`. "Unlayered" means in no `@layer`.

---

## 1. The system in one table

| Question | Answer |
|---|---|
| Framework | SolidJS 1.9.10, Vite 7.1.4, Tailwind 4.1.11 with `@tailwindcss/vite` (root `package.json` catalog, lines 41-80) |
| Headless library under the shared components | Kobalte, `@kobalte/core` 0.13.11 (button, checkbox, collapsible, context-menu, dialog, dropdown-menu, hover-card, popover, progress, select, switch, tabs, text-field, toast, tooltip, accordion, and `SegmentedControl` inside the v1 `radio-group`) |
| Where the shared components live | `packages/ui/src/components` (v1, 40+ components) and `packages/ui/src/v2/components` (v2, about 30). Both are live in the app. `packages/session-ui/src/v2/components` holds the v2 transcript and Changes pieces |
| Where the app's own CSS lives | `packages/app/src/index.css` (1,795 lines), `vector-premium.css` (4,373), `product-suite.css` (204), plus 30 feature stylesheets next to their components |
| Theme mechanism | Runtime `<style id="vector-theme">` written by `packages/ui/src/theme/context.tsx`, plus `data-*` attributes on `<html>`. The app is forced to one dark theme (`vector-modern`) |
| Icons | Hand-written SVG path strings in `packages/ui/src/components/icon.tsx` (v1, 100 icons) and `packages/ui/src/v2/components/icon.tsx` (v2, 36 icons), rendered through a `<use>` sprite; plus about 40 inline `<svg>` blocks in feature files; plus three file-based SVG sprites |
| Fonts | System stack by default. Geist Variable via `@fontsource-variable/geist`. Inter and JetBrains Mono Nerd from `/assets` via `@font-face` |
| Scoping | `data-component` / `data-slot` / `data-variant` attributes for the shared components; `data-vector-*` attributes for shell hooks; plain classes `.vector-*`, `.vx-*`, `.settings-v2-*` for features. No CSS modules and no CSS-in-JS in the app (CSS modules exist only in `packages/web`) |
| i18n | Flat dotted keys in `packages/app/src/i18n/en.ts`; the other 17 locales are optional and fall back to English |
| Signature footprint today | Zero. `--vxs-` appears nowhere in source; `shell.signature` and `html[data-shell="signature"]` appear nowhere (checked by search). `data-shell` exists once for something else (see section 8, risk 11) |

One entry point serves both targets. `packages/app/src/app.tsx` lines 1-3 import `@/index.css`, `@/vector-premium.css` and `@/product-suite.css`, in that order. The Electron renderer (`packages/desktop/src/renderer/index.tsx`) imports `@vectordevai/app`; its own `styles.css` is an empty file. `packages/app/index.html` and the phone build (`packages/app/src/phone/phone.css`, separate Vite mode, shares no stylesheet) are the only other CSS roots.

---

## 2. How CSS is loaded, and in what cascade order

### 2.1 Layer order

`packages/ui/src/styles/index.css` line 1 declares `@layer theme, base, components, utilities;`. It then imports:

- `colors.css` and `theme.css` into layer `theme` (lines 3-4).
- `base.css` and KaTeX into layer `base` (lines 6-7).
- 42 v1 component stylesheets into layer `components` (lines 9-47, `accordion.css` to `typewriter.css`).
- `utilities.css` and `animations.css` into layer `utilities` (lines 49-50).

`packages/session-ui/src/styles/index.css` repeats the layer line and imports 13 transcript stylesheets into `components`.

`packages/app/src/index.css` lines 1-5 then imports, in order: Geist, `@vectordevai/ui/styles/tailwind` (which brings Tailwind `theme.css` into `theme`, Tailwind `utilities.css` into `utilities` with `source("../../../../")`, the `@theme` block, and the generated colour map), `@vectordevai/session-ui/styles`, `@vectordevai/ui/v2/styles/tailwind.css` (the v2 colour and semantic token files) and `tw-animate-css`.

`packages/ui/src/styles/tailwind/index.css` has `@theme { --*: initial; ... }` and `packages/ui/src/styles/tailwind/colors.css` has `--color-*: initial`. So Tailwind's default palette and theme scale do not exist here. Only the names in that file work (`bg-surface-base`, `text-text-weak`, `bg-v2-background-bg-layer-01` and so on). `colors.css` is generated from `packages/ui/script/colors.txt` by `packages/ui/script/tailwind.ts` ("Do not edit manually").

`source("../../../../")` resolves to `packages/`, so Tailwind scans every `.tsx` under `packages/`. A new folder such as `packages/ui/src/signature/` is scanned with no config change.

### 2.2 What is layered and what is not

| CSS | Layer | Where imported |
|---|---|---|
| v1 tokens (`colors.css`, `theme.css`) | `theme` | `packages/ui/src/styles/index.css` |
| v2 tokens (`v2/styles/colors.css`, `v2/styles/theme.css`) | `theme` (they open with `@layer theme {`) | `packages/app/src/index.css` line 4 |
| v1 shared components (`packages/ui/src/components/*.css`) | `components` | `packages/ui/src/styles/index.css` |
| v1 transcript (`packages/session-ui/src/components/*.css`) | `components` | `packages/session-ui/src/styles/index.css` |
| `packages/app/src/index.css` own rules (17 `@layer` blocks: 15 `components`, 2 `theme` at lines 829 and 1740) | `components` / `theme` | itself |
| Tailwind utilities (`flex`, `gap-2`, `text-12-regular` and so on) | `utilities` | Tailwind and `packages/ui/src/styles/utilities.css` |
| v2 components (`packages/ui/src/v2/components/*.css`, 30 files) | none | each `.tsx` does `import "./x-v2.css"` |
| v2 session-ui (`basic-tool-v2.css`, `session-review-v2.css`, ...) | none | each `.tsx` |
| `vector-premium.css`, `product-suite.css` | none | `packages/app/src/app.tsx` lines 2-3 |
| Feature CSS (`settings-v2.css`, `background-tasks.css`, `launch-screen.css`, ...) | none | `import "./x.css"` in the feature's `.tsx` |
| Runtime theme `<style id="vector-theme">` | none | written by `packages/ui/src/theme/context.tsx` lines 143-162 |

Consequence for ties: unlayered CSS from TSX imports lands in the bundle in module-import order, which no one controls on purpose. Never rely on source order between two unlayered files. Use specificity.

### 2.3 The effective cascade (by the cascade rules)

1. Normal declarations: unlayered beats `utilities` beats `components` beats `base` beats `theme`.
2. `!important` declarations: the order reverses. `theme` beats `base` beats `components` beats `utilities` beats unlayered.
3. So the 242 `!important` declarations in `packages/app/src/index.css` (all inside `@layer components`) beat every normal rule in the app and also the 358 unlayered `!important` in `vector-premium.css`. A comment in `packages/app/src/components/session/branch-chip-style.test.ts` lines 113-114 says the same thing: index.css `!important` "inside a layer, which beats any unlayered rule".
4. A custom property written on an element beats an inherited one, whatever layer either sits in.

Point 4 is what makes a token bridge safe (section 10.4).

---

## 3. Variable namespaces in use

Counts are `var(--name...)` references across `packages/app/src`, `packages/ui/src` and `packages/session-ui/src`.

| Namespace | Defined in | Written at runtime by | var() uses | What it is |
|---|---|---|---|---|
| `--vx-*` | `packages/app/src/vector-premium.css` lines 7-57 (`:root`, unlayered); light ramp at 59-90 is dead (see 4.2) | nothing | 1,987 | The app's product palette: `--vx-canvas #19171d`, `--vx-stage #1d1a21`, `--vx-sidebar #24212a`, `--vx-surface`, `--vx-surface-raised`, `--vx-control`, `--vx-control-hover`, `--vx-line`, `--vx-line-strong`, `--vx-text`, `--vx-text-subtle`, `--vx-text-muted`, `--vx-purple #9274ec`, `--vx-purple-bright #b69ff7`, `--vx-purple-soft`, `--vx-gradient`, `--vx-gradient-soft`, status colours `--vx-green/amber/red/blue`, fonts `--vx-font`, `--vx-workspace-font`, `--vx-mono`, `--vx-shadow-float`, `--vx-ease`. Feature files add a few (`--vx-server-cta-*`, `--vx-review-*`, `--vx-glass`, `--vx-ink`, `--vx-muted`) |
| `--vector-*` | Runtime, as inline style on `<html>`: `packages/app/src/context/settings.tsx` lines 352-404. Some static: `index.css` lines 605-615, feature files | `settings.tsx` effect | 213 | Settings mirror. `--vector-workspace-bg`, `--vector-sidebar-bg`, `--vector-chat-bg`, `--vector-accent`, `--vector-radius-control/panel/card`, `--vector-density-space`, `--vector-ui-scale`, `--vector-ui-font-size`, `--vector-ui-computed-font-size`, `--vector-animation-duration`, `--vector-chat-width(-px)`, `--vector-editor-*`, `--vector-navigation-width`, `--vector-native-chrome-height`, `--vector-pointer-x/y`. Because they are inline styles on `<html>`, no stylesheet rule beats them unless it is `!important` |
| `--v2-*` | Primitives: `packages/ui/src/v2/styles/colors.css` (grey, alpha-dark/light, red, orange, yellow, green, cyan, blue, purple, pink; steps 50 to 1200). Semantics: `packages/ui/src/v2/styles/theme.css` (background `bg-base/deep/layer-01..04/inverse/contrast/button-neutral/accent`, text, icon, border, overlay, state, avatar, elevation, illustration) | Yes. `packages/ui/src/theme/context.tsx` rewrites about 190 of them as `:root{}` from `packages/ui/src/theme/themes/vector-modern.json` (`dark.v2Overrides`) | 1,221 | Token set of the v2 shared components. Also mirrored into Tailwind as `--color-v2-*` |
| Plain semantic names: `--text-*`, `--surface-*`, `--border-*`, `--icon-*`, `--background-*`, `--button-*`, `--input-*`, `--syntax-*`, `--markdown-*`, `--avatar-*`, `--shadow-*`, `--radius-*`, `--font-*`, `--line-height-*`, `--letter-spacing-*` | `packages/ui/src/styles/theme.css` (light values, layer `theme`) on top of primitive scales in `colors.css` (gray, smoke, amber, mint, yuzu, solaris, lilac, ink, ember, coral, cobalt, blue, apple) | Yes. Same runtime style, from the same JSON `dark.overrides` plus generated scales | about 1,300 (text 319, font 311, icon 175, surface 168, border 138, line 100, syntax 85, letter 63, shadow 40, radius 40, background 39, button 18, avatar 9, input 8) | Token set of the v1 shared components, the v1 transcript, markdown, diffs and shiki |
| `--font-family-sans`, `--font-family-mono` | `packages/ui/src/styles/theme.css` lines 2-6 | Yes. `settings.tsx` lines 355-356 set them inline on `<html>` | in `font-*` count | The fonts the v1 text classes use |
| `--menu-v2-*` | `packages/ui/src/v2/components/menu-v2.css` (on `[data-component="menu-v2-item"]`) | no | 13 | Component-local variables; a precedent for per-component hooks |
| `--kb-*` | Set by Kobalte (`--kb-menu-content-transform-origin` and similar) | Kobalte | 18 | Do not define anything with this prefix |
| `--suite-*` | `packages/app/src/product-suite.css` | no | 5 | Cloud home local tokens |
| `--vector-launch-*`, `--vector-effort-*` | `packages/app/src/features/launch/launch-screen.css`, `index.css` lines 8-20 | no | within `--vector-*` | Feature-local |
| `--color-*` (Tailwind theme) | `packages/ui/src/styles/tailwind/colors.css`, generated | no | n/a | One `--color-<name>: var(--<name>)` per token in `script/colors.txt`; includes `--color-v2-*` |
| **`--vxs-*`** | **nowhere** | | **0** | Reserved by SIG 5 for Signature. Free to use |

Naming collisions to know about:

- `--vx-*` (legacy palette) versus `--vxs-*` (Signature): different strings, no collision, but they read alike. In reviews, grep with the trailing `s`.
- `--vector-accent` (legacy, `#9b6cff` default) versus `--vxs-accent` (`#9274EC`): different values on purpose.
- `--v2-*` is the token set of the existing "v2" components. Signature must not call itself "v2" in code (the owner calls the release Vector v2; the code already has `v2/` folders and `-v2` suffixes for a different, earlier effort).

### 3.1 Radii, spacing and type scale today

- Radii: Tailwind `--radius-xs..xl` = 2, 4, 6, 8, 10 px (rem-based, see section 5). Components hard-code px (v2 button 6, small 4; v2 menu 6; v2 tooltip 4; v2 tag 2). Settings-driven `--vector-radius-control/panel/card` is 999/26/18 px (`settings.tsx` lines 360-362), used by the legacy composer (`index.css` 195).
- Spacing: Tailwind `--spacing: 0.25rem`, plus hard-coded px.
- Type: `--font-size-small/base/large/x-large` = 13/14/16/20 px (`packages/ui/src/styles/theme.css` lines 8-11). The class names do not match the sizes. `.text-12-regular` is 13 px with line-height 150% (`packages/ui/src/styles/utilities.css` lines 46-53); `.text-14-regular` is 14 px; and so on. Use of these classes in TSX: `text-12-regular` 140, `text-14-regular` 92, `text-14-medium` 39, `text-13-regular` 38, `text-12-medium` 35, `text-11-regular` 23.

---

## 4. How light and dark are applied

### 4.1 Dark only, in practice

- `packages/app/public/vector-theme-preload.js` runs before first paint (inlined into the page by `packages/app/vite.js`, and CSP-hashed by `packages/app/content-security-policy.js`). It writes `localStorage` `vector-theme-id=vector-modern`, `vector-color-scheme=dark`, sets `html[data-theme="vector-modern"]`, `html[data-color-scheme="dark"]`, and `html` inline `background-color: #080808`.
- `packages/app/src/app.tsx` lines 621-630 (`VectorThemeSync`) forces `vector-modern` and `dark` again after mount.
- `packages/app/src/context/settings.tsx` lines 332-405: one `createEffect` that stamps about 30 attributes and variables on `<html>`. It reads the default `appearance` object, not the saved one, for theme, colours, rounding and glass. Settings has no Appearance page since 1.99.109 (comment at 334-338). It sets `data-vector-theme="dark"`, `data-color-scheme="dark"`, `color-scheme: dark`, `data-vector-density`, `data-vector-glass`, `data-vector-rounded-corners`, `data-vector-animation-speed`, `data-vector-reduce-animations`, `data-vector-high-contrast`, `data-vector-focus-indicators` (default `true`), `data-vector-larger-targets`, `data-vector-chat-width`, `data-vector-sidebar-collapsed` and more. This effect is the natural place to also stamp `data-shell="signature"`; it already writes to `localStorage` (`vector.element`, line 405) so a pre-paint mirror has a precedent.
- BLEND "Rules that apply to every artboard" says dark only on the new boards. That matches the app.

### 4.2 Dead light branches

`vector-premium.css` lines 59-90 (`:root[data-vector-theme="light"]`) and many `[data-vector-theme="light"]` rules (lines 1278, 1349, 1811, 3085-3114, 3508-3527) never match. The file says so (lines 52-58). Do not copy them. SIG 5 defines light values for `--vxs-*`; per BLEND 2.2 they stay defined but are not drawn.

### 4.3 Runtime theme style, the important one

`packages/ui/src/theme/context.tsx` `applyThemeCss` (lines 143-170) always writes `<style id="vector-theme">` containing one unlayered `:root { color-scheme; --text-mix-blend-mode; <all v1 tokens>; <all v2 tokens> }`. It runs on every theme or scheme change. The ThemeProvider is mounted at `packages/app/src/app.tsx` line 636.

By the cascade rules this unlayered `:root` beats every layered declaration of the same names. That includes the two "authoritative shell skin" blocks in `packages/app/src/index.css` (`@layer theme` at lines 829-889 and 1740-1757), which try to retarget `--v2-background-bg-*`, `--v2-text-*` and `--v2-icon-*` to `--vx-*` values. If true in the running app, those blocks are dead and the v2 components render with the `vector-modern.json` greys (`--v2-background-bg-deep` = `--v2-grey-1200`, `#080808`). Verify in DevTools before building anything on either belief.

Names the runtime style writes: only v1 and v2 token names. It never writes `--vxs-*`, `--vx-*` or `--vector-*`.

### 4.4 Electron window

`packages/desktop/src/main/windows.ts` lines 190-215: `backgroundColor: backgroundColor ?? defaultBackgroundColor()`, `titleBarStyle: "hidden"`, `trafficLightPosition { x: 12, y: 14 }` on macOS. There is no `vibrancy`, `visualEffectState` or `backgroundMaterial` anywhere in `packages/desktop/src`. SIG's vibrancy and Mica tints (`--vxs-sidebar-tint-vibrancy`, `-mica`) need a main-process change plus a transparent `html`/`body` in the sidebar region. Today `index.css` lines 132-140 and 563-570 paint `body`, `#root` and the shell opaque with `!important` from `--vector-workspace-bg`. That belongs to the shell lane, but the styling seam in section 10.3 covers the CSS half.

---

## 5. Fonts and Tailwind

### 5.1 Fonts

- UI default: `--font-family-sans` = `ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif` (`packages/ui/src/styles/theme.css` line 2), re-set inline by `settings.tsx` line 356 with the same stack (`sansBase`).
- Shell: `--vx-workspace-font` = `-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", system-ui, sans-serif` (`vector-premium.css` line 44), forced on `[data-vector-shell]` with `!important` (`index.css` 332-340 and later copies, `vector-premium.css` 229-236).
- Geist: `@import "@fontsource-variable/geist"` (`index.css` line 1). The family name that import registers is **"Geist Variable"**, so the empty-state headline must use `"Geist Variable", Geist, ...` (as `--vx-font` does, `vector-premium.css` 42-44), not just `Geist`. It ships in the bundle; CSP `font-src 'self' data:` (`packages/app/index.html`) allows it. No web fonts come from a CDN. The boards' `<link rel="stylesheet" href="https://fonts.googleapis.com/...">` must not be copied.
- Inter: `@font-face "Inter"` and `"Vector Review Inter"` from `/assets/Inter.ttf` (`index.css` 949-965; file in `packages/app/public/assets/`). `--font-family-text` and `--v2-font-family-sans` name Inter (`packages/ui/src/v2/styles/theme.css`), but the shell does not use it.
- Mono: `--font-family-mono` default `ui-monospace, SFMono-Regular, Menlo, ...`; terminal `JetBrainsMono Nerd Font Mono` (`index.css` 324-329, `packages/app/public/assets/JetBrainsMonoNerdFontMono-Regular.woff2`).
- Smoothing: `* { -webkit-font-smoothing: antialiased; text-rendering: geometricPrecision }` is global as soon as any v2 button is bundled (`packages/ui/src/v2/components/button-v2.css` lines 1-5). BLEND 2.3 "Antialiased" is already true app-wide.
- Letter-spacing: `html, body, #root { letter-spacing: 0 }` (`vector-premium.css` 106-116) and `[data-vector-shell] button { letter-spacing: 0 }` (`index.css` 1480-1483). v2 components set tiny negative values (-0.04px).
- Base line-height is `html { line-height: 150% }` (`packages/ui/src/styles/base.css` line 27-28).

### 5.2 Tailwind gotchas that affect pixel-exact work

1. `html { font-size: var(--vector-ui-computed-font-size, 14px) }` (`index.css` 126-129 and 557-560). The rem is 14 px, times the Settings › General "UI scale" slider (`packages/app/src/components/settings-v2/general.tsx` line 257). Tailwind's spacing, radius and `rounded-*` scale are rem-based (`--spacing: 0.25rem`, `--radius-md: 0.375rem`), so `p-4` is 14 px, `gap-1` is 3.5 px and `rounded-md` is 5.25 px. The boards are in exact px (BLEND 2.1 note). In Signature code use arbitrary px values (`gap-[6px]`, 1,036 such values already exist in app TSX) or plain CSS. Never use the numeric spacing scale. The slider will not scale px-authored Signature CSS (decision for the architect in section 11).
2. There is no default palette. `bg-white`, `text-white`, `border-red-500` produce nothing. Use `bg-(--vxs-raised)` / `text-(--vxs-text-2)` (Tailwind 4 variable shorthand) or `bg-[var(--vxs-raised)]`.
3. Utilities are layered (`utilities`). Unlayered CSS beats them. A Tailwind class on a Signature recipe cannot override that recipe's unlayered declarations; vary recipes with data attributes and props, and use utilities only for layout glue around them.
4. The `.text-NN-weight` classes are defined by hand in `packages/ui/src/styles/utilities.css`, not generated.
5. App TSX mixes Tailwind utility classes (about 2,400 sized-class uses), `data-*` hooks that the CSS files target, and inline `style` with CSS variables. Example of the mix: the shell root at `packages/app/src/pages/layout-new.tsx` lines 4040-4047 has `data-vector-shell`, classes `relative bg-[#1d1d1f] flex-1 ... text-[#f4f4f5]` and an inline `--vector-navigation-width`.

---

## 6. Icons

How they are drawn and sourced today:

| Source | Where | Form | Notes |
|---|---|---|---|
| v1 `Icon` | `packages/ui/src/components/icon.tsx` (174 lines, 100 names) | One path-string per name inside a JS object; `viewBox` is 20 for all except `magnifying-glass`, `arrow-undo-down` (16) and `gitlab` (24) (lines 129-133); a hidden `<svg id="vector-icon-sprite">` of `<symbol>`s is inserted at the top of `<body>` on first mount; each icon is `<use href="#vector-icon-NAME">` inside `<div data-component="icon" data-size>` (16, 20, 24 px) | Used in 55 app imports. Paths bake `stroke="currentColor"` and mostly `stroke-linecap="square"`. Because they live inside `<symbol>`, an outer `stroke-linecap: round` does not override the attribute on the path. A stroke width can be inherited when the path sets none. This is why BLEND 2.4 ("round caps and joins") cannot be had by restyling v1 icons |
| v2 `Icon` | `packages/ui/src/v2/components/icon.tsx` (205 lines, 36 names, all 16 or 20 viewBox) | Same sprite pattern with its own id (`vector-v2-icon-sprite`); `size` small 14, normal 16, large 20; unknown names silently draw `plus` (line ~165) | 28 app imports. Mostly 16-grid, stroke 1, square caps |
| File sprites | `packages/ui/src/components/{file-icons,app-icons}/sprite.svg`, `provider-icons` | `<use href={sprite}#name>`; generated with `vite-plugin-icons-spritesheet` from `packages/ui/src/assets/icons/{file-types,app,provider}` | Provider, file-type and app brand icons. Signature mockups must not use third-party marks (BLEND rules), so Signature draws no provider icons |
| Inline `<svg>` in feature TSX | 41 files (for example `packages/app/src/components/prompt-input.tsx`, `pages/layout-new.tsx`, `components/session/session-header.tsx`, `features/agents/agent-dashboard.tsx`) | JSX path data written where it is used | This is where the session header's branch icon, composer mic and similar live today |
| Component-local chevron and check marks | `packages/ui/src/v2/components/menu-v2.tsx` lines 6-26 | inline `<svg>` | Menu chevron is a filled triangle, not the stroked chevron the boards use |

BLEND 2.4 says every blended icon is "today's path, drawn at the blend size and stroke": `task`, `review` (+`-active`), `terminal`, `chevron-down`, `outline-dots`, `help`, `gear`, `session-branch` and so on. Many of the listed paths already exist in v1 `icon.tsx` (for example `task` at line 54, `terminal`, `terminal-active`, `review`, `review-active`, `help`, `settings-gear`, `branch`). They need a different viewBox box size, round caps and 1.25 to 2 px strokes, which the sprite approach cannot give them. So Signature gets its own icon component (section 10.2), and the old ones are left alone.

---

## 7. Shared components in `packages/ui`: wrap or replace

Both generations are in use. App import counts: v1 `button` 56, `icon` 55, `dialog` 28, `icon-button` 24, `tooltip` 23, `text-field` 11, `dropdown-menu` 10, `tabs` 8, `switch` 6, `select` 3, `popover` 2; v2 `button-v2` 47, `icon` 28, `icon-button-v2` 18, `dialog-v2` 15, `menu-v2` 14, `tooltip-v2` 13, `switch-v2` 13, `text-input-v2` 9, `select-v2` 5, `tabs-v2` 1, `segmented-control-v2` 2 (in `components/settings-v2/models.tsx`, `servers.tsx`).

Properties shared by all v2 components: styles in unlayered CSS next to the TSX, `data-component="<name>-v2"` with `data-slot` children, variants via `data-variant` / `data-size`, native CSS nesting with `&`, no Tailwind inside, colours only from `--v2-*`, and a few raw `rgba()` values (v2 switch track `switch-v2.css` lines 31-37 uses fixed white alphas).

Recipes from BLEND 2.5 against what exists:

| BLEND 2.5 recipe | Closest today | Headless base | Numbers that differ | Recommendation |
|---|---|---|---|---|
| Icon button 24/28, radius 6/7 | `IconButtonV2` (`v2/components/icon-button-v2.tsx`); v1 `IconButton` | Kobalte `Button` | v2 sizes 24/28/32 with variants neutral, contrast, ghost, ghost-muted; hover is an overlay token | Replace styling, keep the wrapping idea: new component over Kobalte `Button` |
| Blend chip, Header chip, Tool button, Count badge | None. Today these are bare `<button>`/`<span>` with `data-vector-session-*` attributes styled in `vector-premium.css` (session header at `components/session/session-header.tsx` 301-360; branch chip in `components/session/branch-picker.css`) | `button` | n/a | New. One `Chip` component with a `kind` (`blend`, `header`, `tool`) and a `Badge` |
| Primary / Accent pill, Secondary, Ghost, Danger, Tint button | `ButtonV2` (neutral, danger, outline, contrast, ghost, ghost-muted, loading; heights 24/28/32; radius 6, small 4; 13px weight 530); v1 `Button` (primary, secondary, ghost) | Kobalte `Button` | Signature: radius 7, 12/16, weight 500/600, 28/24/22/20 tall, fills `--vxs-text` and `--vxs-accent-strong` | Replace. Do not restyle `ButtonV2` under a scope: 6 premium, 2 settings and 1 index rules already re-skin `button-v2` (section 8, risk 9); a third layer of overrides is fragile |
| Menu (rows 28, radius 10, `--vxs-menu`) | `MenuV2` (`v2/components/menu-v2.tsx`): Kobalte `DropdownMenu` + `ContextMenu`, content radius 6, padding 2, row radius 4, row padding 0 12; v1 `DropdownMenu` / `ContextMenu` / `Popover` / `Select` | Kobalte `DropdownMenu`, `ContextMenu`, `Popover`, `Select` | Everything: radius 10, padding 4, row radius 6, padding 0 10, 13/18, hover tokens, 140/100 ms animation | Wrap Kobalte directly with new `data-component` names (keeps roving focus, typeahead, submenus, portal and focus handling). Copy the item/shortcut/badge slot idea from `MenuV2`; do not import `menu-v2.css` |
| Tooltip (`--vxs-tooltip-*`, 300 ms delay) | `TooltipV2` (`v2/components/tooltip-v2.tsx`, 400 ms, a `MutationObserver` that suppresses the tip while the trigger's menu is open, click-block logic) and v1 `Tooltip` / `TooltipKeybind` | Kobalte `Tooltip` | Delay 400 versus 300; look | Copy the open/close suppression logic into a new component (about 150 lines) with its own `data-component`, so legacy tooltips stay untouched. Record the duplication as debt |
| Outline card | v1 `Card`; `DockSurface` (`data-dock-surface` shell/tray, 12 px radius, `--surface-*`) | none | Hairline-only, transparent | New plain element recipe |
| Switch 32 x 18 | `Switch` in `v2/components/switch-v2.tsx` (46 x 28 track, gradient) and v1 `Switch` | Kobalte `Switch` | Size, colours, thumb | Replace. Note both generations use `data-component="switch"` (section 8, risk 8). New one must use a different name |
| Segmented control (track 26, segment 22) | `SegmentedControlV2` (custom, no Kobalte, 232 x 28) and v1 `RadioGroup` (Kobalte `SegmentedControl`) | custom context + roving focus | Size, tokens | New, copying `SegmentedControlV2`'s logic (context, `focusNext`, `allowDeselect`) |
| Text field 28 tall | `TextInputV2` (native `<input>` in a wrapper, 28/32, leading icon, copy, clear), v1 `TextField` | native input / Kobalte `TextField` | Fill, border, focus | Replace styling; keep the leading-icon and clear-button slots |
| Dialog and scrim (BLEND 7.5, SCREENS 1.7) | `DialogProvider` in `packages/ui/src/context/dialog.tsx` (stack, Kobalte `Dialog` portal, overlay `data-component="dialog-overlay"`, inert covered layers, focus restore) with `Dialog` (v1, 28 imports) or `DialogV2` (15) as content | Kobalte `Dialog` | Look only | Wrap: keep `DialogProvider` as the behaviour owner; render a new Signature body inside `useDialog().show(...)`. The overlay is shared, so its Signature look is a scoped override (section 10.3) |
| Toast | `app/src/utils/toast.tsx` switches between v1 and v2 toasts (`ToastV2`, Kobalte `Toast` in a `Portal`) | Kobalte `Toast` | Look | Wrap later; not in BLEND 2.5 |
| Tabs (Changes strip) | v1 `Tabs`, v2 `TabsV2` | Kobalte `Tabs` | n/a | Out of scope: "Changes screen: today's design, kept" (BLEND 5) |

Rule of thumb for builders: **wrap Kobalte; do not wrap or restyle v1/v2 components.** The behaviours worth reusing are in Kobalte (menus, dialog focus, tooltip, switch, select); the legacy wrappers add only look, and that look is exactly what must not carry over. The two places to reuse legacy code, not just Kobalte, are `DialogProvider` and the tooltip and segmented logic noted above.

---

## 8. Cascade risks of adding a `--vxs-*` layer and a `[data-shell="signature"]` scope

Numbered so reviewers can cite them. "Impact" says what goes wrong; "Fix" says the mechanism.

1. **Tokens themselves are safe.** `--vxs-*` has no users and the runtime theme style never writes it (4.3). Declaring `html[data-shell="signature"] { --vxs-main: #161519; ... }` conflicts with nothing. It can be unlayered or in `@layer theme`.

2. **Re-pointing a legacy token on `html` loses to the runtime style.** Impact: a rule like `html[data-shell="signature"] { --surface-base: ... }` or `--v2-background-bg-layer-01` placed in a layer loses to the unlayered `:root` of `<style id="vector-theme">`. Fix: never re-point legacy tokens on `html`. Do it on a Signature container element (section 10.4), where inheritance rules apply and no layer or specificity fight exists.

3. **Inline `--vector-*` on `<html>` win over any non-important stylesheet rule** (`settings.tsx` 352-404). Impact: `html[data-shell="signature"] { --vector-workspace-bg: var(--vxs-main) }` does nothing. Fix: add `!important`; an important author declaration beats an inline normal one. This retargets, in one move, every legacy surface that still reads `--vector-workspace-bg`, `--vector-sidebar-bg` and `--vector-chat-bg` (body, `#root`, the shell, composer, sidebar rail), so legacy screens still on display during the phased build match Signature without editing them.

4. **Layered `!important` in `index.css` beats everything normal and every unlayered important.** Impact: any Signature rule that touches an element or property already claimed there will lose with no visible error. The claimed hooks (all `index.css` unless noted):
   - `body`, `#root`: background and font family, lines 132-140 and 563-570.
   - `[data-vector-shell]`, `[data-vector-shell] > main`, `[data-component="session-new-design"]`: background, colour, font family, padding (lines 332-345, 370-440, 722-735, 1127-1136, 1586-1590, 1761-1770; `packages/app/src/components/native-window-chrome.css`).
   - `[data-component="sidebar-rail"]`, `[data-vector-navigation]`: width, border, background (lines 359-363, 734-742, 1278-1313, 1778+; `vector-premium.css` 265-278).
   - `[data-slot="titlebar-v2"]`: height 0, transparent (lines 377-398, 508-518, 743-751, 893-899).
   - Composer: `[data-component="session-new-composer"]`, `session-composer`, `session-prompt-dock`, `session-new-composer-region`, `session-composer-region`, `[data-dock-surface="shell"]:has([data-component="prompt-input"])` (lines 177-201, 435-440, 577-600, 618-660, 677-720, 1422-1445, 1684-1735).
   - `[data-action="prompt-submit"]`: radius 8 (line 214); `[data-component="prompt-input"]`, `session-new-design-text`, `session-composer-text`: `font-size: 15px !important; line-height: 1.58 !important` (lines 218-224).
   - `[data-slot="session-turn-message-container"]`, `session-turn-assistant-content`, `session-turn-message-content`: max-width (lines 226-229).
   - `html[data-vector-animation-speed="off"] *`, `html[data-vector-reduce-animations="true"] *`: all animations to 0.01 ms (lines 316-322, 670-675).
   Fix: **new Signature elements must not reuse any `data-component`, `data-slot`, `data-action`, `data-vector-*` or class name from this list.** A Signature composer that embeds today's `prompt-input` textarea (3,128-line `packages/app/src/components/prompt-input.tsx`, shared logic) inherits 15 px / 1.58 from line 221 against the board's 14/22. The textarea needs a different `data-component` under the flag, or a one-line `:not(...)` exclusion in that legacy rule (a legacy edit; see section 10.5).

5. **Global element rules hit every Signature button, link and input.** They are unlayered or layered-important:
   - `vector-premium.css` 207-218: `button, a, input, textarea, select, [role="button"] { transition: ... 160ms var(--vx-ease) }`.
   - `vector-premium.css` 219-223: `:is(button, a, input, textarea, select, [role="button"]):focus-visible { outline: 2px solid color-mix(--vx-purple 76%, white 6%); outline-offset: 2px }`.
   - `index.css` 277-280: `html[data-vector-focus-indicators="true"] :is(button, [role="button"], input, textarea, select):focus-visible { outline: 2px solid color-mix(accent 78% white) !important; outline-offset: 3px !important }`. The attribute is `true` by default (`settings.tsx` line 276). So today every focused control in the app gets this ring.
   - `index.css` 762-765: the same inside `[data-vector-shell]`, outline `!important`, offset 2.
   - `index.css` 309-314: `:is(button, ...) { transition-property: ...; transition-duration: var(--vector-animation-duration, 180ms) }`.
   - `index.css` 268-270: `html[data-vector-larger-targets="true"] :is(button, ...) { min-height: 42px }` (accessibility toggle, default off).
   - `vector-premium.css` 186-205: `* { scrollbar-color; scrollbar-width: thin }`, 8 px webkit scrollbars.
   - `index.css` 1480-1483 and 1476: `[data-vector-shell] button, [role="button"] { letter-spacing: 0 }`, `[data-component="prompt-input"] { caret-color }`.
   Impact: the SIG 5.11 focus ring (`outline: 2px solid --vxs-focus; outline-offset: 2px`, `#B69FF7`) and the row ring (inset 2 px box-shadow, outline none) are overridden by an `!important` rule in a layer that normal Signature CSS cannot beat. Hover and press transitions get 160 ms from line 207 unless a Signature selector of higher specificity sets its own.
   Fix: (a) Signature selectors carry the `html[data-shell="signature"]` prefix, so their specificity (0,2,1 and up) beats line 207-223 (0,2,0 at most) regardless of file order; (b) the focus ring, row ring and larger-targets exceptions go in one small `@layer base` block with `!important`, scoped to the Signature recipes. An important declaration in `base` beats an important declaration in `components` (and in unlayered CSS), and no edit to legacy CSS is needed. Keep that block short, named and reviewed; it is the only place Signature fights legacy.

6. **Layered `!important` also wins over inline-adjacent bridge attempts on the shell frame.** If the Signature frame reuses the `data-vector-shell` root element it inherits risk 4 and `::before` / `isolation` / `overflow: hidden` / `padding-top` for native chrome (`vector-premium.css` 229-263, `native-window-chrome.css` 17-19). Fix: the Signature frame uses its own root hook (for example `data-component="vxs-shell"`), not `data-vector-shell`.

7. **Tailwind utilities lose to unlayered CSS.** Impact: if Signature recipe CSS is unlayered, `class="px-2"` on a recipe does nothing. Fix: no utility overrides on recipes; use props and `data-*`. If a recipe must be overridable by utilities, place its CSS in `@layer components` instead (then it loses to the unlayered global element rules in risk 5, so the `base` important block is needed for focus). The recommendation in 10.3 is unlayered, prefixed recipes, utilities for layout glue only.

8. **Same-name collisions between v1 and v2 already exist.** `data-component` names shared by v1 (layered) and v2 (unlayered) stylesheets: `dialog-overlay`, `dialog-trigger`, `diff-changes`, `file-icon`, `icon`, `icon-button`, `switch`, `tag` (v2 `badge-v2.css` uses `data-component="tag"`; v2 `Switch` uses `data-component="switch"`). Impact: a new component that picks a plausible name ("switch", "tag", "icon-button") inherits two stylesheets. Fix: every Signature `data-component` is `vxs-<name>`; every class `.vxs-*`; every keyframe `vxs-*` (legacy `.vx-*` classes in use: `.vx-server`, `.vx-launcher`, `.vx-pick`, `.vx-turn`, `.vx-sky`, `.vx-input`, `.vx-dot`, `.vx-card`, `.vx-cmd`, `.vx-label`, `.vx-pill`; legacy keyframes `vx-ambient-drift`, `vx-dot-pulse`, `vx-skeleton-pulse`, ...). The boards use `.vx-h`, `.vx-row`, `.vx-composer`, `.vx-scroll`, `.vx-pop` and keyframes `vx-orbit`, `vx-in`; **do not copy those names into the app**, rename to `vxs-`.

9. **Existing app-level restyling of shared components.** `vector-premium.css`, `index.css` and `settings-v2.css` re-skin `button-v2` (9 rules), `menu-v2` (9), `dialog-v2` (30), `tabs-v2` (30), `text-input-v2` (6), `icon-button-v2`, `toast-v2`, `dialog-overlay`, `dropdown-menu` (11 in `index.css`). Impact: if Signature reuses these components, it stacks on those overrides. Fix: replace rather than reuse (section 7). Where Signature must reuse a legacy component for a not-yet-rebuilt screen, the token bridge in 10.4 is the only tool.

10. **The runtime theme style rewrites `color-scheme` on `:root`** (`context.tsx` line 156), and `index.css` sets `html { color-scheme: dark }` (lines 126, 557). No conflict for dark-only Signature. If a light variant of `--vxs-*` is ever drawn, key it on `html[data-shell="signature"][data-color-scheme="light"]`, which the theme code already stamps.

11. **`data-shell` is already used once.** `packages/app/src/features/agents/dialog-host-locally.tsx` line 818 writes `<pre data-slot="host-command" data-shell="powershell">`, styled by `packages/app/src/features/agents/host-locally.css` line 421. SIG names `html[data-shell="signature"]`. Impact: only a loose selector such as `[data-shell]` or `[data-shell="signature"]` without `html` could ever match the wrong thing (a `<pre>` never has value `signature`, so there is no real match today). Fix: always write the selector as `html[data-shell="signature"]`; add a lint-style test that every top-level selector in the Signature CSS starts with it (cheap; a pattern of this kind exists in `packages/app/src/components/session/branch-chip-style.test.ts`, which reads CSS as text).

12. **Portals escape any container.** Kobalte portals menus, tooltips, selects and dialogs to `<body>` (`packages/ui/src/context/dialog.tsx` 133-154; `v2/components/toast-v2.tsx` 13; `select-v2.tsx` 210). Impact: a scope or token set on the shell `<div>` does not reach them. Fix: the attribute and the `--vxs-*` token block live on `<html>`, as SIG 5 says. Component-local legacy-token bridges (10.4) do not apply to portal content; Signature menus and tooltips must only read `--vxs-*`.

13. **Specificity and order between unlayered files are unmanaged.** Impact: relying on "my CSS is imported after premium" breaks when the module graph shifts. Fix: specificity via the `html[data-shell="signature"]` prefix; no reliance on order.

14. **Static CSS ships whether the flag is on or off.** Impact: "old UI is untouched" is only true if no Signature selector can match without the attribute. Fix: all selectors prefixed; no bare `*`, `html`, `body`, `:root`, `button`, `a`, `input` rules in Signature files; zero edits to the three legacy files in the default plan. Optional hard guarantee: load the Signature stylesheet and shell by dynamic `import()` only when the flag is on, so the old bundle's CSS is byte-identical with the flag off (the CSS arrives as a separate chunk; await it before first Signature paint).

15. **Launch screen and phone build are separate.** `packages/app/src/features/launch/launch-screen.css` is inlined into `index.html` at build by `vite.js` (`vector:launch-screen`) and parsed by tests (`launch-inject.test.ts`). The phone build has no shared stylesheet. Signature does not touch either unless the launch glass should change; the owner has not asked.

16. **`prefers-reduced-motion` and the animation settings.** `html[data-vector-animation-speed="off"] *` and `data-vector-reduce-animations` collapse all animation (index.css 316-322, 670-675; important in a layer), so Signature animations are already covered. SIG 5.12 timings are fixed; `--vector-animation-duration` (180/280/110/0 ms) drives only legacy button transitions.

---

## 9. How CSS is scoped today (conventions to follow or avoid)

- **Shared components:** `[data-component="name"]` root, `[data-slot="part"]` children, `[data-variant]`, `[data-size]`, state from Kobalte (`[data-highlighted]`, `[data-checked]`, `[data-expanded]`, `[data-disabled]`, `[data-pressed]`). Native CSS nesting with `&` (for example `menu-v2.css`, `switch-v2.css`).
- **Shell hooks:** `data-vector-*` boolean attributes on JSX elements, targeted from `vector-premium.css` (counts: `agent-launcher` 51, `shell` 36, `review-panel` 26, `codespace` 21, `help-menu` 20, `session-route` 18, `theme` 13 dead, `nav-*`, `session-*`).
- **Feature screens:** BEM-like classes (`.vector-home-*`, `.vector-model-start*`, `.vx-server*`, `.vx-launcher*`, `.settings-v2-*`) and per-feature stylesheets imported by the component.
- **Settings-driven state on `<html>`:** `html[data-vector-density="compact"] ...`, `html[data-vector-glass="false"] ...` (about 30 attributes, section 4.1).
- **Tokens:** read through `var(--name)` in CSS, and in TSX through arbitrary values (`text-[color:var(--vx-text-subtle)]`, `bg-[#1d1d1f]`). Many literals are hard-coded hex in TSX; the sidebar and shell have `#1d1d1f` fallbacks in several places.
- **Tests that read CSS as text** (so a refactor of legacy CSS can break them; do not edit legacy CSS lightly): `packages/app/src/components/session/branch-chip-style.test.ts` (reads `vector-premium.css` and `branch-picker.css`), `packages/app/src/features/background-tasks/computer-dot-style.test.ts` (premium and `background-tasks.css`), `packages/app/src/features/launch/launch-inject.test.ts` (launch CSS and `index.html`), `packages/app/src/theme-preload.test.ts` (the preload script). `packages/app/src/features/computer/brand-guard.test.ts` scans every `.css`, `.ts`, `.tsx` and `.json` under `packages/app/src`, `packages/desktop/src`, `packages/session-ui/src` and `packages/ui/src` and fails if the Hands feature name (`packages/schema/src/hands.ts`) is written outside that file, the i18n files and tests. Signature CSS and TSX must reach that name through `Hands.NAME` or an i18n key injection.

---

## 10. Seams: how to ship BLEND 2.2 tokens, 2.3 type, 2.4 icons and 2.5 recipes with the old UI untouched when the flag is off

### 10.0 Principles

1. One new folder, `packages/ui/src/signature/`, owns tokens, type, icons, recipes and the override block. It is a leaf: nothing in legacy imports it.
2. Every Signature CSS rule is scoped by `html[data-shell="signature"]`. The attribute is set only by the `shell.signature` flag. With the flag off no Signature selector matches and no Signature component renders.
3. Every Signature name is `vxs`: tokens `--vxs-*`, components `data-component="vxs-*"`, classes `.vxs-*`, keyframes `vxs-*`.
4. Wrap Kobalte; replace v1/v2 look; do not restyle legacy.
5. Legacy CSS files are not edited. The few places where Signature must beat legacy go in one reviewed `@layer base` block (10.3).
6. Values come from the spec tables, literal for literal. If a board uses a value the token table does not have, add a token named by role (as BLEND 2.2 does under "New blend tokens"), do not inline it.

### 10.1 Tokens (BLEND 2.2, SIG 5.1-5.12)

- File: `packages/ui/src/signature/tokens.css`.
- Shape: `html[data-shell="signature"] { --vxs-main: #161519; --vxs-sidebar: #201F24; ... }`, dark values only (BLEND "Dark theme only on the new boards"). Include the 32-row main table and the 30-odd "New blend tokens" rows exactly as named in BLEND 2.2, plus SIG's remaining names (`--vxs-sidebar-tint-vibrancy`, `--vxs-sidebar-tint-mica`, `--vxs-live-fill`, `--vxs-live-border`, `--vxs-gradient-line`, `--vxs-connector`, `--vxs-ease`, `--vxs-ease-exit`). Add the light block under `html[data-shell="signature"][data-color-scheme="light"]` only if a board draws it (none does).
- Layer: unlayered is fine (unique names, no conflict). `@layer theme` is also fine and keeps the repo convention for tokens; pick one and say so in the file header.
- Do not register in `packages/ui/src/theme/themes/*.json` or `v2Overrides`: that file set is 36 themes and the theme code is the one thing that rewrites `:root`. Static CSS is the right home for a design token layer that must not change per theme.
- Radii, heights and spacing: keep as literal px inside recipe CSS (BLEND 2.5 lists them per recipe; SIG 5.3-5.5 lists the scale). Inventing a naming scheme the boards lack is more risk than gain. Motion is the exception: define `--vxs-ease`, `--vxs-ease-exit` and the durations from SIG 5.12 (100/160/120/140/180 ms) as tokens.
- Legacy-token bridge (optional, for screens not yet rebuilt): see 10.4.
- Optional Tailwind exposure: a hand-written `@theme inline { --color-vxs-raised: var(--vxs-raised); ... }` file imported next to the Tailwind imports would give `bg-vxs-raised`. It must be a new file; `packages/ui/src/styles/tailwind/colors.css` is generated and must not be edited. Skip it unless builders ask; `bg-(--vxs-raised)` already works.

### 10.2 Type (BLEND 2.3, SIG 5.8) and icons (BLEND 2.4)

Type, file `packages/ui/src/signature/type.css`:
- Stacks as tokens: `--vxs-font-ui: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif`; `--vxs-font-mono: "SF Mono", ui-monospace, "Cascadia Code", Menlo, Consolas, monospace`; `--vxs-font-display: "Geist Variable", Geist, var(--vxs-font-ui)` (the bundled family is "Geist Variable", 5.1). Do not inherit `--font-family-sans`, which Settings can rewrite, and do not rely on `--vx-workspace-font`, which lacks "Segoe UI Variable Text" and is `!important` only on the old shell root.
- Roles as `font` shorthand tokens, one per row of BLEND 2.3 plus the SIG 5.8 rows BLEND 2.3 does not list (transcript heading 16/24 600, empty-state composer 15/22, headline Geist 24/30 600 with -0.015em): `--vxs-type-title: 500 13px/18px var(--vxs-font-ui)` and so on. Recipes then write `font: var(--vxs-type-title)`. Meta also needs `font-variant-numeric: tabular-nums; letter-spacing: 0.01em` (BLEND 2.3 "Meta, counts, kbd"). Section labels are sentence case, never uppercase.
- Each recipe's root sets `font-family` itself (do not depend on inheritance from a shell root that carries a legacy `!important` font).
- Antialiasing is already global (5.1). The headline's font file ships already; no new `@font-face` and no CDN.
- Provide `.vxs-type-*` helper classes only if builders want them; the `font` token is enough.

Icons, files `packages/ui/src/signature/icon.tsx` and `icons.ts`:
- New component, not an extension of the v1 or v2 `Icon`. Reasons: the sprite pattern bakes caps and joins into the path (section 6) and inserts a third global `<svg>` into `<body>`; BLEND 2.4 needs round caps, per-icon stroke widths (1.25, 1.3, 1.4, 1.5, 1.75, 2) and per-icon size (10 to 16). SIG 5.9 does say "extend `ui/src/v2/components/icon.tsx`"; the build-split wording (app map section 4/5) and BLEND 2.4 ("today's path, drawn at the blend size and stroke") are better served by a separate map, so the architect should confirm this one deviation.
- Shape: a typed object `{ name: { viewBox, stroke?: number, body: JSX or string, fill?: "currentColor" } }` with names exactly as BLEND 2.4 (`task`, `review`, `review-active`, `terminal`, `session-branch`, `chevron-down`, `outline-dots`, `generic-provider`, `mic`, `paperclip`, `arrow-up`, `stop`, `circle-ban`, `warning`, `help`, `gear`, `window`, `lock`, `vectorscope`, `globe`, `crosshair`, `camera`, `device-*`, `rotate`, `expand`, `collapse`, `external`, `sidebar-toggle`) plus SIG 5.9 names (`compose`, `automation`, `hands-task`, `workflow`, `live`, `host-*`, `mode-agent`, `mode-editor`, `branch`, `pin`, `archive`, `shield-alert`) and the status glyphs (`orbit`, `diamond`, `check-ring`, `x-ring`, `dash-ring`, `pause-bars`, `square-stop`) copied from Main lines 213-217. Also `dashboard`, `runs` (today's sidebar paths) and `deploy` per the app map; **`deploy` is retired**: the owner deleted the deploy console, so there is no Deploy row and no `deploy` glyph.
- Render inline: `<svg viewBox width height fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width={...} aria-hidden>` per use. No `<use>` sprite, no `document.body` insertion, nothing global. About 50 icons at a few hundred bytes each is cheap.
- API: `<VxsIcon name size? />` with size defaults from the table; colour comes from `currentColor`, which recipes set to `--vxs-icon`, `--vxs-text` and so on.
- Unknown name: fail loudly in development (throw or `console.error`), unlike v2 `Icon` which silently draws `plus`.
- Status glyph animations (`orbit` 1.6 s linear) use `@keyframes vxs-orbit` and honour `html[data-vector-animation-speed="off"]` automatically (risk 16).
- No provider, brand or file-type icons: BLEND "Rules that apply to every artboard".

### 10.3 Recipes (BLEND 2.5), the override block, and where files go

Files (all new), under `packages/ui/src/signature/`:

```
index.css        the single entry: @import tokens.css, type.css, bridge.css, base-overrides.css, recipes/*.css
tokens.css       10.1
type.css         10.2
icon.tsx, icons.ts   10.2
recipes/         icon-button, chip, badge, button, menu, tooltip, card, switch, segmented, text-field, dialog-scrim
                 each .tsx imports nothing global; its .css is imported by index.css, not by the .tsx
base-overrides.css   @layer base { ... !important ... }   the only place Signature fights legacy
bridge.css       optional legacy-token bridge (10.4)
```

Hooks and exports:
- `packages/ui/package.json` exports are pattern maps (lines 20-44). Add `"./signature/*.css": "./src/signature/*.css"`, `"./signature/styles": "./src/signature/index.css"` and `"./signature/*": "./src/signature/*.tsx"` (this is the one cross-package edit; it adds exports, changes nothing existing).
- Import the stylesheet once, in `packages/app/src/app.tsx` after line 3: `import "@vectordevai/ui/signature/styles"`. If the architect wants the stronger guarantee in risk 14, replace that with a dynamic `import()` inside the flag-on shell module.
- Importing the CSS from the `.tsx` (the v2 habit) is avoided on purpose: a Signature component rendered in a test or story would otherwise pull CSS in at module load even with the flag off, and unlayered import order stays unmanaged.

Recipe CSS rules:
1. Selector shape: `html[data-shell="signature"] { [data-component="vxs-button"] { ... } }` (native nesting is already used across the repo) or the flat form. Specificity (0,2,1) beats every legacy global element rule in risk 5 without `!important`.
2. Variants by data attributes (`data-kind`, `data-size`, `data-active`, `data-open`), never by Tailwind utilities on the recipe.
3. State and focus tokens exactly as SIG 5.11: icon buttons, chips and segments `outline: 2px solid var(--vxs-focus); outline-offset: 2px`; rows and pills `box-shadow: inset 0 0 0 2px color-mix(in srgb, var(--vxs-focus) 85%, transparent)` with `outline: none`; composer border `--vxs-focus` at 45%.
4. Transitions explicit per recipe (hover 100 ms in, 160 ms out per SIG 5.12). Do not rely on, and do not inherit, `vector-premium.css` line 207.
5. Hit areas: BLEND 2.5 icon buttons are 24 or 28; the 24 px visual with a larger hit area is SCREENS 1.8. Do not add `min-height`; the optional `data-vector-larger-targets` legacy accessibility setting is the one place that would force 42 px (risk 5); decide with the architect whether Signature honours it (recommended: yes, through the base block, for Signature buttons only).
6. Component code: props in, strings in. Recipes in `packages/ui` take `label`, `aria-label` and similar as props from the app (callers use `language.t(...)`), because `packages/ui` has its own small i18n (section 11).

`base-overrides.css` (the whole list of things Signature is allowed to defeat):
```
@layer base {
  html[data-shell="signature"] [data-component^="vxs-"]:focus-visible { outline: ...!important; outline-offset: ...!important }
  html[data-shell="signature"] [data-component^="vxs-"][data-focus-ring="inset"]:focus-visible { outline: none !important; box-shadow: ... !important }
  html[data-shell="signature"] { --vector-workspace-bg: var(--vxs-main) !important; --vector-sidebar-bg: var(--vxs-sidebar) !important; --vector-chat-bg: var(--vxs-main) !important }
  html[data-shell="signature"] [data-component="dialog-overlay"] { background: <scrim> !important }   /* shared overlay element */
}
```
That is all. A rule in `@layer base` with `!important` beats `!important` in `components` and in unlayered CSS (risk 5). Anything longer than a screen means a recipe is reusing a legacy hook; fix the recipe instead.

### 10.4 Legacy-token bridge for screens not yet rebuilt

When a Signature screen must still render a legacy piece (markdown, diffs, tool output, file viewer, a Settings page that has not been rebuilt), do not restyle it. Re-point its tokens on the Signature container, never on `html`:

```
html[data-shell="signature"] [data-component="vxs-stage"] {
  --text-strong: var(--vxs-text); --text-base: var(--vxs-text-2); --text-weak: var(--vxs-text-3);
  --surface-base: ...; --border-weak-base: var(--vxs-hairline); --v2-background-bg-base: var(--vxs-main); ...
}
```
Why this is safe: a custom property declared on an element beats the value inherited from `<html>`, whatever layer the `<html>` declaration (the runtime theme style) is in (section 2.3, point 4). Custom properties also cross the shadow boundary of `<diffs-container>` (`packages/ui/src/custom-elements.d.ts`, `packages/session-ui/src/pierre/index.ts`), so the Changes diff and file viewer follow the bridge. The Changes screen itself stays as today (BLEND 5), so it needs no bridge. The bridge does not reach portals (risk 12).

Keep the bridge list short and derived from BLEND 5.3 ("Panel tokens (today's, verbatim)") where today's value is intended.

### 10.5 What this plan leaves alone, and what would need a legacy edit

Left alone: `index.css`, `vector-premium.css`, `product-suite.css`, every v1 and v2 component and stylesheet, the theme provider and theme JSON, `settings.tsx` except one added attribute line, the launch screen, the phone build, and all tests.

Where a legacy edit may become unavoidable (each is a small `:not(...)` exclusion or a rename, no visual change with the flag off; ask the owner of that file first, per the app map's one-writer rule):
- The legacy `[data-component="prompt-input"]` 15 px / 1.58 `!important` rule (`index.css` 218-224), if the Signature composer must reuse today's textarea component with that attribute. Alternative with no legacy edit: give the Signature textarea a different `data-component`.
- Any other legacy hook from risk 4 that a Signature screen has to host unchanged.
- `vector-premium.css` 207-223 or `index.css` 277-280 / 762-765 are **not** edit candidates; the `base` block handles them.

### 10.6 The flag attribute

- Contract: `document.documentElement.dataset.shell = "signature"` when `shell.signature` is on; remove the attribute when off. The architect decides where the flag is stored; no flag store exists in `packages/app/src` today for it (searched for `shell.signature` and `data-shell`).
- Where: a small effect beside `VectorThemeSync` (`packages/app/src/app.tsx` lines 836-838), or inside the `settings.tsx` effect at lines 350-405, with `onCleanup` removing it.
- Pre-paint: the flag will be stored through `persisted(...)` (`packages/app/src/utils/persist.ts`, async Electron store `vector.global.dat`), which the preload script cannot read synchronously. Mirror it to `localStorage` (as `settings.tsx` line 405 does for `vector.element`) and have `packages/app/public/vector-theme-preload.js` set the attribute before first paint, so tokens exist on the first frame and the old chrome never flashes. The preload is inlined and hashed at build, so editing it is safe for the CSP; `theme-preload.test.ts` pins it, so keep its existing behaviour.
- Without a pre-paint mirror the first frame draws legacy, then Signature; acceptable for development, not for release.

### 10.7 Checks for reviewers (no tests needed to run these)

1. Every top-level selector in `packages/ui/src/signature/**/*.css` starts with `html[data-shell="signature"]`, except inside the single `@layer base` block, where each also starts with it.
2. No bare `*`, `html`, `body`, `:root`, `button`, `a`, `input`, `textarea` or `[role]` rule in Signature CSS.
3. No `data-component`, `data-slot`, `data-action` or class that appears in sections 8 (risk 4 and 8) or 9.
4. Zero changes under `packages/app/src/*.css`, `packages/ui/src/components`, `packages/ui/src/v2`, `packages/ui/src/theme`.
5. No `--vxs-*` read by any legacy file; no legacy token re-pointed on `html`.
6. No `rem`, no Tailwind spacing scale (`p-4`, `gap-2`) and no Tailwind palette class in Signature files; px or `--vxs-*` only.
7. No CDN font, no web font link, no brand mark, no other product's name, no email address, no mention of the project Vector was forked from.
8. Brand guard: the Hands feature name reaches Signature files only via `Hands.NAME` or i18n.

---

## 11. i18n: how strings are added

Where strings live:
- App strings: `packages/app/src/i18n/en.ts` (1,721 lines): `export const dict = { "key.name": "text", ... }`. Flat dotted keys, grouped by prefix. Today's prefixes: `computer.` 281, `settings.` 192, `session.` 124, `backgroundTasks.` 103, `dialog.` 93, `prompt.` 79, `command.` 79, `provider.` 72, `wsl.` 68, `common.` 49, `sound.` 46, `error.` 42, `context.` 39, `workspace.` 25, `debugBar.` 21, `toast.` 20, `project.` 18, `model.` 18, `home.` 17, `sidebar.` 14, then smaller ones (`terminal.`, `notification.`, `status.`, `mcp.`, `browser.`, `app.`, `palette.`, ...). Pick a prefix that names the surface; a short, new prefix such as `vxs.` for chrome that has no existing home (header, chips, Panels, More) and the existing prefix for screens that already have one (`settings.`, `session.`, `sidebar.`).
- Interpolation: `{{name}}` placeholders (`"MCP server \"{{name}}\" failed..."`). Resolved by `@solid-primitives/i18n` `resolveTemplate` in `packages/app/src/context/language.tsx` line 200-202.
- Plurals: manual. Two keys (`.one`, `.other`) and the caller picks, for example `packages/app/src/components/prompt-input/submit.ts` line 881 (`left === 1 ? "...title.one" : "...title.other"`). There is no ICU plural support.
- Using a string: `const language = useLanguage(); language.t("key.name", { name })` (`packages/app/src/context/language.tsx`). The key type is `keyof Dictionary`, built from `en.ts` plus `packages/ui/src/i18n/en.ts`, so a missing key is a type error.
- Other locales (17 of them: ar, br, bs, da, de, es, fr, ja, ko, no, pl, ru, th, tr, uk, zh, zht): one file each, `export const dict = { ... } satisfies Partial<Record<Keys, string>>`. Partial on purpose: `zh.ts` has 923 lines against English's 1,721. Missing keys fall back to English because the loaded dictionary is `{...base, ...locale}` (`language.tsx` lines 103-107 and 133-137). The only parity test (`packages/app/src/i18n/parity.test.ts`) checks two unrelated keys. So: **add each new string to `en.ts` only**; translation can follow and is optional.
- Locale selection: follows the computer's language (`detectLocale`, `language.tsx` 167-179); no picker. No `dir="rtl"` is set anywhere, so recipes need no RTL support today.
- Strings inside `packages/ui` or `packages/session-ui`: those packages cannot import the app dictionary. They use `useI18n()` from `packages/ui/src/context/i18n.tsx` with keys in `packages/ui/src/i18n/en.ts` (296 lines, prefix `ui.`, for example `ui.sessionReviewV2.filterFiles`), bridged by `UiI18nBridge` in `packages/app/src/app.tsx` lines 200-203. Outside a provider (stories) it falls back to English. **Signature recipes should take all text as props** (labels, `aria-label`, tooltips), and the app passes `language.t(...)` results, which keeps `packages/ui` free of Signature copy. Only copy that must live inside a `packages/session-ui` component (transcript rows) goes into `packages/ui/src/i18n/en.ts` with a `ui.` key.
- Guards: `packages/app/src/i18n/en.test.ts` and `free-models-copy.test.ts` pin specific copy (for example the free-model strings say "repository", never "project", and every `freeModels.*` key must be used somewhere in source). A new string family may want a similar "no unused keys" test, but none is required. The brand guard (section 9) requires the Hands name to be injected, not typed.
- Copy rules for the redesign (from the specs): short plain sentence case, no "team" in visible copy (app map D6), Codium as percentages only, no email addresses, no other product names, never the name of the fork's upstream.

---

## 12. Decisions and open points for the architect

1. **Icons: separate component or extend v2 `Icon`?** SIG 5.9 says extend `packages/ui/src/v2/components/icon.tsx`. This map recommends a separate inline-SVG component (10.2) because the v2 sprite cannot carry round caps or per-icon stroke widths and adds a global DOM node. Confirm.
2. **UI scale.** Signature in px ignores the Settings › General UI-scale slider (rem only). Electron already has window zoom (`packages/desktop/src/main/windows.ts` `wireZoom`). Recommended: ignore, state it in the Signature notes. Alternative: multiply selected sizes by `--vector-ui-scale`.
3. **Larger click targets.** The legacy accessibility toggle forces `min-height: 42px` on all buttons. Recommended: Signature honours it for its own buttons through the `base` block.
4. **Dynamic import of Signature CSS and shell** for a byte-identical flag-off bundle (risk 14), versus a static import (simpler, smaller risk window). Recommended: static import now, dynamic if the architect wants a hard guarantee before release.
5. **`html` background under Signature.** The `base` block retargets `--vector-workspace-bg` (risk 3). If native vibrancy is added, that value becomes transparent in the sidebar area and `windows.ts` needs the matching window option (shell lane).
6. **Token cleanup debt, not part of the build:** the premium and index `--v2-*` re-skin blocks appear dead (4.3); the light branches (4.2) are dead; v1 and v2 `switch`, `tag`, `icon`, `icon-button`, `dialog-overlay` collide (risk 8). Record them; do not fix them during the redesign.
7. **Verify before building on this map (DevTools, dev build):** (a) the effective values of `--v2-background-bg-deep` and `--surface-base` on `<html>` (section 4.3); (b) that `html[data-vector-focus-indicators="true"]` is present and its `!important` outline wins on a focused button (risk 5); (c) that an `!important` rule in `@layer base` beats the `components` one on a test element.
