// A text as a QR code, as a picture that can be saved.
import { encode } from '../../vendor/uqr/uqr.js';

const DOT = 10; // px
/** @param {string} text @returns {Promise<Blob>} a PNG with a white edge, as scanners want it */
export async function qrPicture(text) {
  const { size, data } = encode(text, { ecc: 'M', border: 4 });
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size * DOT;
  const paint = canvas.getContext('2d');
  paint.fillStyle = '#fff';
  paint.fillRect(0, 0, canvas.width, canvas.height);
  paint.fillStyle = '#000';
  data.forEach((row, y) => row.forEach((on, x) => on && paint.fillRect(x * DOT, y * DOT, DOT, DOT)));
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('No picture'))), 'image/png'));
}
