// Paying for songs by bank transfer: the code that says who has paid, and the
// QR code (VietQR) that every bank app in Vietnam reads. It fills in the account,
// the price and the code, so that nobody has to type them.
import { textMark } from './marks.js';

/** Banks that take part: their number, and the name people know. */
export const BANKS = [
  ['970422', 'MB Bank'], ['970436', 'Vietcombank'], ['970407', 'Techcombank'], ['970415', 'VietinBank'], ['970418', 'BIDV'], ['970405', 'Agribank'],
  ['970416', 'ACB'], ['970432', 'VPBank'], ['970423', 'TPBank'], ['970403', 'Sacombank'], ['970441', 'VIB'], ['970437', 'HDBank'], ['970443', 'SHB'],
  ['970426', 'MSB'], ['970448', 'OCB'], ['970440', 'SeABank'], ['970449', 'LPBank'], ['970431', 'Eximbank'], ['970425', 'ABBank'], ['970409', 'Bac A Bank'],
  ['970438', 'BaoViet Bank'], ['970454', 'BVBank'], ['546034', 'Cake'], ['970446', 'Co-op Bank'], ['970452', 'KienlongBank'], ['963369', 'Liobank'],
  ['970414', 'MBV'], ['971025', 'MoMo'], ['970428', 'Nam A Bank'], ['970419', 'NCB'], ['970430', 'PGBank'], ['970412', 'PVcomBank'], ['970400', 'Saigonbank'],
  ['970429', 'SCB'], ['970424', 'Shinhan Bank'], ['963388', 'Timo'], ['546035', 'Ubank'], ['970427', 'VietABank'], ['970433', 'VietBank'], ['970406', 'Vikki Bank'],
];
export const bankName = (bank) => BANKS.find(([number]) => number === bank)?.[1] ?? '';

const SIGNS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; // without 0 O 1 I L, which look alike
/** A code for one person, for the message of the payment. The rules on the server know this form too. */
export const newCode = () => `NOC${[...crypto.getRandomValues(new Uint32Array(5))].map((n) => SIGNS[n % SIGNS.length]).join('')}`;

/** A key that nobody can guess, for the server that hears from SePay. */
export const newKey = () => [...crypto.getRandomValues(new Uint32Array(32))].map((n) => SIGNS[n % SIGNS.length]).join('');

/**
 * The address of the account whose password is this key. Made from the key, so that nobody else knows it: whoever
 * does could lock the account with wrong passwords.
 * @param {string} key @param {string} project
 */
export const cashierMail = async (key, project) => `cashier-${(await textMark(`cashier ${key}`)).slice(0, 20)}@${project}.firebaseapp.com`;

/** 10,000 ₫ */
export const money = (dong) => `${Math.round(dong).toLocaleString('en-US')} ₫`;

/** Whether this can be an account number; some banks also give names as numbers. */
export const isAccount = (text) => /^[0-9A-Z]{4,19}$/i.test(text);

/** A part of the code: its number, its length, its text. */
const part = (id, text) => `${id}${String(text.length).padStart(2, '0')}${text}`;
/** The check at the end: CRC-16/CCITT. */
const check = (text) => {
  let crc = 0xffff;
  for (const sign of text) {
    crc ^= sign.charCodeAt(0) << 8;
    for (let i = 0; i < 8; i++) crc = (crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
};

/**
 * What the QR code of one payment says (EMVCo with the parts of NAPAS).
 * @param {{bank:string, account:string, price:number, message:string}} payment
 */
export function vietQr({ bank, account, price, message }) {
  const to = part('00', 'A000000727') + part('01', part('00', bank) + part('01', account)) + part('02', 'QRIBFTTA');
  const all = `${part('00', '01')}${part('01', '12')}${part('38', to)}${part('53', '704')}${part('54', String(price))}${part('58', 'VN')}${part('62', part('08', message))}6304`;
  return all + check(all);
}
