'use client';
import { useState } from 'react';
import { KeyRound } from 'lucide-react';
import { request,useRead,type Metric,type Notice } from '@/lib/maia-client';
import styles from './maia.module.css';

type Sample={time:string;value:number};
function samples(points:Sample[],counter:boolean){
  const rows:Sample[]=[];let prev:Sample|undefined;
  for(const p of points){
    if(!Number.isFinite(p.value)||!Number.isFinite(Date.parse(p.time))){prev=undefined;continue;}
    const seconds=prev?(Date.parse(p.time)-Date.parse(prev.time))/1000:0;
    if(!counter)rows.push(p);
    else if(prev&&seconds>0&&p.value>=prev.value)rows.push({time:p.time,value:8*(p.value-prev.value)/seconds});
    prev=p;
  }
  return rows;
}
export function MaiaTraffic({node,intf,path,capacity,refresh}:{node:string;intf?:string;path?:string;capacity?:number|null;refresh:number}){
  const catalog=useRead<Metric[]>('catalog',{},refresh);
  const [chosen,pick]=useState('');
  const labels:Record<string,string|undefined>={nodeId:node,intfId:intf,pathId:path};
  const options=catalog.data?.filter(m=>m.route.startsWith(intf?'intf':'path')&&m.required.every(k=>labels[k]))??[];
  const metric=options.find(m=>m.route===chosen)??options[0];
  const history=useRead<{points:Sample[];labels:{name:string;value:string}[]}[]>(metric?'history':null,{...labels,metric:metric?.route},refresh,60000);
  return <article><h3>Traffic history</h3>
    {metric?<select aria-label="Traffic metric" value={metric.route} onChange={e=>pick(e.target.value)}>{options.map(m=><option key={m.route} value={m.route}>{m.name}</option>)}</select>:<p>{catalog.error??(catalog.data?'No supported metric for this scope.':'Loading catalog…')}</p>}
    {history.error&&<p className={styles.warn}>{history.data?'Stale · ':''}{history.error}</p>}
    {metric&&!history.data&&!history.error&&<p>Loading observations…</p>}
    {history.data?.length===0&&<p>No observations in the last hour.</p>}
    {history.data?.map((series,i)=>{
      const counter=metric?.kind==='counter',rows=samples(series.points,counter),last=rows.at(-1);
      if(!last)return <p key={i}>Insufficient usable observations.</p>;
      const peak=rows.reduce((max,r)=>Math.max(max,r.value),1),minTime=Date.parse(rows[0].time),span=Math.max(1,Date.parse(last.time)-minTime);
      const points=rows.map(r=>[(Date.parse(r.time)-minTime)*270/span,44-(r.value/peak)*40].join(',')).join(' ');
      return <div key={i}><small>{series.labels.map(l=>l.value).join(' · ')}</small>
        <svg role="img" aria-label={metric?.name+' observations, last hour'} viewBox="0 0 270 48" width="100%" height="58"><polyline points={points} fill="none" stroke="#71d9c3" strokeWidth="2"/></svg>
        <strong>{counter?(last.value/1e6).toFixed(2)+' Mbps':last.value.toLocaleString()}</strong>
        {counter&&capacity? <span> · {(last.value/(capacity*1e6)*100).toFixed(1)}% utilization</span>:null}
        <small>Observed {new Date(last.time).toLocaleString()}{history.time&&history.time-Date.parse(last.time)>900000?' · Stale':''}</small></div>;
    })}</article>;
}

async function ceremony(action:'enroll'|'approve',args:object){
  if(!window.PublicKeyCredential?.parseRequestOptionsFromJSON || !PublicKeyCredential.parseCreationOptionsFromJSON)
    throw Error('Use a browser with WebAuthn JSON support and your enrolled YubiKey.');
  const {options,ticket}=await request<{options:PublicKeyCredentialCreationOptionsJSON & PublicKeyCredentialRequestOptionsJSON;ticket:string}>(action,args);
  const cred=action==='enroll'?await navigator.credentials.create({publicKey:PublicKeyCredential.parseCreationOptionsFromJSON(options)}):
    await navigator.credentials.get({publicKey:PublicKeyCredential.parseRequestOptionsFromJSON(options)});
  if(!(cred instanceof PublicKeyCredential))throw Error('Security key approval was not completed.');
  await request('finish',{ticket,response:cred.toJSON()});
}
export function Enrollment(){
  const [code,setCode]=useState(''),[msg,setMsg]=useState(''),[busy,setBusy]=useState(false);
  return <details><summary>Operator security keys</summary><label>One-time enrollment code<input autoComplete="off" type="password" value={code} onChange={e=>setCode(e.target.value)}/></label>
    <button disabled={!code||busy} onClick={async()=>{setBusy(true);try{await ceremony('enroll',{invite:code});setMsg('Key enrolled.');}catch(e){setMsg((e as Error).message);}finally{setCode('');setBusy(false);}}}><KeyRound size={14}/> Enroll key</button><p role="status">{msg}</p></details>;
}
type Triage={actor:string;assignee:string;note:string;reviewed:number;time:string};
function Edit({event,initial,done}:{event:string;initial:Triage|null;done:()=>void}){
  const [actor,setActor]=useState(''),[assignee,setAssignee]=useState(initial?.assignee??''),[note,setNote]=useState(initial?.note??''),
    [reviewed,setReviewed]=useState(!!initial?.reviewed),[busy,setBusy]=useState(false),[msg,setMsg]=useState('');
  return <><label>Operator<input value={actor} onChange={e=>setActor(e.target.value)}/></label>
    <label>Assign to<input maxLength={200} value={assignee} onChange={e=>setAssignee(e.target.value)}/></label>
    <label>Local note<textarea maxLength={1200} value={note} onChange={e=>setNote(e.target.value)}/></label>
    <label><input type="checkbox" checked={reviewed} onChange={e=>setReviewed(e.target.checked)}/> Reviewed locally</label>
    <button disabled={busy||!actor} onClick={async()=>{setBusy(true);try{await ceremony('approve',{event,actor,assignee,note,reviewed});setMsg('Saved locally.');done();}catch(e){setMsg((e as Error).message);}finally{setBusy(false);}}}><KeyRound size={14}/> Confirm local edit</button>
    <p role="status">{msg}</p></>;
}
export function MaiaTriage({event}:{event:string}){
  const [refresh,setRefresh]=useState(0);
  const detail=useRead<Notice>('event',{id:event},0),local=useRead<Triage|null>('triage',{event},refresh);
  return <section><h3>Event {event}</h3>{detail.error||detail.data?.message}
    <h3>Sentra triage</h3>{local.error?<p>{local.error}</p>:local.data!==undefined?<><small>{local.data?'Last edited by '+local.data.actor+' at '+new Date(local.data.time).toLocaleString():'Not reviewed locally'}</small>
    <Edit key={event} event={event} initial={local.data} done={()=>setRefresh(i=>i+1)}/></>:<p>Loading local notes…</p>}</section>;
}
