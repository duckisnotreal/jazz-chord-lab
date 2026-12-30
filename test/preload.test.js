import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { modules, withList } from '../scripts/preload.mjs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('the page names every file that it needs to begin', () => {
  assert.ok(modules().length > 100 && modules().every((file) => existsSync(new URL(`../${file}`, import.meta.url))));
  assert.ok(withList(html) === html, 'an import has changed: run node scripts/preload.mjs');
});
