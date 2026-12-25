import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BANKS, bankName, isAccount, money, newCode, vietQr } from '../src/account/pay.js';
import { encode } from '../vendor/uqr/uqr.js';

/** The parts of a code again. */
const parts = (text) => {
  const out = {};
  for (let i = 0; i < text.length;) {
    const n = Number(text.slice(i + 2, i + 4));
    out[text.slice(i, i + 2)] = text.slice(i + 4, i + 4 + n);
    i += 4 + n;
  }
  return out;
};

test('the QR code of a payment: account, price and message, as the bank apps want them', () => {
  // As the open library vietnam-qr-pay 1.6.0 writes it.
  assert.equal(
    vietQr({ bank: '970422', account: '0123456789', price: 10000, message: 'NOC7K2P4' }),
    '00020101021238540010A00000072701240006970422011001234567890208QRIBFTTA5303704540510000' + '5802VN62120808NOC7K2P46304F668',
  );
});

test('every part can be read back', () => {
  const all = parts(vietQr({ bank: '970436', account: 'NOCTAVE99', price: 1250000, message: 'NOCABCDE' }));
  const to = parts(all['38']);
  assert.deepEqual(parts(to['01']), { '00': '970436', '01': 'NOCTAVE99' });
  assert.deepEqual([all['01'], to['00'], to['02'], all['53'], all['54'], all['58'], parts(all['62'])['08']], ['12', 'A000000727', 'QRIBFTTA', '704', '1250000', 'VN', 'NOCABCDE']);
});

test('a person\'s code: easy to read, and of the form that the server accepts', () => {
  const rules = readFileSync(new URL('../firebase/firestore.rules', import.meta.url), 'utf8');
  const form = new RegExp(`^${/code\.matches\('([^']+)'\)/.exec(rules)[1]}$`);
  const codes = Array.from({ length: 2000 }, newCode);
  for (const code of codes) assert.match(code, form);
  assert.ok(new Set(codes).size > 1995);
  assert.doesNotMatch(codes.map((c) => c.slice(3)).join(''), /[01OIL]/);
});

test('banks, prices and account numbers', () => {
  assert.equal(new Set(BANKS.map(([n]) => n)).size, BANKS.length);
  for (const [number] of BANKS) assert.match(number, /^\d{6}$/);
  assert.equal(bankName('970422'), 'MB Bank');
  assert.equal(bankName('1'), '');
  assert.equal(money(10000), '10,000 ₫');
  for (const good of ['0123456789', '9704', 'VQRQ123ABC']) assert.ok(isAccount(good), good);
  for (const bad of ['', '12', '0378 413', '0123456789012345678901', 'a@b.vn']) assert.ok(!isAccount(bad), bad);
});

test('the picture holds the whole code', () => {
  const { size, data } = encode(vietQr({ bank: '970422', account: '0123456789', price: 10000, message: 'NOC7K2P4' }), { ecc: 'M', border: 4 });
  assert.equal(size, data.length);
  assert.ok(data.slice(0, 4).flat().every((dot) => !dot), 'a white edge');
});
