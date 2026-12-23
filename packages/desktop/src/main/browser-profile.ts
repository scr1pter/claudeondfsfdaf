// The profile of Vector's own browser (Settings › Browser › Profile). Sign-ins are saved in a partition on disk unless
// the user turns that off; pages opened after that use a partition that lives in memory only. Turning it off deletes
// nothing: clearBrowsingData does, and only when asked.
export const SAVED_PARTITION = "persist:vector-browser"
export const TEMPORARY_PARTITION = "vector-browser-temporary"
export const REMEMBER_KEY = "browser.rememberSignIns"

const state = { remember: true }

export const remembersSignIns = () => state.remember
export const setRemembersSignIns = (value: unknown) => {
  state.remember = value !== false
}
export const browserPartition = () => (state.remember ? SAVED_PARTITION : TEMPORARY_PARTITION)

type Clearable = {
  clearStorageData(): Promise<void>
  clearCache(): Promise<void>
  clearAuthCache(): Promise<void>
}

export async function clearBrowsingData(open: (partition: string) => Clearable) {
  await Promise.all(
    [SAVED_PARTITION, TEMPORARY_PARTITION].map(async (name) => {
      const partition = open(name)
      await Promise.all([partition.clearStorageData(), partition.clearCache(), partition.clearAuthCache()])
    }),
  )
}
