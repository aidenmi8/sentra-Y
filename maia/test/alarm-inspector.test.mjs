import test from 'node:test';
import assert from 'node:assert/strict';
import {makeReader} from '../operations.mjs';
import {fixture} from '../fixture.mjs';
import {resolveAlarmPort,alarmEventScope} from '../../src/lib/maia-alarm.ts';

const at='2026-12-06T13:00:00Z';
test('alarm projection retains only the scope fields needed for a read-only inspection',async()=>{
  const raw={id:'a',portId:'w7',nodeId:'r1',siteName:'Site A',deviceId:'d',intfId:'i',subIntfId:'sub',portName:'Port 7',
    details:{linkId:'l1',sensitive:'DO_NOT_EXPOSE'},acknowledgedNote:'DO_NOT_EXPOSE',acknowledgedUserEmail:'DO_NOT_EXPOSE'};
  const read=makeReader(async()=>({items:[raw],pageInfo:{hasMore:false}}));
  const {items:[a]}=await read('alarms');assert.equal(a.portId,'w7');assert.equal(a.linkId,'l1');assert.equal(a.siteName,'Site A');
  assert.equal(a.subIntfId,'sub');assert.doesNotMatch(JSON.stringify(a),/DO_NOT_EXPOSE/);
});
test('typed inventory matches resolve the port and connected links, never from a name or router alone',async()=>{
  const read=makeReader(fixture),router=await read('router',{id:'r1'});
  for(const selectors of [{portId:'w7'},{intfId:'wan1',portId:'1'},{portId:'wan1',intfId:'not-in-inventory',subIntfId:'missing'}])
    assert.ok(resolveAlarmPort({nodeId:'r1',...selectors},router));
  for(const selectors of [{portName:'Port 7'},{portId:'unknown',intfId:'wan1'},{portId:'w7',intfId:'wan1'},{nodeId:'other',portId:'w7'},{}])
    assert.equal(resolveAlarmPort({nodeId:'r1',...selectors},router),null);
  const port=resolveAlarmPort({nodeId:'r1',portId:'w7'},router);
  const links=(await read('connections',{node:'r1'})).items.filter(l=>[l.a,l.z].some(e=>e.nodeId==='r1'&&port.refs.includes(e.ref)));
  assert.deepEqual(links.map(l=>l.id),['l1']);
});
test('related events prefer an explicit link, never infer scope from a display label',()=>{
  for(const [fields,expected] of [[{linkId:'l',nodeId:'r'},'linkId'],[{nodeId:'r',siteId:'s'},'nodeId'],[{siteId:'s'},'siteId'],[{deviceId:'d'},'deviceId']])
    assert.equal(alarmEventScope({time:at,...fields}).scope,expected);
  assert.equal(alarmEventScope({time:at,portName:'P1'}),null);
  assert.equal(alarmEventScope({time:'invalid',nodeId:'r'}),null);
});
test('event correlation is a bounded scoped GET; no global fallback, raw details, or cursor drift',async()=>{
  const calls=[];const read=makeReader(async(...args)=>{calls.push(args);return {events:[{id:'e1',message:'Changed',timestamp:at,details:{private:'hidden'}}],hasMore:calls.length===1,nextCursor:'n'};});
  for(const args of [{time:at},{scope:'orgId',target:'org',time:at},{scope:'nodeId',target:'x',time:'bad'}])
    await assert.rejects(read('alarmEvents',args),{status:400});
  assert.equal(calls.length,0);
  const scope={scope:'nodeId',target:'r1',time:at};
  const page=await read('alarmEvents',scope);await read('alarmEvents',{...scope,cursor:page.next});
  assert.deepEqual(calls[0],['GET','events',{nodeId:'r1',startTime:'2026-12-06T12:30:00.000Z',endTime:'2026-12-06T13:30:00.000Z',limit:'25'}]);
  assert.deepEqual(calls[1][2],{...calls[0][2],after:'n'});
  assert.equal(page.items[0].time,at);assert.doesNotMatch(JSON.stringify(page),/hidden/);
});
