// What the owner decided after the boards were drawn (docs/vector/design/signature/PLAN.md on the redesign branch). The boards
// are not redrawn, so the site changes them on the way in, as the app does when it is built from them:
//
// - On-call and the iOS Simulator come after the release. Artifacts is the fourth row of the sidebar, without a count,
//   and nothing opens a simulator.
// - A new session asks "What should we build?".
// - No plan is on sale yet, so the account row says "You" and names none.
// - A page or a tab that a board only names, with a note on where it is drawn, does not open.
//
// test/board-words.test.ts checks that no board shows any of it.

const ROW =
  "display: flex; align-items: center; gap: 8px; width: 100%; height: 28px; padding: 0 10px; border: 0; border-radius: 7px; background: transparent; color: #BDBBC4; font-size: 13px; line-height: 18px; text-align: left"

/** The row as every other one is drawn, with the glyph the boards give the Artifacts pane. */
const ARTIFACTS =
  `<button class="vx-h vx-row" title="Artifacts" style="${ROW}">\n` +
  `<span style="width: 16px; height: 16px; display: grid; place-items: center; flex: none; color: #A9A7B0"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 4.5h11.5V16H8z"></path><path d="M4.5 8v11.5H16"></path></svg></span>\n` +
  `<span style="flex: 1; min-width: 0">Artifacts</span>\n</button>\n`

const ONCALL = /<button class="vx-h vx-row" aria-label="On-call[\s\S]*?<\/button>\n/
/** The row the fourth one stands before, on the boards that were drawn before On-call was. */
const VECTORSCOPE = /<button class="(?:vx-h )?vx-row"[^>]* title="Vectorscope · /

export function siteDecisions(source: string) {
  const withArtifacts = ONCALL.test(source)
    ? source.replace(ONCALL, () => ARTIFACTS)
    : source.replace(VECTORSCOPE, (row) => ARTIFACTS + row).replace(/(aria-label="More"[^>]*top: )124px/, "$1154px")
  return (
    withArtifacts
      // The panels menu, its tab and its command, each on a line of its own.
      .replace(/^.*(?:label: '(?:Toggle )?iOS Simulator'|trigger: '\/simulator').*\n/gm, "")
      .replaceAll(", 'simulator']", "]")
      .replaceAll("Give Vector one concrete outcome.", "What should we build?")
      .replaceAll("Account: You, Codium Max", "Account: You")
      .replaceAll("You · Codium Max", "You")
      .replace(/<span style="color: [^"]*"> · <\/span><span style="color: [^"]*">Codium Max<\/span>/g, "")
      .replaceAll("Included in Codium Max.", "Included with Codium.")
      .replace("pick: () => this.put({ page: it[0], menu: null })", "pick: () => this.put({ menu: null })")
      .replace(/const VIEWS = \[\['learned', 'Learned'\],.*\];/, "const VIEWS = [['learned', 'Learned']];")
      .replace(/<p [^>]*>Not drawn: [^<]*<\/p>\n/g, "")
      .replace(/note: 'Drawn on ' \+[^\n]*/, "note: '',")
      .replace(/ \(drawn on [^)']*\)/g, "")
      .replaceAll(" (the build shows today’s name)", "")
      .replaceAll(" (name not shown in this mockup)", "")
      .replaceAll("Name not shown in this mockup", "A model")
  )
}
