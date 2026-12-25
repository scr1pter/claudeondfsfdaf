/** A design board of its own, small enough to read: a window round `template`, and a class that hands its state on. */
export function fixtureBoard(template: string, script = "") {
  const tweaks = { $preview: { width: 640, height: 480 }, view: { default: "one" }, calm: { default: false } }
  return `<!doctype html>
<x-dc>
<helmet><style>
body { margin: 0 }
.fix { color: red }
</style></helmet>
<div style="z-index: 1; width: 100%; max-width: 600px; min-height: 400px; border-radius: 12px">${template}</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='${JSON.stringify(tweaks)}'>
class Component extends DCLogic {
  ${script || "renderVals() { return this.state }"}
}
</script>`
}
