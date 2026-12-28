// Lecture des fichiers de tuiles : gzip > [taille d'en-tête][JSON][tableaux].
const TYPES = { uint8: Uint8Array, int8: Int8Array, uint16: Uint16Array, int16: Int16Array, uint32: Uint32Array, float32: Float32Array };
// adresse d'une donnée avec son empreinte (voir tools/build.mjs)
export const at = u => typeof __V__ === 'string' ? `${u}?v=${__V__}` : u;
export async function bin(url) {
  const r = await fetch(at(url)); if (!r.ok) throw new Error(`${url} : ${r.status}`);
  let b = new Uint8Array(await r.arrayBuffer());
  if (b[0] === 0x1f && b[1] === 0x8b) b = new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  const n = new DataView(b.buffer, b.byteOffset).getUint32(0, true), head = JSON.parse(new TextDecoder().decode(b.subarray(4, 4 + n))), out = { meta: head }, o = b.byteOffset + 4 + n;
  for (const [k, [t, shape, off]] of Object.entries(head.s)) out[k] = new TYPES[t](b.buffer, o + off, shape.reduce((a, c) => a * c, 1));
  return out;
}
export async function bitmap(url, opt) {
  const r = await fetch(at(url)); if (!r.ok) throw new Error(`${url} : ${r.status}`);
  return createImageBitmap(await r.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none', ...opt });
}
export const json = async u => (await fetch(at(u))).json();
// int16 x3 -> int16 x4 : les cartes graphiques préfèrent des sommets alignés sur 4 octets
export function pad4(a) { const n = a.length / 3, o = new Int16Array(n * 4); for (let i = 0; i < n; i++) { o[i * 4] = a[i * 3]; o[i * 4 + 1] = a[i * 3 + 1]; o[i * 4 + 2] = a[i * 3 + 2]; } return o; }
