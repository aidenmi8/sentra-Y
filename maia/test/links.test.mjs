import test from 'node:test';
import assert from 'node:assert/strict';
import { makeReader } from '../operations.mjs';
import { fixture } from '../fixture.mjs';

const router={id:'r1',name:'West',switchPorts:[{id:'sw1',switchPortIndex:7,switchPortName:'Port 7',switchPortTransportType:'fiber'}],
  interfaces:[{id:'eth1',portId:'Ethernet 1',subInterfaces:[{id:'v20'}]}]};
const link={id:'L',name:'Metro',transportType:'internet',source:{endpointType:'switchport',endpointId:'sw1',switchPortLinkEndpoint:{nodeId:'r1'}},
  dest:{endpointType:'subinterface',endpointId:'v20',subInterfaceLinkEndpoint:{nodeId:'r1'}}};
test('a link resolves both ends by exact typed IDs; same-router reads are deduplicated',async()=>{
  const calls=[];
  const read=makeReader(async(m,p)=>{calls.push([m,p]);return p==='config/link/L'?link:router;});
  const detail=await read('connection',{id:'L'});
  assert.deepEqual(calls,[['GET','config/link/L'],['GET','config/msp/edgeNode/r1']]);
  assert.equal(detail.transport,'internet');
  assert.equal(detail.a.portName,'Port 7');assert.equal(detail.z.portName,'Ethernet 1');
  assert.notEqual(detail.a.portKey,detail.z.portKey);
});
test('missing, ambiguous or unpermitted inventories and external ends never invent a port',async()=>{
  for(const node of [{...router,switchPorts:[...router.switchPorts,...router.switchPorts]},null,{id:'different'}]){
    const read=makeReader(async(m,p)=>p==='config/link/L'?{...link,dest:{endpointType:'externalProvider',name:'Carrier'}}:
      node??Promise.reject(new Error('private error text')));
    const d=await read('connection',{id:'L'});assert.equal(d.a.portKey,null);assert.equal(d.z.portName,null);
    assert.doesNotMatch(JSON.stringify(d),/private error text/);
  }
});
test('scoped inventory sends supported filters and cursor; location names alone cannot establish membership',async()=>{
  const calls=[];const read=makeReader(async(m,p,q)=>{calls.push([m,p,q]);return p==='config/link'?{links:[link],hasMore:true,nextCursor:'next'}:
    {nodes:[{id:'r1',locationId:'loc'},{id:'r2',locationId:'other'}],hasMore:false};});
  const page=await read('connections',{node:'r1',cursor:'cursor'});
  assert.equal(page.items.length,1);assert.equal(page.next,'next');assert.equal(calls[0][2]['nodeId[eq]'],'r1');
  assert.equal(calls[0][2].cursor,'cursor');assert.ok(!('transport[eq]' in calls[0][2]));
  const routers=await read('locationRouters',{id:'loc',name:'HQ'});
  assert.deepEqual(routers.items.map(r=>r.id),['r1']);assert.equal(calls[1][2]['locationName[eq]'],'HQ');
});
test('site, location, router, port and either transport lead to the same pair of endpoints',async()=>{
  const read=makeReader(fixture);
  const site=(await read('sites'))[0], loc=(await read('locations')).items[0];
  assert.deepEqual(site.location,loc);
  const routers=(await read('locationRouters',loc)).items;
  assert.equal(routers.length,2);
  const router=await read('router',{id:site.nodeId});
  const list=await read('connections',{node:router.id});
  assert.deepEqual(list.items.map(l=>l.transport).sort(),['fiber','internet']);
  for(const summary of list.items){
    const detail=await read('connection',{id:summary.id}), far=await read('router',{id:detail.z.nodeId});
    assert.equal(router.ports.find(p=>p.refs.includes(summary.a.ref)).key,detail.a.portKey);
    assert.equal(far.ports.find(p=>p.key===detail.z.portKey).label,detail.z.portName);
    assert.ok((await read('connections',{node:far.id})).items.some(l=>l.id===summary.id));
  }
});
test('an NNI uses its explicit local attachment; names do not identify a physical port',async()=>{
  const read=makeReader(async(m,p)=>p==='config/link/L'?{...link,source:{endpointType:'nni',endpointId:'nni1',
    nniEndpoint:{endpointType:'switchport',endpointId:'sw1',nodeId:'r1'}},dest:{...link.source,endpointId:'unrelated',name:'Port 7'}}:router);
  const detail=await read('connection',{id:'L'});
  assert.equal(detail.a.portName,'Port 7');assert.equal(detail.z.portName,null);
});
