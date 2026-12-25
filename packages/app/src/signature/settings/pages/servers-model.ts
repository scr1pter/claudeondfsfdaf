/** The rows in the places they had: `keys` with the ones in `shown` first, as they were. New ones come last. */
export function keepPlaces(shown: readonly string[], keys: readonly string[]) {
  return [...shown.filter((key) => keys.includes(key)), ...keys.filter((key) => !shown.includes(key))]
}
