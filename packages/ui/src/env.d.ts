// `import.meta.env.DEV`, read by @cleanfin/focus (its own env.d.ts is not part
// of this project's sources). Identical to Vite's declaration, so both coexist.
interface ImportMetaEnv {
  DEV: boolean;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
