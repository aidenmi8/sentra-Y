import { readFile } from 'node:fs/promises';
import { Fault } from './operations.mjs';

export const productionOrigin = 'https://prod.maiaedge.io';
export const configuredOrigin = env => env.MAIA_BASE_URL || env.MAIA_API_ORIGIN || productionOrigin;

export function baseUrl(raw = productionOrigin) {
  let url;
  try { url = new URL(raw); } catch { throw new Fault(503,'Configure the Maia HTTPS base URL.'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new Fault(503,'Invalid Maia base URL.');
  url.pathname = url.pathname.replace(/\/+$/, '').replace(/\/api\/v1$/, '') + '/api/v1/';
  return url;
}
async function readCredential(env) {
  try { return await readFile('/run/secrets/maia/read-key','utf8'); }
  catch (e) { if (e.code === 'ENOENT' && env.MAIA_API_KEY) return env.MAIA_API_KEY; throw e; }
}
export function liveClient(env, transport = fetch, secret = () => readCredential(env)) {
  return async (method, path, query = {}) => {
    if (method !== 'GET') throw new Fault(403,'Production writes are disabled.');
    const base = baseUrl(configuredOrigin(env));
    const url = new URL(path,base);
    if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) throw new Fault(400,'Invalid route.');
    if (env.MAIA_AUTH_HEADER && !/^Authorization$/i.test(env.MAIA_AUTH_HEADER))
      throw new Fault(503,'Reconfigure this legacy connection for Maia Bearer authentication.');
    let credential;
    try { credential = (await secret()).trim(); } catch { throw new Fault(503,'Read-only credential is not mounted.'); }
    // Older profiles may contain the full Authorization header value.
    const token = credential.replace(/^Bearer +/i,'');
    if (!/^[\x21-\x7e]+$/.test(token) || /^Bearer$/i.test(token)) throw new Fault(503,'Invalid read-only key format.');
    url.search = new URLSearchParams(query).toString();
    try {
      const res = await transport(url,{method, headers:{Accept:'application/json',Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(12000)});
      if (!res.ok) { await res.body?.cancel(); throw new Fault(res.status === 401 || res.status === 403 || res.status === 429 ? res.status : 502,
        res.status===403?(path==='alarms'||path==='alarms/count'?'Maia permission required: common:alarm:read.':'Maia denied access to this resource.'):res.status===401?'Maia API key invalid or revoked.':res.status===429?'Maia rate limit reached.':'Maia request failed.'); }
      const chunks=[]; let size=0;
      for await (const chunk of res.body) { size+=chunk.length; if(size>8_000_000) throw new Fault(502,'Maia response exceeds local limit.'); chunks.push(chunk); }
      return JSON.parse(Buffer.concat(chunks).toString());
    } catch (e) { if(e instanceof Fault) throw e; throw new Fault(502,'Maia did not return a usable response.'); }
  };
}
