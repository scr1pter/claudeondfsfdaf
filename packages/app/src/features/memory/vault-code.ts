import { createSignal } from "solid-js"

/**
 * The recovery code of the Brain Vault this app just made, until the person says that it is saved or the vault is
 * deleted. The desktop answers it once and stores it nowhere, and without it no other computer can open the backups, so
 * it outlives the page that asked for the backup. It stays in this window's memory only, never on disk.
 */
export const [vaultCode, setVaultCode] = createSignal<string>()
