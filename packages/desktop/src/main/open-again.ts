/**
 * Vector is opened again while it still quits, which takes as long as its engine needs to end. On Windows and Linux that
 * second start finds this process's lock and ends itself, and on macOS there is none: the Dock and a link come to this
 * process. So this one starts Vector anew once it is gone, with every link that came meanwhile.
 */
export function createOpenAgain(relaunch: (links: string[]) => void) {
  const links: string[] = []
  const state = { quits: false, asked: false, ends: false }
  return {
    /** A person quit. An update's installer starts Vector itself, so it does not count. */
    quits() {
      state.quits = true
    },
    /** True when Vector is on its way out: the window to show is the next one's. */
    asked(more: string[] = []) {
      if (!state.quits) return false
      const first = !state.asked
      state.asked = true
      links.push(...more)
      if (state.ends && first) relaunch(links)
      return true
    },
    /** This process ends now, so Vector starts anew if anyone asked. Each `relaunch` is one more Vector: only one runs. */
    start() {
      state.ends = true
      if (state.asked) relaunch(links)
    },
  }
}
