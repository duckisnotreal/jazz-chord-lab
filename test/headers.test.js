import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const file = (name) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');

test('Cloudflare protects every page, and what the site needs stays allowed', () => {
  const rules = file('_headers').split('\n').filter((line) => line && !line.startsWith('#'));
  assert.equal(rules[0], '/*', 'for every address');
  const headers = Object.fromEntries(rules.slice(1).map((line) => line.trim().split(/:\s(.*)/s)));
  assert.match(headers['Content-Security-Policy'], /frame-ancestors 'none'/);
  assert.equal(headers['X-Frame-Options'], 'DENY');
  assert.equal(headers['X-Content-Type-Options'], 'nosniff');
  for (const wanted of ['microphone', 'display-capture', 'midi']) assert.match(headers['Permissions-Policy'], new RegExp(`${wanted}=\\(self\\)`));
  assert.ok(!file('.assetsignore').split('\n').some((line) => /headers|^_/.test(line)), 'Cloudflare has to find it');
});
