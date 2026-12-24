/**
 * The button an ask put the focus on by itself, until the person has gone to the ask with Tab. Nobody chose it, so a key
 * meant for something else must not answer there, and a closed dialog does not bring the keyboard back to it.
 */
export const givenFocus = { button: undefined as Element | undefined }
