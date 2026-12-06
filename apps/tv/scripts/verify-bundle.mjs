// Verifies that `dist/` is loadable by webOS 6 (Chromium 79) from file://:
// - index.html has exactly one classic <script> (no type="module", no crossorigin)
// - exactly one JS bundle, no dynamic import(), no import.meta
// - no syntax newer than Chromium 79 (optional chaining, nullish coalescing,
//   logical assignment, private methods/accessors, static blocks, `#x in obj`)
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'acorn';
import { full } from 'acorn-walk';

const dist = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const errors = [];

const html = readFileSync(join(dist, 'index.html'), 'utf8');
const scripts = html.match(/<script\b[^>]*>/g) ?? [];
if (scripts.length !== 1) errors.push(`index.html: expected 1 <script>, found ${scripts.length}`);
for (const tag of scripts) {
  if (/type\s*=\s*["']?module/.test(tag)) errors.push(`index.html: module script: ${tag}`);
  if (/crossorigin/.test(tag)) errors.push(`index.html: crossorigin attribute: ${tag}`);
  if (!/src="\.\//.test(tag)) errors.push(`index.html: script src is not relative: ${tag}`);
}
if (/modulepreload/.test(html)) errors.push('index.html: contains modulepreload link');

const jsFiles = readdirSync(join(dist, 'assets')).filter((f) => f.endsWith('.js'));
if (jsFiles.length !== 1)
  errors.push(`expected 1 JS bundle, found ${jsFiles.length}: ${jsFiles.join(', ')}`);

for (const file of jsFiles) {
  const code = readFileSync(join(dist, 'assets', file), 'utf8');
  let ast;
  try {
    // Classic script, not module: top-level import/export would fail here.
    ast = parse(code, { ecmaVersion: 'latest', sourceType: 'script' });
  } catch (error) {
    errors.push(`${file}: not parseable as classic script: ${String(error)}`);
    continue;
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
    }
  });
  for (const feature of found)
    errors.push(`${file}: contains ${feature} (not allowed: Chromium 79 / single classic bundle)`);
}

if (errors.length > 0) {
  console.error('Bundle verification failed:\n  ' + errors.join('\n  '));
  process.exit(1);
}
console.log(
  `Bundle verified: ${jsFiles.join(', ')} is a single classic script targeting Chromium 79.`,
);
