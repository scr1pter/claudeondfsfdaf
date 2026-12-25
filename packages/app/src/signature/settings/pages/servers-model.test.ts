import { describe, expect, test } from "bun:test"
import { keepPlaces } from "./servers-model"

describe("keepPlaces", () => {
  test("a new order waits", () => expect(keepPlaces(["a", "b", "c"], ["c", "a", "b"])).toEqual(["a", "b", "c"]))
  test("a removed row goes and a new one comes last", () =>
    expect(keepPlaces(["a", "b", "c"], ["d", "c", "a"])).toEqual(["a", "c", "d"]))
})
