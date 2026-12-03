import { record } from './values';

export const OPENROUTER_CALLBACK = '/oi/openrouter/callback';
const PENDING = 'sentra.oi.openrouter.pending';
const CONNECTED = 'sentra.oi.openrouter.connection';
const CALLBACK_TTL = 10 * 60_000;
const SESSION_TTL = 24 * 60 * 60_000;
type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const PKCE = /^[A-Za-z0-9_-]{43}$/;
export const OPENROUTER_CODE = /^[!-~]{1,1024}$/;
export const OPENROUTER_KEY = /^sk-or-[A-Za-z0-9_-]{12,506}$/;

function encode(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function stored(storage: StorageLike, slot: string) {
  try { return record(JSON.parse(storage.getItem(slot) ?? 'null')); } catch { return {}; }
}

function recent(at: unknown, now: number, ttl: number) {
  return typeof at === 'number' && at <= now && now - at < ttl;
}

function mapPath(from: URLSearchParams) {
  const params = new URLSearchParams();
  for (const name of ['lat', 'lon', 'zoom', 'layers']) {
    const v = from.get(name);
    if (v && v.length <= 500) params.set(name, v);
  }
  return params.size ? '/?' + params : '/';
}

export async function prepareOpenRouter(
  storage: StorageLike, current: URL, webCrypto: Crypto, now = Date.now(), consumer: 'oi' | 'camera' = 'oi',
) {
  if (current.protocol !== 'https:' &&
    !(current.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(current.hostname))) {
    throw new Error('OpenRouter sign-in requires HTTPS or localhost.');
  }
  const state = encode(webCrypto.getRandomValues(new Uint8Array(32)));
  const verifier = encode(webCrypto.getRandomValues(new Uint8Array(32)));
  const challenge = encode(new Uint8Array(await webCrypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  storage.setItem(PENDING, JSON.stringify({ state, verifier, at: now, returnTo: mapPath(current.searchParams), consumer }));
  const url = new URL('https://openrouter.ai/auth');
  url.search = new URLSearchParams({
    callback_url: new URL(OPENROUTER_CALLBACK, current.origin).href,
    code_challenge: challenge, code_challenge_method: 'S256', state,
    key_label: 'Sentra Mi8 OI', expiration: '1-day', limit: '5',
  }).toString();
  return url;
}

export function takeOpenRouterCallback(storage: StorageLike, query: URLSearchParams, now = Date.now()) {
  const pending = stored(storage, PENDING);
  const state = query.get('state');
  const code = query.get('code');
  if (!state || !PKCE.test(state) || state !== pending.state) return null;
  storage.removeItem(PENDING);
  if (!code || query.getAll('code').length !== 1 || query.getAll('state').length !== 1 || query.has('error')
    || !OPENROUTER_CODE.test(code) || typeof pending.verifier !== 'string' || !PKCE.test(pending.verifier)
    || !recent(pending.at, now, CALLBACK_TTL)) return null;
  const returnTo = typeof pending.returnTo === 'string' && pending.returnTo.startsWith('/?')
    ? mapPath(new URLSearchParams(pending.returnTo.slice(2))) : '/';
  return { code, verifier: pending.verifier, returnTo, consumer: pending.consumer === 'camera' ? 'camera' : 'oi' };
}

export function readOpenRouterSession(storage: StorageLike, now = Date.now()) {
  const { key, at } = stored(storage, CONNECTED);
  return typeof key === 'string' && OPENROUTER_KEY.test(key) && recent(at, now, SESSION_TTL) ? key : '';
}

export function saveOpenRouterSession(storage: StorageLike, key: string, now = Date.now()) {
  if (!OPENROUTER_KEY.test(key)) throw new Error('OpenRouter did not issue a usable credential.');
  storage.setItem(CONNECTED, JSON.stringify({ key, at: now }));
}

export function clearOpenRouterSession(storage: StorageLike) {
  storage.removeItem(CONNECTED);
  storage.removeItem(PENDING);
}
