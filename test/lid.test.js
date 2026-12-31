import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { reached } from '../src/ui/lid.js';

test('the moment at which the edge of the lid passes a string', () => {
  assert.ok(Math.abs(reached(0)) < 1e-3);
  assert.ok(Math.abs(reached(1) - 1) < 1e-3);
  assert.ok(Math.abs(reached(0.3, [1 / 3, 1 / 3, 2 / 3, 2 / 3]) - 0.3) < 1e-3, 'at an even speed the way is the time');
  const five = [0.2, 0.4, 0.6, 0.8, 1].map((way) => reached(way));
  assert.ok(five.every((t, i) => i === 0 || t > five[i - 1]), 'one after the other');
});

test('the menu leads to every page that has a tab, in the same order', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const links = (from, to) => [...html.slice(html.indexOf(from), html.indexOf(to, html.indexOf(from))).matchAll(/<a href="(#\w+)"/g)].map((m) => m[1]);
  const tabs = links('<nav class="tabs"', '</nav>');
  assert.equal(tabs.length, 5);
  assert.deepEqual(links('<ul class="lid-list"', '</ul>'), tabs);
});
