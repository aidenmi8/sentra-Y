import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { Fault, makeReader } from './operations.mjs';
import { fixture } from './fixture.mjs';
import { liveClient } from './upstream.mjs';
import { openState, operatorActions } from './operators.mjs';

export function buildServer(env) {
  const mode=env.MAIA_MODE??'disabled', read=makeReader(mode==='fixture'?fixture:liveClient(env),env.MAIA_DASHBOARD_TEMPLATE);
  let localActions,db;
  const server=createServer(async(req,res)=>{
    res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
    try {
      if(req.headers.host!=='localhost:3006'||req.headers.origin!=='http://localhost:3005'||
        Object.keys(req.headers).some(k=>k==='forwarded'||k.startsWith('x-forwarded-')||k.startsWith('tailscale-')))
        throw new Fault(403,'Only the local Sentra dashboard can use this service.');
      res.setHeader('Vary','Origin');res.setHeader('Access-Control-Allow-Origin','http://localhost:3005');
      if(req.url!=='/network') throw new Fault(404,'Not found.');
      if(req.method==='OPTIONS'){
        res.writeHead(204,{'Access-Control-Allow-Methods':'POST','Access-Control-Allow-Headers':'content-type,x-sentra-network'});return res.end();
      }
      if(req.method!=='POST'||req.headers['x-sentra-network']!=='1'||req.headers['content-type']!=='application/json') throw new Fault(403,'Invalid local request.');
      const chunks=[];let size=0;
      for await(const part of req){size+=part.length;if(size>32768)throw new Fault(413,'Request too large.');chunks.push(part);}
      let b;try {b=JSON.parse(Buffer.concat(chunks));}catch{throw new Fault(400,'Invalid request.');}
      if(!b||typeof b!=='object')throw new Fault(400,'Invalid request.');
      let data;
      if(b.action==='status') data={mode:['live','fixture'].includes(mode)?mode:'disabled',upstreamWrites:false};
      else {
        if(!['live','fixture'].includes(mode)) throw new Fault(503,'Maia connection not configured.');
        if(['triage','enroll','approve','finish'].includes(b.action)){
          if(!localActions){db=openState(env);localActions=operatorActions(db,env);}
          if(b.action==='approve') await read('event',{id:b.event});
          data=await localActions(b.action,b);
        }else data=await read(b.action,b);
      }
      res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(data));
    }catch(e){
      res.writeHead(e instanceof Fault ? e.status : 502,{'Content-Type':'application/json'});
      res.end(JSON.stringify({error:e instanceof Fault?e.message:'The local service could not complete this operation.'}));
    }
  });
  server.on('close',()=>db?.close());
  return server;
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  buildServer(process.env).listen(3006,process.env.MAIA_BIND??'127.0.0.1');
}
