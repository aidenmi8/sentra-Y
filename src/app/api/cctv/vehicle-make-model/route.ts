import { askMakeModel, MakeModelError, readVehicleCrop } from '@/lib/cameras/vehicle-make-model';

export const runtime = 'nodejs';

const json = (body: object, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export async function POST(request: Request) {
  // Use only the caller's key, never the server's shared AI quota.
  const key = request.headers.get('x-gemini-key')?.trim();
  if (!key || !/^[A-Za-z0-9_-]{20,200}$/.test(key)) return json({ error: 'A valid Gemini API key is required.' }, 401);
  try {
    const jpeg = await readVehicleCrop(request);
    const estimate = await askMakeModel(jpeg, key, request.signal);
    return json({ estimate });
  } catch (error) {
    if (error instanceof MakeModelError) return json({ error: error.message }, error.status);
    return json({ error: 'Gemini could not complete the check.' }, 502);
  }
}
