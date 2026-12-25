// What tells the free songs of one person from another's, so that a new mail
// address does not bring new ones: a mark that stays on this device, and one of
// the network it is on. A web page cannot see the device's own number. Songs have
// a mark too, so that the same one is not counted twice.
const NAME = 'noctave-device';
const DEVICE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const KEPT = 400 * 24 * 3600; // s, the longest a browser keeps a cookie
export const UNKNOWN = 'unknown';

const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha256 = async (data) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', data)));

/** The mark of a text. @param {string} text */
export const textMark = (text) => sha256(new TextEncoder().encode(text));
/** The mark of a song, from its sound. @param {ArrayBufferView} pcm */
export const songMark = (pcm) => sha256(pcm);
/** For a song that is still being played. */
export const newSongMark = () => hex(crypto.getRandomValues(new Uint8Array(32)));

/** Kept in more than one place: a browser may clear one of them. */
const PLACES = [
  { read: () => localStorage.getItem(NAME), write: (mark) => localStorage.setItem(NAME, mark) },
  {
    read: () => document.cookie.split('; ').find((c) => c.startsWith(`${NAME}=`))?.slice(NAME.length + 1),
    write: (mark) => { document.cookie = `${NAME}=${mark}; max-age=${KEPT}; path=${new URL('.', location.href).pathname}; samesite=strict${location.protocol === 'https:' ? '; secure' : ''}`; },
  },
  {
    read: async () => (await (await caches.open(NAME)).match('device'))?.text(),
    write: async (mark) => (await caches.open(NAME)).put('device', new Response(mark)),
  },
];
const quietly = async (work) => {
  try {
    return await work();
  } catch { /* private window, or storage switched off */ }
};

/** The mark of this device; a new one when it has none. */
export async function deviceMark(places = PLACES) {
  const found = await Promise.all(places.map((p) => quietly(p.read)));
  const mark = found.find((m) => DEVICE.test(m ?? '')) ?? crypto.randomUUID();
  await Promise.all(places.map((p, i) => found[i] !== mark && quietly(() => p.write(mark))));
  return mark;
}

/**
 * The part of an internet address that all devices of one home share: an IPv4 address, or the first half of an
 * IPv6 one. null when it is no address.
 */
export function networkOf(address) {
  const a = String(address ?? '').trim().toLowerCase();
  const four = /^(?:::ffff:)?(\d{1,3}(?:\.\d{1,3}){3})$/.exec(a);
  if (four) return four[1];
  const [head, tail, more] = a.split('::');
  if (more !== undefined || !a.includes(':')) return null;
  const groups = (part) => (part ? part.split(':') : []);
  const missing = 8 - groups(head).length - groups(tail).length;
  const all = tail === undefined ? groups(head) : [...groups(head), ...Array(Math.max(0, missing)).fill('0'), ...groups(tail)];
  if (all.length !== 8 || !all.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return null;
  return all.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(':');
}

/** Who can tell a page its own address, and how they say it. */
const TELLERS = [
  ['https://api64.ipify.org?format=json', (text) => JSON.parse(text).ip],
  ['https://www.cloudflare.com/cdn-cgi/trace', (text) => /^ip=(.+)$/m.exec(text)?.[1]],
];
const PATIENCE = 4000; // ms

/** The mark of this network; UNKNOWN when nobody can tell. Only a scrambled form of the address is kept. */
export async function networkMark(ask = (url) => fetch(url, { signal: AbortSignal.timeout(PATIENCE) }).then((r) => r.text())) {
  for (const [url, read] of TELLERS) {
    const network = networkOf(await quietly(async () => read(await ask(url))));
    if (network) return textMark(`noctave ${network}`);
  }
  return UNKNOWN;
}
