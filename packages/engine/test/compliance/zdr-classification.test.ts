import { expect, test } from "bun:test"
import path from "node:path"
import { ZdrOrigins } from "@vectordevai/core/zdr/origins"
import { Provider } from "@/provider/provider"

// Zero data retention classifies every SDK Vector bundles and every provider in the catalogs it ships (ZdrOrigins), so
// a new SDK or catalog provider fails here until someone reviews it. At run time one that is missing is refused as
// "unchecked-request", so this is the reminder, not the guard.

type Catalog = Record<string, { npm?: string; api?: string; models: Record<string, { provider?: { npm?: string } }> }>

const CATALOGS = ["../../../web/public/models/api.json", "../tool/fixtures/models-api.json"]
const catalogs = await Promise.all(
  CATALOGS.map(async (file): Promise<Catalog> => Bun.file(path.join(import.meta.dir, file)).json()),
)

test("every SDK Vector bundles is classified", () => {
  expect(Provider.BUNDLED_SDKS.length).toBeGreaterThan(20)
  expect(Provider.BUNDLED_SDKS.filter((npm) => !Object.hasOwn(ZdrOrigins.SDKS, npm))).toEqual([])
})

test("every provider in the catalogs Vector ships is classified, and so is every SDK they name", () => {
  for (const catalog of catalogs) {
    expect(Object.keys(catalog).length).toBeGreaterThan(100)
    expect(Object.keys(catalog).filter((id) => !Object.hasOwn(ZdrOrigins.CATALOG, id))).toEqual([])
    const sdks = Object.values(catalog).flatMap((provider) => [
      provider.npm,
      ...Object.values(provider.models).map((model) => model.provider?.npm),
    ])
    expect([...new Set(sdks)].filter((npm) => npm !== undefined && !Object.hasOwn(ZdrOrigins.SDKS, npm))).toEqual([])
  }
})

test("a direct catalog provider names somewhere an agreement can cover", () => {
  // Its catalog URL is a strict origin (https, or a server on this computer), or its SDK has origins of its own.
  for (const catalog of catalogs)
    for (const [id, provider] of Object.entries(catalog))
      if (ZdrOrigins.classify(provider.npm, id, true) === "direct")
        expect([
          id,
          ZdrOrigins.strictOrigin(provider.api) !== undefined || ZdrOrigins.sdkOrigins(provider.npm) !== undefined,
        ]).toEqual([id, true])
})
