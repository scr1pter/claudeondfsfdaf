import { expect, test } from "bun:test"
import {
  browserPartition,
  clearBrowsingData,
  SAVED_PARTITION,
  setRemembersSignIns,
  TEMPORARY_PARTITION,
} from "./browser-profile"

test("sign-ins are saved unless the user turned that off", () => {
  setRemembersSignIns(undefined)
  expect(browserPartition()).toBe(SAVED_PARTITION)
  setRemembersSignIns(false)
  expect(browserPartition()).toBe(TEMPORARY_PARTITION)
  expect(TEMPORARY_PARTITION.startsWith("persist:")).toBe(false)
  setRemembersSignIns(true)
  expect(browserPartition()).toBe(SAVED_PARTITION)
})

test("clearing empties storage, cache and saved logins of both profiles", async () => {
  const done: string[] = []
  await clearBrowsingData((name) => ({
    clearStorageData: async () => void done.push(`${name} storage`),
    clearCache: async () => void done.push(`${name} cache`),
    clearAuthCache: async () => void done.push(`${name} auth`),
  }))
  expect(done.toSorted()).toEqual(
    [SAVED_PARTITION, TEMPORARY_PARTITION]
      .flatMap((name) => [`${name} auth`, `${name} cache`, `${name} storage`])
      .toSorted(),
  )
})
