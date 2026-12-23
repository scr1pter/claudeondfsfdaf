// The docs page of the Browser B board (Browser-B.dc.html 578-684), as wide as the stage: the board's own drawing, which
// stands in for the native view in the full view's scenario.

/** Where the run is on it: what has been typed into its search field, and who is typing. */
export type StagePage = { typed: boolean; caret: boolean; driving: boolean }

export const stagePage = (at: StagePage) =>
  `<style>.stage-page, .stage-page * { box-sizing: content-box }</style><div class="stage-page"><div style="position: absolute; inset: 0; background: #121115; color: #ECEBEF; font-size: 13px; line-height: 20px">
<div style="height: 49px; display: flex; align-items: center; gap: 24px; padding: 0 20px; box-sizing: border-box; border-bottom: 1px solid rgba(255,255,255,0.06)"><span style="display: inline-flex; align-items: center; gap: 8px; font-size: 14px; line-height: 18px; font-weight: 600; color: #ECEBEF"><span aria-hidden="true" style="width: 20px; height: 20px; border-radius: 6px; background: rgba(255,255,255,0.08); display: grid; place-items: center"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="2.5"></rect><path d="M10 3.5V7M14 3.5V7M10 17v3.5M14 17v3.5M3.5 10H7M3.5 14H7M17 10h3.5M17 14h3.5"></path></svg></span>Vector</span><span style="display: inline-flex; align-items: center; gap: 20px; font-size: 12px; line-height: 16px; color: #A9A7B0"><span style="color: #ECEBEF">Docs</span><span>Models</span><span>Codium</span></span><span style="flex: 1"></span><span style="font-size: 12px; line-height: 16px; color: #A9A7B0">Changelog</span><span style="height: 26px; display: inline-flex; align-items: center; padding: 0 12px; border-radius: 7px; background: #ECEBEF; font-size: 12px; line-height: 16px; font-weight: 600; color: #161519">Download</span></div>
<div style="position: absolute; left: 0; right: 0; top: 49px; bottom: 0; display: flex">
<div style="position: relative; flex: none; width: 200px; box-sizing: border-box; padding: 14px 12px 0; border-right: 1px solid rgba(255,255,255,0.06)">
<div style="position: relative; z-index: 3">
<div style="height: 28px; display: flex; align-items: center; gap: 6px; padding: 0 6px 0 8px; box-sizing: border-box; border-radius: 7px; border: 1px solid rgba(255,255,255,0.10); background: rgba(255,255,255,0.03); outline: ${at.driving ? "1.5px solid #A58CF2" : "0 solid transparent"}; outline-offset: 2px; font-size: 12px; line-height: 16px"><span style="display: grid; place-items: center; flex: none; color: #95929C"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6"></circle><path d="M15 15l5 5"></path></svg></span>${at.typed ? `<span style="flex: none; white-space: nowrap; color: #ECEBEF">site permissions</span>` : ""}${at.caret ? `<span aria-hidden="true" class="vx-blink" style="flex: none; width: 1px; height: 14px; margin-left: -5px; background: #ECEBEF"></span>` : ""}${!at.typed ? `<span style="flex: none; white-space: nowrap; color: #95929C">Search docs</span>` : ""}<span style="flex: 1"></span><span aria-hidden="true" style="flex: none; min-width: 16px; height: 16px; display: grid; place-items: center; box-sizing: border-box; border-radius: 4px; border: 1px solid rgba(255,255,255,0.10); font-size: 10px; line-height: 14px; color: #95929C">/</span></div>${at.typed ? `<div style="position: absolute; z-index: 1; left: 0; top: 34px; width: 292px; box-sizing: border-box; padding: 4px; border-radius: 8px; background: #1C1B21; border: 1px solid rgba(255,255,255,0.10); box-shadow: 0 12px 28px rgba(0,0,0,0.45)">
<div style="padding: 4px 8px 2px; font-size: 11px; line-height: 14px; font-weight: 500; color: #95929C">3 results</div>
<div style="padding: 5px 8px; border-radius: 6px; background: rgba(255,255,255,0.06)">
<div style="font-size: 12px; line-height: 16px; color: #ECEBEF">Site permissions</div>
<div style="font-size: 11px; line-height: 14px; color: #A9A7B0">Browser › Site permissions</div></div>
<div style="padding: 5px 8px; border-radius: 6px">
<div style="font-size: 12px; line-height: 16px; color: #ECEBEF">Allow always remembers a site</div>
<div style="font-size: 11px; line-height: 14px; color: #A9A7B0">Browser › Site permissions</div></div>
<div style="padding: 5px 8px; border-radius: 6px">
<div style="font-size: 12px; line-height: 16px; color: #ECEBEF">Local servers never ask</div>
<div style="font-size: 11px; line-height: 14px; color: #A9A7B0">Browser › Local servers</div></div></div>` : ""}${at.driving ? `<span aria-hidden="true" style="position: absolute; z-index: 2; left: -1px; top: -21px; height: 16px; display: inline-flex; align-items: center; padding: 1px 5px; box-sizing: border-box; border-radius: 4px; background: #7C5CE6; font-size: 10px; line-height: 12px; font-weight: 600; color: #FFFFFF; pointer-events: none">Typing</span><span aria-hidden="true" style="position: absolute; z-index: 2; left: 117px; top: 12px; width: 14px; height: 14px; pointer-events: none"><svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M1.5 1.2 12 6.4l-4.4 1.3L5.6 12z" fill="#A58CF2" stroke="#FFFFFF" stroke-width="1.2" stroke-linejoin="round"></path></svg><span style="position: absolute; left: 12px; top: 14px; padding: 1px 4px; border-radius: 4px; background: #7C5CE6; font-size: 10px; line-height: 12px; font-weight: 600; color: #FFFFFF; white-space: nowrap">Vector</span></span>` : ""}</div>
<div style="margin-top: 18px; display: flex; flex-direction: column; gap: 2px; font-size: 13px; line-height: 20px; color: #A9A7B0">
<div style="padding: 4px 10px">Getting started</div>
<div style="padding: 4px 10px">Agents</div>
<div style="position: relative; padding: 4px 10px; border-radius: 6px; background: rgba(255,255,255,0.04); color: #ECEBEF"><span aria-hidden="true" style="position: absolute; left: 0; top: 6px; bottom: 6px; width: 2px; border-radius: 1px; background: #9274EC"></span>Browser</div>
<div style="padding: 2px 10px 2px 22px; font-size: 12px; line-height: 18px; color: #95929C">Overview</div>
<div style="padding: 2px 10px 2px 22px; font-size: 12px; line-height: 18px; color: #95929C">Site permissions</div>
<div style="padding: 2px 10px 2px 22px; font-size: 12px; line-height: 18px; color: #95929C">Local servers</div>
<div style="padding: 2px 10px 2px 22px; font-size: 12px; line-height: 18px; color: #95929C">Privacy</div>
<div style="padding: 4px 10px">Vectorscope</div>
<div style="padding: 4px 10px">Codium</div></div></div>
<div style="position: relative; flex: 1; min-width: 0; padding: 26px 40px 0 48px; box-sizing: border-box">
<div style="max-width: 620px">
<div style="font-size: 12px; line-height: 16px; color: #95929C">Docs <span aria-hidden="true">/</span> Browser</div>
<div style="margin-top: 8px; font-size: 24px; line-height: 30px; font-weight: 600; letter-spacing: -0.01em; color: #ECEBEF">Browser</div>
<div aria-hidden="true" style="margin-top: 16px; width: 96%; height: 8px; border-radius: 4px; background: rgba(255,255,255,0.08)"></div>
<div aria-hidden="true" style="margin-top: 14px; width: 91%; height: 8px; border-radius: 4px; background: rgba(255,255,255,0.08)"></div>
<div aria-hidden="true" style="margin-top: 14px; width: 58%; height: 8px; border-radius: 4px; background: rgba(255,255,255,0.08)"></div>
<div aria-hidden="true" style="margin-top: 18px; padding: 12px 14px; border-radius: 10px; border: 1px solid rgba(255,255,255,0.08); background: rgba(255,255,255,0.02)">
<div style="width: 84%; height: 8px; border-radius: 4px; background: rgba(255,255,255,0.08)"></div>
<div style="margin-top: 10px; width: 52%; height: 8px; border-radius: 4px; background: rgba(255,255,255,0.08)"></div></div>
<div style="position: relative; margin-top: 26px">
<div style="font-size: 16px; line-height: 24px; font-weight: 600; color: #ECEBEF">Site permissions</div></div>
<div aria-hidden="true" style="margin-top: 14px; width: 94%; height: 8px; border-radius: 4px; background: rgba(255,255,255,0.08)"></div>
<div aria-hidden="true" style="margin-top: 14px; width: 72%; height: 8px; border-radius: 4px; background: rgba(255,255,255,0.08)"></div>
<div style="position: relative; margin-top: 14px">
<div style="border-radius: 8px; border: 1px solid rgba(255,255,255,0.08); overflow: hidden">
<div style="height: 32px; display: flex; align-items: center; padding: 0 14px; background: rgba(255,255,255,0.03); font-size: 11px; line-height: 14px; font-weight: 600; color: #95929C"><span style="width: 34%">Setting</span><span>What Vector can do</span></div>
<div style="height: 33px; display: flex; align-items: center; padding: 0 14px; border-top: 1px solid rgba(255,255,255,0.06)"><span style="width: 34%; font-size: 12px; line-height: 16px; color: #ECEBEF">Use and click</span><span aria-hidden="true" style="width: 52%; height: 8px; border-radius: 4px; background: rgba(255,255,255,0.08)"></span></div>
<div style="height: 33px; display: flex; align-items: center; padding: 0 14px; border-top: 1px solid rgba(255,255,255,0.06)"><span style="width: 34%; font-size: 12px; line-height: 16px; color: #ECEBEF">Read only</span><span aria-hidden="true" style="width: 40%; height: 8px; border-radius: 4px; background: rgba(255,255,255,0.08)"></span></div>
<div style="height: 33px; display: flex; align-items: center; padding: 0 14px; border-top: 1px solid rgba(255,255,255,0.06)"><span style="width: 34%; font-size: 12px; line-height: 16px; color: #ECEBEF">Blocked</span><span aria-hidden="true" style="width: 30%; height: 8px; border-radius: 4px; background: rgba(255,255,255,0.08)"></span></div></div></div>
<div style="margin-top: 26px; font-size: 16px; line-height: 24px; font-weight: 600; color: #ECEBEF">Local servers</div>
<div aria-hidden="true" style="margin-top: 14px; width: 92%; height: 8px; border-radius: 4px; background: rgba(255,255,255,0.08)"></div>
<div aria-hidden="true" style="margin-top: 14px; width: 86%; height: 8px; border-radius: 4px; background: rgba(255,255,255,0.08)"></div>
<div aria-hidden="true" style="margin-top: 14px; width: 44%; height: 8px; border-radius: 4px; background: rgba(255,255,255,0.08)"></div></div>
<div class="vx-toc" style="position: absolute; top: 26px; right: 28px; width: 160px">
<div style="font-size: 11px; line-height: 14px; font-weight: 600; color: #95929C">On this page</div>
<div style="margin-top: 8px; display: flex; flex-direction: column; gap: 6px; font-size: 12px; line-height: 16px; color: #A9A7B0"><span style="color: #ECEBEF">Overview</span><span>Site permissions</span><span>Local servers</span><span>Privacy</span></div></div></div></div></div></div>`.replaceAll("\n", "")
