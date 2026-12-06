import test from 'node:test';
import assert from 'node:assert/strict';
import { check } from '../../scripts/check-maia.mjs';
import { fixture } from '../fixture.mjs';
import { makeReader } from '../operations.mjs';

const read = makeReader(fixture);
const status = {mode:'fixture',upstreamWrites:false};
test('connection proof starts with counts, limits samples and never prints the selected router ID',async()=>{
  const calls=[],lines=[];
  await check('fixture',(action,args)=>{
    calls.push([action,args]);return action==='status'?status:read(action,args);
  },line=>lines.push(line));
  assert.deepEqual(calls.map(c=>c[0]),['status','counts','alarms','routerSample','eventTypes','latest','topology']);
  assert.deepEqual(calls[2][1],{limit:5});
  assert.match(lines.at(-1),/4 nodes, 3 located, 1 logical links/);
  assert.doesNotMatch(lines.join(' '),/\br1\b|Miami hub/);
});
test('no provider calls in wrong mode, no retries after a 401',async()=>{
  let calls=[];
  await assert.rejects(check('live',action=>{calls.push(action);return status;},()=>{}),/Wrong connector mode/);
  assert.deepEqual(calls,['status']);
  calls=[];
  await assert.rejects(check('fixture',action=>{
    calls.push(action);if(action==='status')return status;
    throw Object.assign(new Error('Invalid key'),{status:401});
  },()=>{}),/alarm counts: Invalid key/);
  assert.deepEqual(calls,['status','counts']);
});
test('a missing permission is reported separately; independent reads continue; no probe for an absent router',async()=>{
  const calls=[],lines=[];
  await assert.rejects(check('fixture',action=>{
    calls.push(action);
    if(action==='status')return status;
    if(action==='counts')throw Object.assign(new Error('Permission denied'),{status:403});
    if(action==='routerSample')return {id:null};
    return read(action);
  },line=>lines.push(line)),/Not all reads succeeded/);
  assert.deepEqual(calls,['status','counts','routerSample','eventTypes','topology']);
  assert.match(lines.join(' '),/alarm counts: Permission denied/);
});
