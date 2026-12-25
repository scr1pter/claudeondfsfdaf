/**
 * Whether the app opens in the Signature shell for everyone who has not chosen, in every build. The one place that says
 * so: the settings, the mirror (flag.ts) and the desktop's windows read it, and vite.js writes it on <html> for what runs
 * before the app. False brings today's design back for them.
 * @type {boolean}
 */
export const signatureByDefault = true
