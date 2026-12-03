import { askMakeModel, askOpenRouterMakeModel, MakeModelError, readVehicleCrop } from '@/lib/cameras/vehicle-make-model';
import { isModelId } from '@/lib/oi/values';
import { OPENROUTER_KEY } from '@/lib/oi/openrouter-session';

export const runtime = 'nodejs';

const json = (body: object, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export async function POST(request: Request) {
  const provider = request.headers.get('x-vision-provider') ?? 'gemini';
  if (provider !== 'openrouter' && provider !== 'gemini') return json({ error: 'Unknown vision provider.' }, 400);
  // Use only the caller's key, never the server's shared AI quota.
  const model = request.headers.get('x-vision-model') ?? '';
  const key = request.headers.get(provider === 'openrouter' ? 'x-oi-key' : 'x-gemini-key')?.trim() ?? '';
  if (provider === 'openrouter') {
    if (!OPENROUTER_KEY.test(key)) return json({ error: 'An OpenRouter connection is required.' }, 401);
    if (!isModelId(model) || !model.includes('/') || model === 'openrouter/auto') {
      return json({ error: 'Choose an OpenRouter vision model.' }, 400);
    }
  } else if (!/^[A-Za-z0-9_-]{20,200}$/.test(key)) {
    return json({ error: 'A valid Gemini API key is required.' }, 401);
  }
  try {
    const jpeg = await readVehicleCrop(request);
    const estimate = provider === 'openrouter'
      ? await askOpenRouterMakeModel(jpeg, key, model, request.signal)
      : await askMakeModel(jpeg, key, request.signal);
    return json({ estimate });
  } catch (error) {
    if (error instanceof MakeModelError) return json({ error: error.message }, error.status);
    return json({ error: 'The vision provider could not complete the check.' }, 502);
  }
}
