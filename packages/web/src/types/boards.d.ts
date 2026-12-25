// The design boards, compiled by scripts/boards/plugin.ts.
declare module "virtual:board/*" {
  const board: import("../boards/types").Board
  export default board
}
