import { record } from './values';

const MAX_BODY = 650_000;

export class OiError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}

export async function readJson(message: Request | Response, limit: number): Promise<unknown> {
  const size = Number(message.headers.get('content-length'));
  if (size > limit) throw new OiError('Request or response is too large.', 413);
  const reader = message.body?.getReader();
  if (!reader) throw new OiError('Missing JSON body.');
  const decoder = new TextDecoder();
  let text = '', bytes = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.length;
      if (bytes > limit) {
        await reader.cancel();
        throw new OiError('Request or response is too large.', 413);
      }
      text += decoder.decode(part.value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } finally { reader.releaseLock(); }
}

export async function requestBody(request: Request, maxBody = MAX_BODY) {
  if (request.headers.get('sec-fetch-site') === 'cross-site') throw new OiError('Cross-site calls are not allowed.', 403);
  if (request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
    throw new OiError('Send application/json.', 415);
  }
  try { return record(await readJson(request, maxBody)); } catch (error) {
    if (error instanceof OiError) throw error;
    throw new OiError('Invalid JSON body.');
  }
}

export function responseJson(value: unknown, status = 200) {
  return Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } });
}

export function modelKey(request: Request) {
  const key = request.headers.get('x-oi-key')?.trim();
  if (!key || key.length > 512 || !/^[\x21-\x7e]+$/.test(key)) throw new OiError('Send your provider key in the X-OI-Key header.', 401);
  return key;
}

export function publicError(error: unknown) {
  return error instanceof OiError ? error : new OiError('OI could not complete this request.', 500);
}
