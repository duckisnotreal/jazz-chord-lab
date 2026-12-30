import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split('\n').filter(Boolean);
const LARGEST = 25 * 1024 * 1024; // bytes of one file that Cloudflare takes

test('Cloudflare hands out the whole site and nothing else', (t) => {
  let all;
  try {
    all = git('ls-files');
  } catch {
    return t.skip('not a git checkout');
  }
  // .assetsignore is written like .gitignore, so git can tell what it hides.
  const hidden = new Set(git('ls-files', '--cached', '--ignored', '--exclude-from=.assetsignore'));
  const site = all.filter((file) => !hidden.has(file));
  const parts = new Set(site.map((file) => file.split('/')[0]));
  // _headers is read by Cloudflare itself: whoever asks for it gets a 404.
  assert.deepEqual([...parts].sort(), ['_headers', 'icons', 'index.html', 'manifest.webmanifest', 'src', 'styles.css', 'vendor']);
  for (const part of parts) assert.deepEqual(all.filter((file) => file.split('/')[0] === part && hidden.has(file)), [], `${part} is there with all it has`);
  const large = site.filter((file) => statSync(`${ROOT}${file}`).size > LARGEST);
  assert.deepEqual(large, [], 'no file is too large');
  const settings = readFileSync(`${ROOT}wrangler.jsonc`, 'utf8');
  assert.match(settings, /"directory": "\."/);
  assert.match(settings, /"main": "server\/worker\.js"/);
});
