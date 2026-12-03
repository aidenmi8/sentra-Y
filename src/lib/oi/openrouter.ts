import { isModelId, line, list, record } from './values';
import { OiError, readJson } from './transport';
import { OPENROUTER_CODE, OPENROUTER_KEY } from './openrouter-session';

export type AccountModel = { id: string; name: string };

async function getPayload(fetcher: typeof fetch, url: string, init: RequestInit, limit: number) {
  let res: Response;
  try {
    res = await fetcher(url, { ...init, cache: 'no-store', redirect: 'error' });
  } catch {
    throw new OiError('OpenRouter did not respond. Try again.', 502);
  }
  if (!res.ok) {
    void res.body?.cancel().catch(() => {});
    if (res.status === 429) throw new OiError('OpenRouter rate-limited this request.', 429);
    if (res.status === 401 || res.status === 403) throw new OiError('OpenRouter did not authorize this connection.', 401);
    if (res.status === 400) throw new OiError('OpenRouter rejected this request.', 400);
    throw new OiError('OpenRouter could not complete this request.', 502);
  }
  try { return record(await readJson(res, limit)); } catch {
    throw new OiError('OpenRouter returned an unusable response.', 502);
  }
}

export async function exchangeOpenRouterCode(code: unknown, verifier: unknown, signal: AbortSignal, fetcher = fetch) {
  if (typeof code !== 'string' || !OPENROUTER_CODE.test(code)
    || typeof verifier !== 'string' || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) {
    throw new OiError('Invalid OpenRouter authorization callback.');
  }
  const { key } = await getPayload(fetcher, 'https://openrouter.ai/api/v1/auth/keys', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: 'S256' }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
  }, 16_000);
  if (typeof key !== 'string' || !OPENROUTER_KEY.test(key)) throw new OiError('OpenRouter did not issue a usable credential.', 502);
  return key;
}

export async function listOpenRouterModels(key: string, signal: AbortSignal, fetcher = fetch, mode: 'text' | 'vision' = 'text') {
  const models = new Map<string, AccountModel>();
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(10_000)]);
  const size = 500;
  for (let offset = 0; offset < 2000; offset += size) {
    const url = new URL('https://openrouter.ai/api/v1/models/user');
    url.search = new URLSearchParams({ output_modalities: 'text', limit: String(size), offset: String(offset) }).toString();
    if (mode === 'vision') {
      url.searchParams.set('input_modalities', 'image');
      url.searchParams.set('supported_parameters', 'structured_outputs');
    }
    const result = await getPayload(fetcher, url.href, {
      method: 'GET', headers: { Authorization: `Bearer ${key}` }, signal: deadline,
    }, 3_000_000);
    if (!Array.isArray(result.data)) throw new OiError('OpenRouter returned an unusable model catalog.', 502);
    for (const entry of result.data) {
      const r = record(entry);
      const arch = record(r.architecture);
      const input = list(arch.input_modalities);
      const output = list(arch.output_modalities);
      if (!isModelId(r.id) || (input.length && !input.includes('text')) || (output.length && !output.includes('text'))) continue;
      if (mode === 'vision' && (!input.includes('text') || !input.includes('image') || !output.includes('text')
        || !list(r.supported_parameters).includes('structured_outputs'))) continue;
      models.set(r.id, { id: r.id, name: line(r.name, 120) || r.id });
    }
    if (result.data.length < size) break;
  }
  return [...models.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}
