import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { isoCBOR } from '@simplewebauthn/server/helpers';
import { buildServer } from '../server.mjs';
import { baseUrl, liveClient } from '../upstream.mjs';
import { fixture } from '../fixture.mjs';
import { makeReader } from '../operations.mjs';
import { openState, operatorActions, invite, revoke } from '../operators.mjs';

const config={MAIA_BASE_URL:'https://example.invalid/gateway/api/v1/'};
test('documented production connection authenticates a counts read with exactly one Bearer prefix',async()=>{
  for(const stored of ['test-only','Bearer test-only']){
    let calls=0;
    const get=liveClient({},async(url,opts)=>{
      calls++;
      assert.equal(url.href,'https://prod.maiaedge.io/api/v1/alarms/count');
      assert.equal(opts.headers.Authorization,'Bearer test-only');
      return Response.json({acknowledged:0,unacknowledged:2});
    },async()=>stored);
    assert.deepEqual(await makeReader(get)('counts'),{acknowledged:0,unacknowledged:2});
    assert.equal(calls,1);
  }
});
test('live reads use exactly one API prefix, a private header, a timeout and no redirects',async()=>{
  const calls=[];
  const get=liveClient(config,async(url,opts)=>{calls.push({url,opts});return Response.json({nodes:[],edges:[]});},async()=>'test-only');
  assert.deepEqual(await makeReader(get)('topology'),{nodes:[],edges:[]});
  assert.equal(calls[0].url.href,'https://example.invalid/gateway/api/v1/config/nodeTopology');
  assert.equal(calls[0].opts.method,'GET');assert.equal(calls[0].opts.headers.Authorization,'Bearer test-only');
  assert.equal(calls[0].opts.redirect,'error');assert.ok(calls[0].opts.signal);
  for(const method of ['POST','PUT','PATCH','DELETE']) await assert.rejects(get(method,'alarms'),{status:403});
  await assert.rejects(get('GET','https://other.invalid/'),{status:400});
  assert.throws(()=>baseUrl('http://example.invalid'),{status:503});
  assert.equal(calls.length,1);
});
test('upstream errors and refusal never leak credential, URL, or provider response',async()=>{
  for(const code of [401,403,429,502]){
    const reader=makeReader(liveClient(config,async()=>new Response('PRIVATE-PROVIDER-DETAILS',{status:code}),async()=>'TEST-SECRET'));
    await assert.rejects(reader('topology'),e=>e.status===code&&!/PRIVATE|TEST-SECRET|example\.invalid/.test(e.message));
  }
  let contacted=false;
  const read=liveClient({...config,MAIA_AUTH_HEADER:'X-API-Key'},async()=>{contacted=true;},async()=>'bad');
  await assert.rejects(read('GET','config/sites'),{status:503});assert.equal(contacted,false);
});
test('router telemetry requests the documented node-connected metric and returns only display fields',async()=>{
  const calls=[];
  const read=makeReader(async(method,path,query)=>{
    calls.push({method,path,query});
    return {stats:[{name:'node-connected',value:0,timestamp:'2026-12-04T12:00:00Z',labels:[{name:'node_id',value:'private'}]}]};
  });
  assert.deepEqual(await read('latest',{id:'r1'}),[{name:'node-connected',value:0,time:'2026-12-04T12:00:00Z'}]);
  assert.deepEqual(calls,[{method:'GET',path:'stats/node/r1/latest',query:{name:'node-connected'}}]);
  assert.deepEqual(await makeReader(async()=>({stats:[]}))('latest',{id:'r1'}),[]);
});
test('normalized location, alerts, path and traffic reads stay in scope',async()=>{
  const read=makeReader(fixture),graph=await read('topology');
  assert.equal(graph.nodes.length,4);assert.equal(graph.nodes.filter(n=>!n.point).length,1);
  assert.deepEqual(graph.nodes[0].point,graph.nodes[2].point);
  assert.equal((await read('sites')).length,4);
  assert.equal((await read('alarmLocations')).byNode.r1,1);
  assert.deepEqual(await read('counts'),{unacknowledged:1,acknowledged:0});
  assert.equal((await read('alarms',{site:'s2'})).items.length,0);
  assert.equal((await read('events',{node:'r1'})).items[0].id,'e1');
  assert.equal((await read('router',{id:'r1'})).url,null);
  assert.equal((await read('paths',{id:'l1'})).items[0].id,'p1');
  assert.equal((await read('path',{id:'p1'})).edges[0].to,'r2');
  await assert.rejects(read('history',{nodeId:'r1',metric:'intfRxBytes'}),{status:400});
  assert.equal((await read('history',{nodeId:'r1',intfId:'wan1',metric:'intfRxBytes'}))[0].points.length,12);
  await assert.rejects(read('acknowledge',{id:'a1'}),{status:404});
});
test('queue pagination uses distinct cursor conventions and detects partial map counts',async()=>{
  const calls=[];
  const read=makeReader(async(method,path,query)=>{
    calls.push({method,path,query});
    return path==='alarms'?{items:[{id:'a1',siteId:'s1'}],pageInfo:{hasMore:true,nextCursor:'repeat'}}:{events:[],hasMore:true,nextCursor:'next'};
  });
  await read('alarms',{cursor:'a',ack:false});await read('events',{cursor:'b'});
  assert.deepEqual(calls[0].query,{limit:'100',cursor:'a','acknowledged[eq]':'false'});
  assert.deepEqual(calls[1].query,{limit:'100',after:'b'});
  const a=await read('alarmLocations');assert.equal(a.partial,true);assert.equal(a.bySite.s1,1);
});
test('connector rejects remote origins, forwarded requests and arbitrary operations',async t=>{
  const server=buildServer({MAIA_MODE:'fixture'});
  await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const headers={host:'localhost:3006',origin:'http://localhost:3005','x-sentra-network':'1','content-type':'application/json'};
  // node:http preserves the explicit Host even on clients that rewrite it in fetch.
  const {request}=await import('node:http');
  const call=(action,extra={})=>new Promise((resolve,reject)=>{
    const req=request({hostname:'127.0.0.1',port:server.address().port,path:'/network',method:'POST',headers:{...headers,...extra}},r=>{
      const chunks=[];r.on('data',c=>chunks.push(c));r.on('end',()=>resolve([r.statusCode,JSON.parse(Buffer.concat(chunks))]));
    });req.on('error',reject);req.end(JSON.stringify({action}));
  });
  assert.deepEqual(await call('status'),[200,{mode:'fixture',upstreamWrites:false}]);
  assert.equal((await call('topology'))[1].nodes.length,4);
  for(const bad of [{origin:'https://dashboard.example'},{host:'127.0.0.1:3006'},{'x-forwarded-host':'localhost'},{'x-sentra-network':'0'}])
    assert.equal((await call('status',bad))[0],403);
  assert.equal((await call('deleteRouter'))[0],404);
});
test('triage requires a scoped, signed, single-use approval and does not cross tenants',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'maia-auth-')),env={MAIA_MODE:'live',MAIA_TENANT:'test',MAIA_STATE_DIR:dir};
  const db=openState(env),other=openState({...env,MAIA_TENANT:'other'}),act=operatorActions(db,env);
  t.after(()=>{db.close();other.close();rmSync(dir,{recursive:true,force:true});});
  const args={actor:'operator',event:'e1',note:'Inspected',reviewed:true};
  await assert.rejects(act('approve',args),{status:403});
  assert.ok(invite(db,'operator'));assert.equal(db.prepare('SELECT COUNT(*) AS n FROM invites').get().n,1);
  const kp=generateKeyPairSync('ec',{namedCurve:'P-256'}),pub=kp.publicKey.export({format:'jwk'}),kid=randomBytes(16).toString('base64url');
  const cose=isoCBOR.encode(new Map([[1,2],[3,-7],[-1,1],[-2,Buffer.from(pub.x,'base64url')],[-3,Buffer.from(pub.y,'base64url')]]));
  db.prepare('INSERT INTO keys VALUES(?,?,?,?)').run(kid,'operator',Buffer.from(cose).toString('base64url'),0);
  const {options,ticket}=await act('approve',args);
  const sha=b=>createHash('sha256').update(b).digest();
  const client=Buffer.from(JSON.stringify({type:'webauthn.get',origin:'http://localhost:3005',challenge:options.challenge}));
  const auth=Buffer.concat([sha('localhost'),Buffer.from([5,0,0,0,1])]);
  const signature=sign('sha256',Buffer.concat([auth,sha(client)]),kp.privateKey);
  const response={id:kid,rawId:kid,type:'public-key',clientExtensionResults:{},response:{
    authenticatorData:auth.toString('base64url'),clientDataJSON:client.toString('base64url'),signature:signature.toString('base64url')}};
  await act('finish',{ticket,response,note:'different',event:'e2'});
  assert.equal((await act('triage',{event:'e1'})).note,'Inspected');
  assert.equal(await act('triage',{event:'e2'}),null);
  assert.equal(other.prepare('SELECT count(*) AS n FROM triage').get().n,0);
  assert.equal(db.prepare('SELECT count(*) AS n FROM audit').get().n,1);
  await assert.rejects(act('finish',{ticket,response}),{status:403});
  revoke(db,'operator');await assert.rejects(act('approve',args),{status:403});
});
