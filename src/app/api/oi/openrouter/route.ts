import { exchangeOpenRouterCode, listOpenRouterModels } from '@/lib/oi/openrouter';
import { modelKey, OiError, publicError, requestBody, responseJson } from '@/lib/oi/transport';

export const runtime = 'nodejs';
let active = 0;

export async function POST(request: Request) {
  try {
    const body = await requestBody(request, 4096);
    if (body.action !== 'exchange' && body.action !== 'models' && body.action !== 'vision-models') {
      throw new OiError('Unknown OpenRouter action.');
    }
    if (active >= 4) throw new OiError('OpenRouter connections are busy. Try again.', 429);
    active++;
    try {
      if (body.action === 'exchange') {
        const key = await exchangeOpenRouterCode(body.code, body.verifier, request.signal);
        return responseJson({ key });
      }
      const mode = body.action === 'vision-models' ? 'vision' : 'text';
      return responseJson({ models: await listOpenRouterModels(modelKey(request), request.signal, fetch, mode) });
    } finally {
      active--;
    }
  } catch (error) {
    const failure = publicError(error);
    return responseJson({ error: failure.message }, failure.status);
  }
}
