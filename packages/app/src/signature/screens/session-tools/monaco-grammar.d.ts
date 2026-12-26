// The editor package ships its grammars without types. Only what code-look.ts reads is declared.
declare module "monaco-editor/esm/vs/basic-languages/typescript/typescript.js" {
  export const language: {
    tokenizer: Record<string, unknown[]>
    [name: string]: unknown
  }
}
