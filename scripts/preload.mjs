// Writes into index.html which files the page is made of, so that a browser fetches them all at once. Without the list it finds
// them layer by layer, and waits a whole way to the server and back for each. After a new import: node scripts/preload.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, normalize, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const FIRST = 'src/main.js';
const IMPORT = /^\s*(?:import|export)\b[^;'"]*?\bfrom\s*['"](\.[^'"]+)['"]|^\s*import\s*['"](\.[^'"]+)['"]/gm;
const PLACE = /( *<!-- preload: scripts\/preload\.mjs -->\n)[\s\S]*?( *<!-- \/preload -->\n)/;

/** Every file that the first one needs before it can begin, nearest first. */
export function modules(first = FIRST) {
  const found = [first];
  for (const file of found) {
    for (const [, a, b] of readFileSync(join(ROOT, file), 'utf8').matchAll(IMPORT)) {
      const next = normalize(join(dirname(file), a ?? b));
      if (!found.includes(next)) found.push(next);
    }
  }
  return found;
}

/**
 * index.html with the list as it has to be. The files wait until styles.css is there (its onload calls ahead()), or they would hold
 * up the first picture on a slow line.
 */
export const withList = (html) => {
  const names = modules().map((file) => relative('src', file));
  const script = [
    '  <script>',
    '    function ahead() {',
    `      for (const file of '${names.join(' ')}'.split(' ')) {`,
    "        document.head.append(Object.assign(document.createElement('link'), { rel: 'modulepreload', href: 'src/' + file }));",
    '      }',
    '    }',
    '  </script>',
    '',
  ].join('\n');
  return html.replace(PLACE, (_, begin, end) => begin + script + end);
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const page = join(ROOT, 'index.html');
  writeFileSync(page, withList(readFileSync(page, 'utf8')));
  console.log(`${modules().length} files`);
}
