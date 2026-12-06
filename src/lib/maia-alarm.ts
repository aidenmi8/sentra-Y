import type { Alarm, RouterInfo } from './maia-client';

// Labels and port numbers painted on the chassis are not unique identifiers.
export function resolveAlarmPort(alarm: Alarm, router?: RouterInfo) {
  if (!alarm.nodeId || router?.id !== alarm.nodeId) return null;
  const selectors = [
    // Maia also uses the interface inventory ID as portId on some routers.
    alarm.portId && ['physical:'+alarm.portId, 'switchport:'+alarm.portId, 'interface:'+alarm.portId],
    alarm.intfId && ['interface:'+alarm.intfId],
    alarm.subIntfId && ['subinterface:'+alarm.subIntfId],
  ].filter((s): s is string[] => Array.isArray(s));
  const matches = selectors.map(refs => router.ports.filter(p => refs.some(r => p.refs.includes(r))));
  const port = matches[0]?.[0];
  // Require the primary reported ID. Extra interface/subinterface IDs may be
  // absent in inventory, but must never contradict the identified port.
  return port && matches.every(rows => !rows.length || (rows.length === 1 && rows[0] === port)) ? port : null;
}

export function alarmEventScope(alarm: Alarm) {
  if (!Number.isFinite(Date.parse(alarm.time))) return null;
  for (const [scope,label] of [['linkId','link'],['nodeId','router'],['siteId','site'],['deviceId','device']] as const) {
    const target=alarm[scope];
    if(target) return {scope,target,label};
  }
  return null;
}
