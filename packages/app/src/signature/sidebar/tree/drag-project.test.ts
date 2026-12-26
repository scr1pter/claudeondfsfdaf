import { expect, test } from "bun:test"
import { nearestLine, placeAt } from "./drag-project"

test("a drop on either side of the row itself leaves it where it is", () => {
  expect(placeAt(1, 1)).toBe(1)
  expect(placeAt(1, 2)).toBe(1)
  expect(placeAt(1, 0)).toBe(0)
  expect(placeAt(0, 3)).toBe(2)
})

test("the nearest line takes the drop, also beyond both ends", () => {
  expect(nearestLine([10, 40, 90], -20)).toBe(0)
  expect(nearestLine([10, 40, 90], 60)).toBe(1)
  expect(nearestLine([10, 40, 90], 400)).toBe(2)
})
