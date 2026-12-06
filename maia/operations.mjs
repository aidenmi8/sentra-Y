import { portInventory, connection, connectionDetail } from './ports.mjs';
export const metrics = {
  intfRxBytes: 'intf-rx-bytes', intfTxBytes: 'intf-tx-bytes', pathRxBytes: 'path-rx-bytes',
  pathTxBytes: 'path-tx-bytes', pathLatency: 'path-latency', pathLoss: 'path-loss', pathJitter: 'path-jitter',
};
export const implemented = new Set([
  ...['config/nodeTopology', 'config/sites', 'config/msp/edgeNode/{nodeId}', 'config/link/{linkId}/paths',
    'config/path/{pathId}/topology', 'config/msp/location', 'config/link', 'config/link/{linkId}', 'alarms', 'alarms/count', 'events', 'events/{eventId}', 'stats/catalog',
    'config/msp/edgeNode', 'events/types', 'stats/node/{nodeId}/latest', ...Object.keys(metrics).map(m => 'stats/timeseries/' + m)].map(p => 'GET /api/v1/' + p),
]);
export class Fault extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export function required(value, max = 200) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Fault(400, 'Invalid field.');
  return value.trim();
}
export function id(value) {
  const s = required(value);
  if (!/^[\w:-]+$/.test(s)) throw new Fault(400, 'Invalid identifier.');
  return s;
}
export function array(value) {
  if (!Array.isArray(value)) throw new Fault(502, 'Unexpected Maia response.');
  return value;
}
function alarmContext(alarm) {
  const fields = ['nodeName','siteName','deviceId','portId','portName','intfId','intfName','subIntfId','subIntfName'];
  const context = Object.fromEntries(fields.filter(k=>typeof alarm[k]==='string' && alarm[k].trim()).map(k=>[k,alarm[k]]));
  const links = new Set([alarm.linkId,alarm.details?.linkId,alarm.details?.fabricLinkId].filter(v=>typeof v==='string' && /^[\w:-]{1,200}$/.test(v)));
  if(links.size===1)context.linkId=[...links][0];
  return context;
}
function alarmEventQuery(args) {
  if(!['nodeId','siteId','deviceId','linkId'].includes(args.scope)) throw new Fault(400,'Missing event scope.');
  const time=Date.parse(required(args.time)), period=30*60*1000;
  if(!Number.isFinite(time)||Math.abs(time)>8.64e15-period)throw new Fault(400,'Invalid alarm time.');
  return {[args.scope]:id(args.target),startTime:new Date(time-period).toISOString(),endTime:new Date(time+period).toISOString(),limit:'25'};
}
export function topology(raw) {
  const nodes = array(raw.nodes).map(n => {
    const meta = n.node ?? n.externalFabric ?? n.externalMsp ?? {};
    const lat = meta.location?.latitude, lon = meta.location?.longitude;
    return { id: id(n.id), type: n.type, name: meta.name || n.id,
      point: Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? [lon, lat] : null };
  });
  const edges = array(raw.edges).map(e => ({ id: id(e.id), from: e.src, to: e.dst, name: e.link?.name || e.id,
    linkId: e.link?.id ?? null, state: e.link?.overallState ?? 'no_data', remote: !!e.remote }));
  return { nodes, edges };
}
// Never bridge an arbitrary URL, query, HTTP method, or upstream response body.
export function makeReader(call, dashboardTemplate) {
  return async (action, args = {}) => {
    const get = (p, q) => call('GET', p, q);
    if (action === 'routerSample') {
      const nodes = array((await get('config/msp/edgeNode',{limit:'1'})).nodes);
      return {id:nodes.length?id(nodes[0].id):null};
    }
    if (action === 'eventTypes') return {count:array((await get('events/types')).types).length};
    if (action === 'topology') return topology(await get('config/nodeTopology'));
    if (action === 'sites') return array(await get('config/sites')).map(s => ({ id: s.id, nodeId: s.nodeId, name: s.name || s.id,
      location:s.pbcLocation?.id && s.pbcLocation.name ? {id:s.pbcLocation.id,name:s.pbcLocation.name}:null }));
    if (action === 'connection') {
      const key=id(args.id),raw=await get('config/link/'+key);
      if(raw.id!==key)throw new Fault(502,'Unexpected link in Maia response.');
      return connectionDetail(raw,async node=>get('config/msp/edgeNode/'+id(node)));
    }
    if (['connections','locations','locationRouters'].includes(action)) {
      const q={limit:'100'};
      if(args.cursor)q.cursor=required(args.cursor,4096);
      let raw,items;
      if(action==='connections'){
        if(args.node)q['nodeId[eq]']=id(args.node);
        if(args.transport){
          if(!['internet','fiber'].includes(args.transport))throw new Fault(400,'Unknown transport filter.');
          q['transport[eq]']=args.transport;
        }
        raw=await get('config/link',q);items=array(raw.links).map(connection);
      }else if(action==='locations'){
        raw=await get('config/msp/location',q);items=array(raw.locations).map(l=>({id:l.id,name:l.name||l.id}));
      }else{
        const location=id(args.id);q['locationName[eq]']=required(args.name);
        raw=await get('config/msp/edgeNode',q);items=array(raw.nodes).filter(n=>n.locationId===location).map(n=>({id:n.id,name:n.name||n.id}));
      }
      if(raw.hasMore&&(!raw.nextCursor||raw.nextCursor===q.cursor))throw new Fault(502,'Invalid inventory cursor.');
      return {items,next:raw.hasMore?raw.nextCursor:null};
    }
    if (action === 'counts') {
      const c = await get('alarms/count');
      if (![c.acknowledged,c.unacknowledged].every(n=>Number.isSafeInteger(n)&&n>=0)) throw new Fault(502,'Invalid alarm counts.');
      return { acknowledged: c.acknowledged, unacknowledged: c.unacknowledged };
    }
    if (action === 'alarmLocations') {
      const byNode = Object.create(null), bySite = Object.create(null), seen = new Set(), cursors=new Set();
      let cursor;
      for(let page=0;page<10;page++){
        const raw=await get('alarms',cursor?{limit:'100',cursor}:{limit:'100'});
        for(const a of array(raw.items)){
          if(seen.has(a.id)) continue; seen.add(a.id);
          if(a.nodeId) byNode[a.nodeId]=(byNode[a.nodeId]??0)+1;
          else if(a.siteId) bySite[a.siteId]=(bySite[a.siteId]??0)+1;
        }
        if(!raw.pageInfo) throw new Fault(502,'Missing alarm page metadata.');
        if(!raw.pageInfo.hasMore)return {byNode,bySite,partial:false};
        cursor=raw.pageInfo.nextCursor;if(!cursor||cursors.has(cursor))break;cursors.add(cursor);
      }
      return {byNode,bySite,partial:true};
    }
    if (action === 'alarms' || action === 'events' || action === 'alarmEvents') {
      const alarms = action === 'alarms', related = action === 'alarmEvents', q = related ? alarmEventQuery(args) : {limit:'100'};
      if (!related && args.limit !== undefined) {
        if (!Number.isInteger(args.limit) || args.limit < 1 || args.limit > 100) throw new Fault(400,'Invalid page size.');
        q.limit=String(args.limit);
      }
      if (!related && args.node) q.nodeId = id(args.node);
      if (!related && args.site) q.siteId = id(args.site);
      if (args.cursor) q[alarms ? 'cursor' : 'after'] = required(args.cursor,4096);
      if (alarms && ['critical','high','medium','low'].includes(args.severity)) q['severity[eq]'] = args.severity;
      if (alarms && typeof args.ack === 'boolean') q['acknowledged[eq]'] = String(args.ack);
      if (action==='events' && args.type) q.type = required(args.type);
      const raw = await get(alarms?'alarms':'events',q), info = alarms ? raw.pageInfo : raw;
      if (!info || (info.hasMore && (!info.nextCursor || info.nextCursor===args.cursor))) throw new Fault(502,'Incomplete page metadata.');
      return { items: array(alarms ? raw.items : raw.events).map(e => ({ id: e.id, nodeId:e.nodeId, siteId:e.siteId,
        type:e.type, message:e.message, severity:e.severity, ack:!!e.acknowledgedAt, time:e.raisedAt ?? e.timestamp, ...(alarms?alarmContext(e):{}) })),
        next:info.hasMore ? info.nextCursor : null };
    }
    if (action === 'event') {
      const e = await get('events/' + id(args.id));
      return {id:e.id,message:e.message,type:e.type,time:e.timestamp,nodeId:e.nodeId,siteId:e.siteId};
    }
    if (action === 'router') {
      const n = await get('config/msp/edgeNode/' + id(args.id));
      const template = dashboardTemplate;
      let url = null;
      if (template && template.includes('{nodeId}')) {
        const dash = new URL(template.replace('{nodeId}',encodeURIComponent(id(args.id))));
        if (dash.protocol === 'https:' && !dash.username && !dash.password) url = dash.href;
      }
      if(n.id!==args.id)throw new Fault(502,'Unexpected router in Maia response.');
      return { id:n.id, name:n.name, locationName:n.location?.name || n.locationId || null, ports:portInventory(n), status:typeof n.operationStatus === 'string' ? n.operationStatus : null,
        interfaces:array(n.interfaces ?? []).map(i=>({id:i.id,port:i.portId,type:i.interfaceType,mbps:i.speed || null})), url };
    }
    if (action === 'latest') {
      const raw = await get('stats/node/' + id(args.id) + '/latest', {name:'node-connected'});
      return array(raw.stats).map(s=>({name:s.name,time:s.timestamp,value:s.value}));
    }
    if (action === 'paths') {
      const raw = await get('config/link/' + id(args.id) + '/paths',args.cursor ? {cursor:required(args.cursor,4096)} : {});
      return {items:array(raw.pathGroups).flatMap(g=>array(g.pathsConfig ?? []).map(p=>({
        id:p.pathId,group:g.name || g.groupId,state:p.overallState}))),next:raw.hasMore ? raw.nextCursor : null};
    }
    if (action === 'path') {
      const raw = await get('config/path/' + id(args.id) + '/topology');
      if (raw.error) throw new Fault(502,'Maia could not resolve this path.');
      return {nodes:array(raw.nodes).map(n=>({id:n.id,type:n.type})),edges:array(raw.edges).map(e=>({from:e.source,to:e.target}))};
    }
    if (action === 'catalog' || action === 'history') {
      const cat = await get('stats/catalog');
      if (!cat || typeof cat !== 'object' || Array.isArray(cat)) throw new Fault(502,'Invalid metric catalog.');
      const supported = Object.entries(metrics).flatMap(([route,name])=>{
        const entry = cat[name]; return entry && Array.isArray(entry.queryRequiredLabels)
          ? [{route,name,kind:entry.type,required:entry.queryRequiredLabels}] : [];
      });
      if (action === 'catalog') return supported;
      const metric = supported.find(m=>m.route === args.metric);
      const labels = Object.fromEntries(['nodeId','intfId','pathId'].filter(k=>args[k]).map(k=>[k,id(args[k])]));
      if (!metric || !labels.nodeId || metric.required.some(k=>!labels[k])) throw new Fault(400,'Unsupported metric or missing scope.');
      const result = array(await get('stats/timeseries/'+metric.route,{...labels,window:'5m'}));
      return result.map(series=>({points:array(series.data).map(p=>({time:p.timestamp,value:p.value})),labels:series.labels??[]}));
    }
    throw new Fault(404,'Unknown read operation.');
  };
}
