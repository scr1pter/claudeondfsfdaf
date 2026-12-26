import { ipcRenderer, type IpcRenderer } from "electron"

/**
 * Electron's own, except that a call that fails says so in the main process's words. Electron puts "Error invoking
 * remote method 'pr-list': Error:" before them, and many screens show the message as it comes. The name of any other
 * kind of error stays, for the app to tell it by (utils/desktop-error.ts).
 */
const plain = {
  invoke: (...input: Parameters<IpcRenderer["invoke"]>) =>
    ipcRenderer.invoke(...input).catch((error: unknown) => {
      if (!(error instanceof Error)) throw error
      throw new Error(error.message.replace(/^Error invoking remote method '[^']*': (?:Error: )?/, ""))
    }),
  on: (...input: Parameters<IpcRenderer["on"]>) => ipcRenderer.on(...input),
  removeListener: (...input: Parameters<IpcRenderer["removeListener"]>) => ipcRenderer.removeListener(...input),
  send: (...input: Parameters<IpcRenderer["send"]>) => ipcRenderer.send(...input),
}

export { plain as ipcRenderer }
