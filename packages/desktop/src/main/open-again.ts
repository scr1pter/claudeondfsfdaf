/**
 * Vector is opened again while it still quits, which takes as long as its engine needs to end. That second start finds
 * this process's lock and ends itself, so this one starts Vector anew once it is gone.
 */
export function createOpenAgain(relaunch: (links: string[]) => void) {
  const state = { quits: false, asked: false }
  return {
    /** A person quit. An update's installer starts Vector itself, so it does not count. */
    quits() {
      state.quits = true
    },
    /** True when Vector is on its way out: the window to show is the next one's. */
    asked(links: string[] = []) {
      if (!state.quits) return false
      if (!state.asked) relaunch(links)
      state.asked = true
      return true
    },
  }
}
