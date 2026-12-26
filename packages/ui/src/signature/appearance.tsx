import { createContext, useContext, type Accessor, type JSX } from "solid-js"

/**
 * Whether Signature markup is on. Packages below the app (session-ui, ui) cannot read the app's flag,
 * so the app provides it here. Default false: with no provider the legacy markup renders.
 */
const SignatureAppearance = createContext<Accessor<boolean>>(() => false)

export function SignatureAppearanceProvider(props: { value: Accessor<boolean> | boolean; children: JSX.Element }) {
  const value = () => (typeof props.value === "function" ? props.value() : props.value)
  return <SignatureAppearance.Provider value={value}>{props.children}</SignatureAppearance.Provider>
}

/** True when the Signature appearance is on. Call once per component, read inside JSX or a memo. */
export function useSignatureAppearance(): Accessor<boolean> {
  return useContext(SignatureAppearance)
}
