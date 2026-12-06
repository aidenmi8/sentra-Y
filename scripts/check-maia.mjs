// Report aggregate evidence of an authenticated read, never identifiers or credentials.
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

async function read(action, args={}) {
  const res = await fetch('http://localhost:3006/network', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(16000),
    headers: {origin: 'http://localhost:3005', 'content-type': 'application/json', 'x-sentra-network': '1'},
    body: JSON.stringify({action,...args}),
  });
  if (!res.ok) {
    const reason = {401:'API key invalid or revoked.',403:['counts','alarms'].includes(action)?'Missing common:alarm:read permission.':'Permission denied.',429:'Provider rate limit.',503:'Check connector configuration.'}[res.status];
    throw Object.assign(new Error('HTTP '+res.status+' '+(reason || 'Read failed.')),{status:res.status});
  }
  return res.json();
}
export async function check(mode, call=read, log=console.log, wait=false) {
  if(!['fixture','live'].includes(mode)) throw new Error('Expected live or fixture.');
  let status;
  for(let n=0;;n++){
    try{status=await call('status');break;}catch(e){
      if(!wait||n>=9||e.cause?.code!=='ECONNREFUSED') throw e;
      await delay(500);
    }
  }
  if(status.mode!==mode || status.upstreamWrites!==false) throw new Error('Wrong connector mode or write policy. No provider read performed.');
  let partial=false;
  async function probe(action,label,describe,args) {
    try{const value=await call(action,args);log(mode+' '+label+' OK: '+describe(value));return value;}
    catch(e){
      // A role can lack one scope but still have access to other dashboard data.
      if(![403,404,502,504].includes(e.status))throw new Error(label+': '+e.message);
      partial=true;log(label+': '+e.message);return null;
    }
  }
  const counts=await probe('counts','alarm counts',v=>v.acknowledged+' acknowledged, '+v.unacknowledged+' unacknowledged');
  if(counts)await probe('alarms','alarm page',v=>v.items.length+' returned',{limit:5});
  const sample=await probe('routerSample','MSP inventory',v=>v.id?'one router available':'empty');
  await probe('eventTypes','event catalog',v=>v.count+' event types');
  if(sample?.id)await probe('latest','router telemetry (node-connected)',v=>v.length?v.length+' observation(s)':'no samples reported for this router',{id:sample.id});
  else log('Telemetry skipped: no accessible sample router.');
  await probe('topology','map topology',g=>g.nodes.length+' nodes, '+g.nodes.filter(n=>n.point).length+' located, '+g.edges.length+' logical links');
  if(partial)throw new Error('Not all reads succeeded. Review the individual results above.');
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {await check(process.argv[2]??'live',read,console.log,process.argv.includes('--wait'));}
  catch(e){console.error('Maia connection check failed:',e.message);process.exitCode=1;}
}
