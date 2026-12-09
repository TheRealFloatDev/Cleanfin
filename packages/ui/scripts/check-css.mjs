// Reports CSS features that Chromium 79 (webOS 6) does not support, in every
// .css file of the repository. Usage: `node scripts/check-css.mjs [dir…]`.
// Suppress a deliberate use with a comment on the same line: /* cf-css-allow */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Properties that do not exist (or not for flexbox) in Chromium 79. */
const PROPERTIES = new Map([
  ['gap', 'flex `gap` needs Chromium 84: use <Stack>/<Inline> (margins) or `grid-gap` for grid'],
  ['row-gap', 'flex `row-gap` needs Chromium 84: use margins or `grid-row-gap` for grid'],
  ['column-gap', 'flex `column-gap` needs Chromium 84: use margins or `grid-column-gap` for grid'],
  [
    'aspect-ratio',
    '`aspect-ratio` needs Chromium 88: use <AspectBox> (padding trick / fixed size)',
  ],
  ['inset', '`inset` needs Chromium 87: write top/right/bottom/left (or `.cf-fill`)'],
  ['inset-block', 'logical inset needs Chromium 87: write top/bottom'],
  ['inset-inline', 'logical inset needs Chromium 87: write left/right'],
  ['inset-block-start', 'logical inset needs Chromium 87'],
  ['inset-block-end', 'logical inset needs Chromium 87'],
  ['inset-inline-start', 'logical inset needs Chromium 87'],
  ['inset-inline-end', 'logical inset needs Chromium 87'],
  ['margin-inline', 'logical shorthand needs Chromium 87: use margin-left/right'],
  ['margin-block', 'logical shorthand needs Chromium 87: use margin-top/bottom'],
  ['padding-inline', 'logical shorthand needs Chromium 87: use padding-left/right'],
  ['padding-block', 'logical shorthand needs Chromium 87: use padding-top/bottom'],
  ['content-visibility', '`content-visibility` needs Chromium 85: virtualise instead'],
  ['contain-intrinsic-size', '`contain-intrinsic-size` needs Chromium 83'],
  ['translate', 'individual transform properties need Chromium 104: use `transform`'],
  ['rotate', 'individual transform properties need Chromium 104: use `transform`'],
  ['scale', 'individual transform properties need Chromium 104: use `transform`'],
  ['container', 'container queries need Chromium 105'],
  ['container-type', 'container queries need Chromium 105'],
  ['container-name', 'container queries need Chromium 105'],
  ['accent-color', '`accent-color` needs Chromium 93'],
  ['overflow-clip-margin', '`overflow-clip-margin` needs Chromium 90'],
  ['text-underline-offset', '`text-underline-offset` needs Chromium 87'],
  ['text-decoration-thickness', '`text-decoration-thickness` needs Chromium 89'],
  ['scrollbar-gutter', '`scrollbar-gutter` needs Chromium 94'],
  ['view-transition-name', 'View Transitions need Chromium 111: use the FLIP helpers'],
  ['appearance', 'unprefixed `appearance` needs Chromium 84: use -webkit-appearance'],
]);

/** Value patterns (tested against declaration values). */
const VALUES = [
  [/\bclip\b/, (prop) => /^overflow(-x|-y)?$/.test(prop), '`overflow: clip` needs Chromium 90'],
  [
    /\d(?:dvh|svh|lvh|dvw|svw|lvw|dvi|svi|lvi|dvb|svb|lvb)\b/,
    () => true,
    'dynamic viewport units need Chromium 108',
  ],
  [/\d(?:cqw|cqh|cqi|cqb|cqmin|cqmax)\b/, () => true, 'container query units need Chromium 105'],
  [
    /\b(?:color-mix|oklch|oklab|lch|lab|hwb)\(/,
    () => true,
    'modern colour functions need Chromium 101+',
  ],
  [
    /\b(?:round|mod|rem|sin|cos|tan|pow|sqrt|hypot|log|exp)\(/,
    () => true,
    'CSS math functions beyond calc/min/max/clamp need Chromium 111+',
  ],
];

/** Selector / at-rule patterns (tested against rule preludes). */
const PRELUDES = [
  [
    /:focus-visible\b/,
    '`:focus-visible` needs Chromium 86: style a focus class set by the focus engine',
  ],
  [/:is\(/, '`:is()` needs Chromium 88'],
  [/:where\(/, '`:where()` needs Chromium 88'],
  [/:has\(/, '`:has()` needs Chromium 105'],
  [/:not\([^)]*,/, 'selector lists in `:not()` need Chromium 88: chain several :not()'],
  [/@container\b/, 'container queries need Chromium 105'],
  [/@layer\b/, 'cascade layers need Chromium 99'],
  [/@property\b/, '`@property` needs Chromium 85'],
  [/@supports\s+selector\(/, '`@supports selector()` needs Chromium 83'],
  [
    /@media[^{]*\(\s*[a-z-]+\s*[<>]=?/,
    'media query range syntax needs Chromium 104: use min-/max-',
  ],
  [/&/, 'CSS nesting needs Chromium 112'],
];

const ALLOW_MARKER = 'cf-css-allow';

/** Replaces comments with spaces, keeping newlines (stable line numbers). */
function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
}

function lineOf(source, index) {
  let line = 1;
  for (let i = 0; i < index; i++) if (source.charCodeAt(i) === 10) line++;
  return line;
}

/**
 * @param {string} source CSS text
 * @returns {{ line: number, message: string }[]}
 */
export function checkCss(source) {
  const issues = [];
  const lines = source.split('\n');
  const allowed = (line) => (lines[line - 1] ?? '').includes(ALLOW_MARKER);
  const css = stripComments(source);
  const report = (index, message) => {
    const line = lineOf(css, index);
    if (!allowed(line)) issues.push({ line, message });
  };

  // Declarations: `prop: value` followed by `;` or `}`.
  const declaration = /(^|[;{\s])(-?[a-zA-Z][a-zA-Z-]*)\s*:([^;{}]*)(?=[;}])/g;
  for (const match of css.matchAll(declaration)) {
    const prop = match[2].toLowerCase();
    const value = match[3];
    const index = (match.index ?? 0) + match[1].length;
    if (prop.startsWith('--')) continue;
    const propertyMessage = PROPERTIES.get(prop);
    if (propertyMessage) report(index, propertyMessage);
    for (const [pattern, appliesTo, message] of VALUES) {
      if (appliesTo(prop) && pattern.test(value)) report(index, message);
    }
  }

  // Preludes: selectors and at-rules before `{`.
  const prelude = /([^{};]+)\{/g;
  for (const match of css.matchAll(prelude)) {
    const text = match[1];
    const start = (match.index ?? 0) + (text.length - text.trimStart().length);
    for (const [pattern, message] of PRELUDES) {
      if (pattern.test(text)) report(start, message);
    }
  }

  return issues.sort((a, b) => a.line - b.line);
}

const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage']);
/** Top-level directories of the repository that hold no TV code (native Apple apps). */
const SKIP_ROOT_DIRS = ['apple'];

/**
 * All .css files below `dir`, skipping dependencies, build output,
 * dot-directories and the absolute paths in `exclude`.
 */
export function findCssFiles(dir, exclude = new Set()) {
  const out = [];
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.') || SKIP_DIRS.has(name)) continue;
    const path = join(dir, name);
    if (exclude.has(path)) continue;
    const stat = statSync(path);
    if (stat.isDirectory()) out.push(...findCssFiles(path, exclude));
    else if (name.endsWith('.css')) out.push(path);
  }
  return out.sort();
}

function repoRoot(start) {
  let dir = start;
  for (;;) {
    try {
      statSync(join(dir, 'pnpm-workspace.yaml'));
      return dir;
    } catch {
      const parent = dirname(dir);
      if (parent === dir) return start;
      dir = parent;
    }
  }
}

function main() {
  const here = dirname(fileURLToPath(import.meta.url));
  const root = repoRoot(here);
  const targets = process.argv.slice(2).map((p) => resolve(p));
  const exclude = new Set(SKIP_ROOT_DIRS.map((name) => join(root, name)));
  const files = (targets.length > 0 ? targets : [root]).flatMap((t) =>
    statSync(t).isDirectory() ? findCssFiles(t, exclude) : [t],
  );
  let count = 0;
  for (const file of files) {
    for (const issue of checkCss(readFileSync(file, 'utf8'))) {
      count++;
      console.error(`${relative(root, file)}:${issue.line}  ${issue.message}`);
    }
  }
  if (count > 0) {
    console.error(`\n${count} Chromium 79 CSS problem(s). See packages/ui/README.md.`);
    process.exit(1);
  }
  console.log(`CSS check: ${files.length} file(s) OK for Chromium 79.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
