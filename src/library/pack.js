// A sheet as bytes, to keep it: squeezed, and with the same parts as before.
// A note is written down once, however many lists it is in: the page compares them by identity.
const FINE = 1e5; // numbers are kept to 0.00001 (of a second, mostly)
const RAW = 0;
const DEFLATED = 1;

const isThing = (v) => typeof v === 'object' && v !== null;

/** What JSON can say. Things that appear again are { $: number }, the first time with { is: … }. */
function flatten(value) {
  const seen = new Map(); // thing -> how often
  const visit = (v) => {
    if (!isThing(v)) return;
    seen.set(v, (seen.get(v) ?? 0) + 1);
    if (seen.get(v) === 1) for (const x of Object.values(v)) visit(x);
  };
  visit(value);
  const numbers = new Map(); // thing -> its number
  const write = (v) => {
    if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v * FINE) / FINE : { $: String(v) };
    if (!isThing(v)) return v;
    if (numbers.has(v)) return { $: numbers.get(v) };
    const again = seen.get(v) > 1;
    if (again) numbers.set(v, numbers.size);
    const is = Array.isArray(v) || ArrayBuffer.isView(v) ? Array.from(v, write) : Object.fromEntries(Object.entries(v).map(([key, x]) => [key, write(x)]));
    return again ? { $: numbers.get(v), is } : is;
  };
  return write(value);
}

function restore(flat) {
  const things = [];
  const read = (v) => {
    if (!isThing(v)) return v;
    if ('$' in v && !('is' in v)) return typeof v.$ === 'string' ? Number(v.$) : things[v.$];
    const own = '$' in v ? v.is : v;
    const thing = Array.isArray(own) ? [] : {};
    if ('$' in v) things[v.$] = thing;
    for (const [key, x] of Object.entries(own)) thing[key] = read(x);
    return thing;
  };
  return read(flat);
}

/** A value as it will come back from unpack(): a sheet that is made of such values is the same when it is opened again. */
export const asKept = (value) => restore(flatten(value));

const through = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());

/** @param {any} value objects, lists, numbers and texts @returns {Promise<Uint8Array>} */
export async function pack(value) {
  const text = new TextEncoder().encode(JSON.stringify(flatten(value)));
  const small = typeof CompressionStream === 'function' ? await through(text, new CompressionStream('deflate')) : null;
  const body = small ?? text;
  const out = new Uint8Array(body.length + 1);
  out[0] = small ? DEFLATED : RAW;
  out.set(body, 1);
  return out;
}

/** @param {Uint8Array} bytes from pack() */
export async function unpack(bytes) {
  const body = bytes.subarray(1);
  const text = bytes[0] === DEFLATED ? await through(body, new DecompressionStream('deflate')) : body;
  return restore(JSON.parse(new TextDecoder().decode(text)));
}
