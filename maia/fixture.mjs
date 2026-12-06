// Synthetic examples only; this mode never contacts Maia.
import { Fault } from './operations.mjs';
export async function fixture(method,path,q={}) {
  if(method!=='GET') throw new Fault(403,'Fixture is read-only.');
  const ids=['r1','r2','r3','r4'], names=['Miami hub','San Juan hub','Miami standby','Awaiting location'];
  const locations=[{id:'miami',name:'Miami'},{id:'sj',name:'San Juan'}];
  const sites=ids.map((nodeId,i)=>({id:'s'+(i+1),name:names[i],nodeId,pbcLocation:[locations[0],locations[1],locations[0],null][i]}));
  const end=(nodeId,endpointId)=>({endpointId,endpointType:'switchport',switchPortLinkEndpoint:{nodeId,nodeName:names[ids.indexOf(nodeId)]}});
  const links=[
    {id:'l1',name:'Caribbean transit',transportType:'internet',linkType:'internal',overallState:'unhealthy',source:end('r1','w7'),dest:end('r2','e4')},
    {id:'l2',name:'Miami backup',transportType:'fiber',linkType:'internal',overallState:'healthy',source:end('r1','w8'),dest:end('r3','b1')},
  ];
  const alarm={id:'a1',severity:'high',type:'linkDown',message:'Fixture: transit port link is down',nodeId:'r1',siteId:'s1',portId:'w7',portName:'Port 7',raisedAt:new Date(Date.now()-90000).toISOString()};
  const event={id:'e1',nodeId:'r1',siteId:'s1',type:'linkChange',message:'Fixture: link state changed',timestamp:alarm.raisedAt};
  if(path==='config/nodeTopology')return {nodes:ids.map((id,i)=>({id,type:'node',node:{name:names[i],location:[{latitude:25.77,longitude:-80.19},{latitude:18.46,longitude:-66.11},{latitude:25.77,longitude:-80.19},null][i]}})),edges:[{id:'e-link',src:'r1',dst:'r2',link:{id:'l1',name:'Caribbean transit',overallState:'unhealthy'}}]};
  if(path==='config/sites')return sites;
  if(path==='config/msp/location')return {locations,hasMore:false};
  if(path==='config/link')return {links:links.filter(l=>(!q['nodeId[eq]']||[l.source,l.dest].some(e=>e.switchPortLinkEndpoint.nodeId===q['nodeId[eq]']))&&(!q['transport[eq]']||q['transport[eq]']===l.transportType)),hasMore:false};
  if(path==='config/link/l1'||path==='config/link/l2')return links.find(l=>path==='config/link/'+l.id);
  if(path==='alarms/count')return {acknowledged:0,unacknowledged:1};
  if(path==='alarms')return {items:(!q.nodeId||q.nodeId==='r1')&&(!q.siteId||q.siteId==='s1')&&(!q['severity[eq]']||q['severity[eq]']==='high')&&q['acknowledged[eq]']!=='true'?[alarm]:[],pageInfo:{hasMore:false}};
  if(path==='events')return {events:(!q.nodeId||q.nodeId==='r1')&&(!q.siteId||q.siteId==='s1')&&(!q.linkId||q.linkId==='l1')&&!q.deviceId&&
    (!q.startTime||event.timestamp>=q.startTime)&&(!q.endTime||event.timestamp<=q.endTime)&&(!q.type||q.type===event.type)?[event]:[],hasMore:false};
  if(path==='events/e1')return event;
  if(path==='events/types')return {types:[{type:event.type}]};
  if(path==='config/msp/edgeNode')return {nodes:sites.filter(s=>!q['locationName[eq]']||q['locationName[eq]']===s.pbcLocation?.name)
    .slice(0,Number(q.limit??100)).map(s=>({id:s.nodeId,name:s.name,locationId:s.pbcLocation?.id})),hasMore:false};
  if(path.startsWith('config/msp/edgeNode/')){
    const node=path.split('/').pop(), inventory={r1:[['w7',7,'internet'],['w8',8,'fiber']],r2:[['e4',4,'internet']],r3:[['b1',1,'fiber']]};
    return {id:node,name:names[ids.indexOf(node)],location:sites.find(s=>s.nodeId===node)?.pbcLocation,operationStatus:'ready',interfaces:[{id:'wan1',portId:'1',interfaceType:'fabric',speed:1000}],
      switchPorts:(inventory[node]??[]).map(([id,index,transport])=>({id,switchPortName:'Port '+index,switchPortIndex:index,switchPortTransportType:transport}))};
  }
  if(path==='config/link/l2/paths')return {pathGroups:[],hasMore:false};
  if(path==='config/link/l1/paths')return {pathGroups:[{groupId:'g1',name:'Primary route',pathsConfig:[{pathId:'p1',overallState:'active'}]}]};
  if(path==='config/path/p1/topology')return {nodes:ids.slice(0,2).map(id=>({id,type:'node'})),edges:[{source:'r1',target:'r2'}]};
  if(path==='stats/catalog')return Object.fromEntries(['intf-rx-bytes','intf-tx-bytes','path-latency','path-jitter','path-loss','path-rx-bytes','path-tx-bytes'].map(name=>[name,{name,type:name.endsWith('bytes')?'counter':'gauge',queryRequiredLabels:name.startsWith('intf')?['nodeId','intfId']:['nodeId','pathId']}]));
  if(path.endsWith('/latest')){
    if(q.name!=='node-connected')throw new Fault(400,'Expected the node-connected metric.');
    return {stats:[{name:q.name,value:1,timestamp:new Date().toISOString(),labels:[]}]};
  }
  if(path.startsWith('stats/timeseries/'))return [{labels:[],data:Array.from({length:12},(_,i)=>({timestamp:new Date(Date.now()-(11-i)*300000).toISOString(),value:path.endsWith('Bytes')?1e8*(i+1)**1.1:12+i%4}))}];
  throw new Fault(404,'Not in fixture.');
}
