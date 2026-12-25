import { mock } from "bun:test"

// Bun keeps a mocked module for every test file that runs later in the process. A file that replaces the MCP SDK
// imports this one, which reads the real modules before any mock, and ends with `afterAll(restoreMcpSdk)`, so files
// that start real servers still can.
const real = await Promise.all(
  ["index", "stdio", "streamableHttp", "sse", "auth"].map(async (name) => {
    const specifier = `@modelcontextprotocol/sdk/client/${name}.js`
    return { specifier, exports: { ...(await import(specifier)) } }
  }),
)

export function restoreMcpSdk() {
  real.forEach((item) => void mock.module(item.specifier, () => item.exports))
}
