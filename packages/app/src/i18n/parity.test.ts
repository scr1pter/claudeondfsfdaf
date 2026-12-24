import { describe, expect, test } from "bun:test"
import { Hands } from "@vectordevai/schema/hands"
import { dict as en } from "./en"
import { dict as ar } from "./ar"
import { dict as br } from "./br"
import { dict as bs } from "./bs"
import { dict as da } from "./da"
import { dict as de } from "./de"
import { dict as es } from "./es"
import { dict as fr } from "./fr"
import { dict as ja } from "./ja"
import { dict as ko } from "./ko"
import { dict as no } from "./no"
import { dict as pl } from "./pl"
import { dict as ru } from "./ru"
import { dict as uk } from "./uk"
import { dict as th } from "./th"
import { dict as zh } from "./zh"
import { dict as zht } from "./zht"
import { dict as tr } from "./tr"

const locales = [ar, br, bs, da, de, es, fr, ja, ko, no, pl, ru, uk, th, tr, zh, zht]
const keys = [
  "command.session.previous.unseen",
  "command.session.next.unseen",
  "command.session.unarchive",
  "prompt.zdr.waiting",
  "prompt.zdr.unknown.title",
  "prompt.zdr.unknown.description",
  "prompt.zdr.dropped.description",
] as const

describe("i18n parity", () => {
  test("non-English locales translate targeted session keys", () => {
    for (const locale of locales) {
      for (const key of keys) {
        expect(locale[key]).toBeDefined()
        expect(locale[key]).not.toBe(en[key])
      }
    }
  })
  test("every language calls the feature by its name where it says what still asks", () => {
    for (const locale of [en, ...locales])
      expect(locale["toast.permissions.autoaccept.on.description"]).toContain(Hands.NAME)
  })
})
