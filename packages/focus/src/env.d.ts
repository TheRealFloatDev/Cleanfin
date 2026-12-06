// The subset of Vite's `import.meta.env` this package reads (see dev.ts).
// Identical to the declaration in `vite/client`, so both can coexist.
interface ImportMetaEnv {
  DEV: boolean;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
