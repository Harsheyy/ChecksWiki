/**
 * Recipe handles: a recipe's four token ids, sealed so only the server can read
 * them back.
 *
 * A composite is identified everywhere by its four tokens, and those four
 * tokens ARE the paid content. A handle lets the browser hold, like, link to
 * and ask about a recipe it has not paid to open.
 *
 * ── Why sealed and not stored ───────────────────────────────────────────────
 *
 * A random id in a lookup table would need a row for every recipe the site
 * ever shows: 200k feed rows rebuilt nightly, plus every search result and
 * pattern recipe. Sealing needs no table, works for a recipe from any source,
 * and survives the nightly rebuild.
 *
 * ── Why the same recipe always gets the same handle ─────────────────────────
 *
 * Likes are counted per recipe and a card has to find its own count, so the
 * handle is the key those are matched on. That rules out a random nonce. The
 * construction is SIV-style: the tag is a MAC of the ids, and the tag is also
 * the counter the ids are encrypted under. Same ids, same handle; any other
 * ids, an unrelated one; and a handle that was not made here fails the MAC
 * check instead of decrypting to four arbitrary numbers.
 *
 * What it does not hide: that two cards are the same recipe. That is the point.
 */

export type RecipeIds = [number, number, number, number]

export interface HandleKeys {
  mac: CryptoKey
  enc: CryptoKey
}

const TAG_BYTES = 16
const HANDLE_RE = /^[A-Za-z0-9_-]{43}$/
const MAX_ID = 0xffffffff

async function derive(secret: Uint8Array, label: string): Promise<ArrayBuffer> {
  const base = await crypto.subtle.importKey('raw', secret as BufferSource, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return crypto.subtle.sign('HMAC', base, new TextEncoder().encode(label))
}

/** Two independent keys from one secret, so the MAC key never encrypts. */
export async function importHandleKeys(secret: string): Promise<HandleKeys> {
  if (secret.length < 32) throw new Error('RECIPE_HANDLE_KEY must be at least 32 characters')
  const raw = new TextEncoder().encode(secret)
  const [macRaw, encRaw] = await Promise.all([derive(raw, 'recipe-handle:mac'), derive(raw, 'recipe-handle:enc')])
  const [mac, enc] = await Promise.all([
    crypto.subtle.importKey('raw', macRaw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']),
    crypto.subtle.importKey('raw', encRaw, { name: 'AES-CTR' }, false, ['encrypt', 'decrypt']),
  ])
  return { mac, enc }
}

export function isRecipeIds(v: unknown): v is RecipeIds {
  return Array.isArray(v) && v.length === 4 &&
    v.every(n => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= MAX_ID)
}

export function isHandleShaped(v: unknown): v is string {
  return typeof v === 'string' && HANDLE_RE.test(v)
}

function pack(ids: RecipeIds): Uint8Array {
  const out = new Uint8Array(16)
  const view = new DataView(out.buffer)
  ids.forEach((id, i) => view.setUint32(i * 4, id))
  return out
}

async function tagOf(keys: HandleKeys, plain: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.sign('HMAC', keys.mac, plain as BufferSource)).slice(0, TAG_BYTES)
}

function toBase64Url(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(s: string): Uint8Array {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'))
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

export async function sealRecipe(keys: HandleKeys, ids: RecipeIds): Promise<string> {
  if (!isRecipeIds(ids)) throw new Error('sealRecipe: not four token ids')
  const plain = pack(ids)
  const tag = await tagOf(keys, plain)
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-CTR', counter: tag as BufferSource, length: 64 }, keys.enc, plain as BufferSource))
  const out = new Uint8Array(TAG_BYTES + cipher.length)
  out.set(tag)
  out.set(cipher, TAG_BYTES)
  return toBase64Url(out)
}

/** The ids a handle was sealed from, or null if this server did not make it. */
export async function openHandle(keys: HandleKeys, handle: unknown): Promise<RecipeIds | null> {
  if (!isHandleShaped(handle)) return null
  let bytes: Uint8Array
  try { bytes = fromBase64Url(handle) } catch { return null }
  if (bytes.length !== TAG_BYTES + 16) return null
  const tag = bytes.slice(0, TAG_BYTES)
  const plain = new Uint8Array(await crypto.subtle.decrypt(
    { name: 'AES-CTR', counter: tag as BufferSource, length: 64 }, keys.enc, bytes.slice(TAG_BYTES) as BufferSource))
  const expected = await tagOf(keys, plain)
  let diff = 0
  for (let i = 0; i < TAG_BYTES; i++) diff |= expected[i] ^ tag[i]
  if (diff !== 0) return null
  const view = new DataView(plain.buffer)
  return [view.getUint32(0), view.getUint32(4), view.getUint32(8), view.getUint32(12)]
}
