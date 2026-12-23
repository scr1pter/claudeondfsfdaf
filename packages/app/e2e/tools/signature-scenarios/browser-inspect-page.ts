// The page and the run of the Browser C board (Browser-C.dc.html 896-930 and 1793-1826): the site's Codium page, laid
// out by its own width as the board computes it, so the same page is a phone's, a tablet's and a desktop's. It stands
// in for the native view in Inspect's scenario.

const PLANS = ["Plus", "Pro", "Max", "Ultra"]
const badge = (where: string) => `<span class="badge ${where}">Most popular</span>`
const line = (width: string) => `<span class="line" style="width:${width}"></span>`

/** `driving` shows where Vector's pointer is. */
export const inspectPage = (driving: boolean) =>
  `<div class="codium-page"><style>
.codium-page { position: absolute; inset: 0; overflow: clip; container-type: inline-size; background: #0F0E13; color: #ECEBEF; font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', system-ui, sans-serif; -webkit-font-smoothing: antialiased }
.codium-page * { box-sizing: border-box }
.codium-page .nav { height: 48px; display: flex; align-items: center; gap: 16px; padding: 0 40px; border-bottom: 1px solid rgba(255,255,255,0.06); font-size: 12px; line-height: 16px; color: #A9A7B0 }
.codium-page .nav b { font-size: 14px; line-height: 18px; font-weight: 600; letter-spacing: -0.01em; color: #ECEBEF }
.codium-page .hero { padding: 28px 40px 20px }
.codium-page .hero div { margin-top: 8px; font-size: 14px; line-height: 22px; color: #A9A7B0 }
.codium-page .hero h1 { margin: 0; font-size: 32px; line-height: 38px; font-weight: 600; letter-spacing: -0.015em; color: #ECEBEF }
.codium-page .cards { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; padding: 0 40px 16px }
.codium-page .plan-card { position: relative; height: 186px; padding: 16px; border-radius: 12px; border: 1px solid rgba(255,255,255,0.08); background: rgba(255,255,255,0.03); display: flex; flex-direction: column }
.codium-page .name { display: flex; align-items: center; gap: 8px; min-height: 22px; font-size: 16px; line-height: 22px; font-weight: 600 }
.codium-page .badge { height: 20px; display: inline-flex; align-items: center; padding: 0 8px; border-radius: 10px; background: rgba(146,116,236,0.18); font-size: 11px; line-height: 14px; font-weight: 500; color: #C9B8FA; white-space: nowrap }
.codium-page .badge.above { display: none; align-self: flex-start; margin-bottom: 6px }
.codium-page .lines { margin-top: 14px; display: flex; flex-direction: column; gap: 10px }
.codium-page .line { display: block; height: 8px; border-radius: 4px; background: rgba(255,255,255,0.08) }
.codium-page .choose { margin-top: auto; align-self: flex-start; height: 28px; display: inline-flex; align-items: center; padding: 0 12px; border-radius: 7px; background: #ECEBEF; font-size: 12px; line-height: 16px; font-weight: 600; color: #161519; white-space: nowrap }
.codium-page .pointer { position: absolute; z-index: 2; --z: var(--zoom, 1); left: calc(51px + (round(68px * var(--z), 1px) - 68px * var(--z)) / var(--z)); top: calc(29px + (round(384px * var(--z), 1px) - 384px * var(--z)) / var(--z)); width: 14px; height: 14px; transform: scale(calc(1 / var(--zoom, 1))); transform-origin: 0 0 }
.codium-page .pointer span { position: absolute; left: 12px; top: 14px; padding: 1px 4px; border-radius: 4px; background: #7C5CE6; color: #FFFFFF; font-size: 10px; line-height: 12px; font-weight: 600; white-space: nowrap }
@container (max-width: 999px) {
  .codium-page .nav, .codium-page .hero { padding-left: 24px; padding-right: 24px }
  .codium-page .hero h1 { font-size: 28px; line-height: 34px }
  .codium-page .cards { grid-template-columns: repeat(2, minmax(0, 1fr)); padding: 0 24px 16px }
}
@container (max-width: 599px) {
  .codium-page .nav { gap: 12px }
  .codium-page .nav, .codium-page .hero { padding-left: 16px; padding-right: 16px }
  .codium-page .hero h1 { font-size: 24px; line-height: 30px }
  .codium-page .cards { grid-template-columns: minmax(0, 1fr); padding: 0 16px 16px }
  .codium-page .plan-card.pro { height: 212px }
  .codium-page .badge.above { display: inline-flex }
  .codium-page .badge.beside { display: none }
}
</style>
<div class="nav"><b>Vector</b><div style="flex:1"></div><div>Docs</div><div>Models</div><div style="color:#ECEBEF">Codium</div><div>Download</div></div>
<div class="hero"><h1>Vector Codium</h1><div>Coding models included in one plan.</div></div>
<div class="cards">${PLANS.map(
    (name) =>
      `<div class="plan-card ${name.toLowerCase()}" data-label="div.plan-card">${name === "Pro" ? badge("above") : ""}<div class="name"><span>${name}</span>${name === "Pro" ? badge("beside") : ""}</div><div class="lines">${line("80%")}${line("64%")}${line("72%")}</div><span class="choose">Choose ${name}</span>${
        name === "Pro" && driving
          ? `<span class="pointer" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 14 14" style="display:block"><path d="M1.6 1.2v10.4l2.9-2.8 1.9 4 1.9-.9-1.9-3.9h4z" fill="#A58CF2" stroke="#FFFFFF" stroke-width="1.2" stroke-linejoin="round"></path></svg><span>Vector</span></span>`
          : ""
      }</div>`,
  ).join("")}</div></div>`

const at = "2026-12-23T12:41:00.000Z"
const request = (id: string, path: string, type: string, status: number, durationMs: number, kb?: number) => ({
  id,
  method: "GET",
  url: `http://localhost:4321${path}`,
  type,
  status,
  at,
  durationMs,
  ...(kb ? { bytes: kb * 1024 } : {}),
})

/** What the desktop read of that page. */
export const inspectLogs = {
  url: "http://localhost:4321/codium",
  console: [
    {
      id: "c1",
      level: "error",
      message: "Uncaught TypeError: Cannot read properties of undefined (reading 'label')",
      location: "http://localhost:4321/src/components/plan-card.ts:41",
    },
    {
      id: "c2",
      level: "error",
      message: "Failed to load resource: the server responded with a status of 404 (Not Found) /og/codium.png",
      location: "http://localhost:4321/codium:1",
    },
    {
      id: "c3",
      level: "warn",
      message: "Image without width and height shifts layout: hero.webp",
      location: "http://localhost:4321/codium:88",
    },
    { id: "c4", level: "info", message: "[vector] preview attached · localhost:4321" },
  ],
  requests: [
    // The page before this one, whose requests the desktop still has.
    request("n0", "/old", "mainFrame", 200, 30, 12),
    request("n1", "/codium", "mainFrame", 200, 42, 18),
    request("n2", "/_assets/codium.css", "stylesheet", 200, 11, 9),
    request("n3", "/og/codium.png", "image", 404, 6),
    request("n4", "/api/plans", "xhr", 200, 23, 2),
  ],
}

/** What the dev server's terminal printed, as a terminal prints it. */
export const serverOutput = [
  "\u001b[32mready\u001b[39m in 412 ms · \u001b[36mhttp://localhost:4321\u001b[39m",
  "watching for file changes",
  "\u001b[2m12:41:03\u001b[22m update src/components/plan-card.ts",
  "\u001b[2m12:41:04\u001b[22m page reload /codium",
  "",
].join("\r\n")
