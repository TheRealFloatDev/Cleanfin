// Verifies that `dist/`, `build/webos/` and `build/tizen/` are loadable by the
// TV engines from file://:
// - index.html has exactly one classic app <script> (no type="module", no
//   crossorigin); `build/tizen/` additionally loads Samsung's `$WEBAPIS` script
// - exactly one JS bundle, no dynamic import(), no import.meta
// - no syntax newer than Chromium 79 (optional chaining, nullish coalescing,
//   logical assignment, private methods/accessors, static blocks, `#x in obj`)
// - TV builds (`build/webos/`, `build/tizen/`): additionally no syntax newer than
//   Chromium 68 (class fields, numeric separators), the polyfill prelude
//   (scripts/tv-polyfills.js) is the first statement, and no hls.js; `dist/`
//   keeps hls.js
// - <link> hrefs (stylesheet, favicon) are relative and exist
// - no source maps or docs/screenshots leak into what the TV packages copy
//   (maps are excluded by the packaging scripts; anything else is an error)
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'acorn';
import { full } from 'acorn-walk';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
/** @type {string[]} */
const errors = [];
/** @type {string[]} */
const summary = [];
/** A string from hls.js's config defaults: survives minification, nothing else has it. */
const HLS_MARKER = 'abrEwmaDefaultEstimate';
const WEBAPIS_SCRIPT = '<script src="$WEBAPIS/webapis/webapis.js">';

/** @typedef {{ name: string, tv: boolean, webapis: boolean }} Target */
/** @type {Target[]} */
const targets = [
  { name: 'dist', tv: false, webapis: false },
  { name: 'build/webos', tv: true, webapis: false },
  { name: 'build/tizen', tv: true, webapis: true },
];
for (const target of targets) verify(join(root, target.name), target);

/** @param {string} dir @returns {string[]} paths relative to `dir` */
function listFiles(dir, prefix = '') {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? listFiles(join(dir, entry.name), `${prefix}${entry.name}/`)
      : [`${prefix}${entry.name}`],
  );
}

/**
 * @param {string} dist
 * @param {Target} target
 */
function verify(dist, { name, tv, webapis }) {
  let html = readFileSync(join(dist, 'index.html'), 'utf8');
  if (webapis) {
    if (!html.includes(WEBAPIS_SCRIPT)) errors.push(`${name}/index.html: webapis.js missing`);
    html = html.replace(WEBAPIS_SCRIPT, '');
  }
  const scripts = html.match(/<script\b[^>]*>/g) ?? [];
  if (scripts.length !== 1)
    errors.push(`${name}/index.html: expected 1 app <script>, found ${scripts.length}`);
  for (const tag of scripts) {
    if (/type\s*=\s*["']?module/.test(tag))
      errors.push(`${name}/index.html: module script: ${tag}`);
    if (/crossorigin/.test(tag)) errors.push(`${name}/index.html: crossorigin attribute: ${tag}`);
    if (!/src="\.\//.test(tag))
      errors.push(`${name}/index.html: script src is not relative: ${tag}`);
  }
  if (/modulepreload/.test(html)) errors.push(`${name}/index.html: contains modulepreload link`);
  // Stylesheet and favicon: relative (`base: './'`) and emitted next to the bundle.
  for (const [tag, href] of html.matchAll(/<link\b[^>]*\shref="([^"]*)"[^>]*>/g)) {
    if (!href?.startsWith('./'))
      errors.push(`${name}/index.html: link href is not relative: ${tag}`);
    else if (!existsSync(join(dist, href))) errors.push(`${name}/index.html: ${href} missing`);
  }

  for (const file of listFiles(dist)) {
    if (!/^(index\.html|assets\/[^/]+\.(js|css|map|woff2?|svg|png|jpe?g|webp))$/.test(file))
      errors.push(`${name}: unexpected file ${file}`);
  }

  const jsFiles = readdirSync(join(dist, 'assets')).filter((f) => f.endsWith('.js'));
  if (jsFiles.length !== 1)
    errors.push(`${name}: expected 1 JS bundle, found ${jsFiles.length}: ${jsFiles.join(', ')}`);

  for (const file of jsFiles) {
    const code = readFileSync(join(dist, 'assets', file), 'utf8');
    const hasHls = code.includes(HLS_MARKER);
    if (hasHls === tv) {
      errors.push(`${name}/${file}: ${tv ? 'contains hls.js' : 'hls.js missing'}`);
    }
    summary.push(`${name}/assets/${file} (${String(Buffer.byteLength(code))} B)`);
    let ast;
    try {
      // Classic script, not module: top-level import/export would fail here.
      ast = parse(code, { ecmaVersion: 'latest', sourceType: 'script' });
    } catch (error) {
      errors.push(`${name}/${file}: not parseable as classic script: ${String(error)}`);
      continue;
    }
    if (tv) {
      const first = ast.body[0];
      const prelude = first ? code.slice(first.start, first.end) : '';
      if (!prelude.includes('queueMicrotask') || !prelude.includes('globalThis'))
        errors.push(`${name}/${file}: polyfill prelude is not the first statement`);
    }
    const found = new Set();
    full(ast, (node) => {
      switch (node.type) {
        case 'ChainExpression':
          found.add('optional chaining (?.)');
          break;
        case 'LogicalExpression':
          if (node.operator === '??') found.add('nullish coalescing (??)');
          break;
        case 'AssignmentExpression':
          if (['??=', '||=', '&&='].includes(node.operator))
            found.add(`logical assignment (${node.operator})`);
          break;
        case 'ImportExpression':
          found.add('dynamic import()');
          break;
        case 'MetaProperty':
          if (node.meta.name === 'import') found.add('import.meta');
          break;
        case 'StaticBlock':
          found.add('class static block');
          break;
        case 'MethodDefinition':
          if (node.key.type === 'PrivateIdentifier') found.add('private method/accessor');
          break;
        case 'BinaryExpression':
          if (node.left.type === 'PrivateIdentifier') found.add('#x in obj');
          break;
        case 'PropertyDefinition':
          if (tv) found.add('class field (Chromium 72)');
          break;
        case 'Literal':
          if (
            tv &&
            typeof node.raw === 'string' &&
            /^[\d.]/.test(node.raw) &&
            node.raw.includes('_')
          )
            found.add('numeric separator (Chromium 75)');
          break;
      }
    });
    for (const feature of found)
      errors.push(`${name}/${file}: contains ${feature} (not allowed in this build)`);
  }
}

if (errors.length > 0) {
  console.error('Bundle verification failed:\n  ' + errors.join('\n  '));
  process.exit(1);
}
console.log(
  `Bundles verified (single classic scripts; browser: Chromium 79, TV: Chromium 68 + polyfills):\n  ${summary.join('\n  ')}`,
);
