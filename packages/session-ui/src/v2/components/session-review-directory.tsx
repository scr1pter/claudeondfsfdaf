import { getDirectory } from "@vectordevai/core/util/path"

/** A changed file's folder. The last slash is its own element, so a shell can leave it out. */
export function ReviewDirectory(props: { file: string }) {
  return (
    <>
      {getDirectory(props.file).replace(/\/$/, "")}
      <span data-slot="session-review-v2-directory-slash">/</span>
    </>
  )
}
