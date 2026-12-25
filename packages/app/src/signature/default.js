/**
 * Whether the app opens in the Signature shell for everyone who has not chosen, in every build. The one place that says
 * so: the settings, the mirror (flag.ts) and the desktop's windows read it, and vite.js writes it on <html> for what runs
 * before the app. False brings today's design back for them.
 * @type {boolean}
 */
export const signatureByDefault = true

/**
 * The zoom at which the desktop's windows show the Signature shell at 100 % (Settings › Accessibility › UI scaling). Its
 * 13 px words are then 14 on the screen and a chat's text is 15, as large as the owner wants them (2026-12-25), with
 * every row, button and space in proportion. A browser has a zoom of its own, which this leaves alone.
 * @type {number}
 */
export const signatureZoom = 1.08
