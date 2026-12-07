// Side-effect CSS imports are bundled by Vite.
declare module '*.css';

// Raw text imports (tests compare CSS tokens with their TS counterparts).
declare module '*.css?raw' {
  const content: string;
  export default content;
}
