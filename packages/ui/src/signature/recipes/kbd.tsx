import { splitProps, type ComponentProps } from "solid-js"

/** One key chip, for example "⇧⌘R". The caller writes the glyphs. */
export function VxsKbd(props: ComponentProps<"kbd">) {
  const [local, rest] = splitProps(props, ["children"])
  return (
    <kbd {...rest} data-component="vxs-kbd">
      {local.children}
    </kbd>
  )
}
