'use client';
import { useState } from 'react';
import { ArrowLeft, ArrowRight, Cable, MapPin, Network } from 'lucide-react';
import { useRead, type Connection, type Named, type NetworkPort, type Page, type ResolvedEnd } from '@/lib/maia-client';
import styles from './maia.module.css';

export function State({reading}:{reading:{data?:unknown;time?:number;error?:string}}){
  if(reading.error)return <p role="status" className={styles.warn}>{reading.data!==undefined?'Stale · ':''}{reading.error} {reading.time&&new Date(reading.time).toLocaleTimeString()}</p>;
  return reading.time?<small>Fetched {new Date(reading.time).toLocaleTimeString()}</small>:<p role="status">Loading…</p>;
}
function useCursor(){
  const [trail,setTrail]=useState<string[]>([]);
  return {cursor:trail.at(-1),n:trail.length+1,prev:()=>setTrail(t=>t.slice(0,-1)),next:(cursor:string)=>setTrail(t=>[...t,cursor])};
}
function Pager({page,next}:{page:ReturnType<typeof useCursor>;next?:string|null}){
  return page.n>1||next?<div className={styles.row}><button title="Previous inventory page" disabled={page.n===1} onClick={page.prev}><ArrowLeft size={15}/></button>
    <small>Page {page.n}</small><button title="Next inventory page" disabled={!next} onClick={()=>next&&page.next(next)}><ArrowRight size={15}/></button></div>:null;
}
export function Locations({refresh,location,onPick}:{refresh:number;location?:Named|null;onPick:(n:Named)=>void}){
  const page=useCursor(),res=useRead<Page<Named>>(location?'locationRouters':'locations',{...location,cursor:page.cursor},refresh);
  return <><State reading={res}/>{res.data?.items.map(item=><button className={styles.listItem} key={item.id} onClick={()=>onPick(item)}>
    {location?<Network size={14}/>:<MapPin size={14}/>} {item.name}</button>)}
    {res.data&&!res.data.items.length&&<p>{location?'No routers reported at this location':'No locations reported'}{res.data.next||page.n>1?' on this page.':'.'}</p>}
    <Pager page={page} next={res.data?.next}/></>;
}

export function PortList({ports,selected,choose}:{ports:NetworkPort[];selected:string;choose:(key:string)=>void}){
  const [search,setSearch]=useState('');
  const visible=ports.filter(p=>[p.label,p.role,p.transport,p.kind].join(' ').toLowerCase().includes(search.trim().toLowerCase()));
  return <><div className={styles.row}><h3>Port inventory</h3><small>{ports.length} entries</small></div>
    {ports.length>0&&<input type="search" aria-label="Find a port" placeholder="Find a port or transport" value={search} onChange={e=>setSearch(e.target.value)}/>}
    <div className={styles.portList}>{visible.map(p=><button key={p.key} aria-pressed={p.key===selected} onClick={()=>choose(p.key===selected?'':p.key)}>
      <span>{p.label??'Port label not reported'}</span><small>{[p.role??p.kind,p.transport,p.rate].filter(Boolean).join(' · ')}</small></button>)}</div>
    {!visible.length&&<p>{ports.length?'No matching ports.':'No port inventory reported.'}</p>}</>;
}
function ConnectionPage({node,port,refresh,transport,onPick}:{node?:string;port?:NetworkPort;refresh:number;transport:string;onPick:(link:Named)=>void}){
  const page=useCursor(),res=useRead<Page<Connection>>('connections',{node,transport,cursor:page.cursor},refresh);
  const visible=res.data?.items.filter(l=>!port||[l.a,l.z].some(e=>e.nodeId===node&&e.ref&&port.refs.includes(e.ref)));
  return <><State reading={res}/>{visible?.map(l=><button key={l.id} className={styles.listItem} onClick={()=>onPick(l)}><Cable size={15}/>
    <span>{l.name}<small>{[l.transport??'Transport not reported',l.state].filter(Boolean).join(' · ')}</small></span></button>)}
    {visible&&!visible.length&&<p>{port?'No confirmed links for this port':'No configured links reported'}{res.data?.next||page.n>1?' on this page.':'.'}</p>}
    <Pager page={page} next={res.data?.next}/></>;
}
export function Connections({node,port,refresh,onPick}:{node?:string;port?:NetworkPort;refresh:number;onPick:(link:Named)=>void}){
  const [transport,setTransport]=useState('');
  return <section><h3>{port?'Links · '+(port.label??'Selected port'):'Configured links'}</h3>
    <select aria-label="Link transport" value={transport} onChange={e=>setTransport(e.target.value)}>
      <option value="">All transports</option><option value="fiber">Fiber</option><option value="internet">Internet</option></select>
    <ConnectionPage key={JSON.stringify([node,port?.key,transport])} node={node} port={port} transport={transport} refresh={refresh} onPick={onPick}/></section>;
}
export function LinkEnd({side,end,open}:{side:string;end:ResolvedEnd;open:(r:Named,port?:string)=>void}){
  return <div className={styles.linkEnd}><small>{side}</small><strong>{end.nodeName??end.name??end.nodeId??'Endpoint not reported'}</strong>
    <span>{end.portName??end.reason}</span><small>{[end.location,end.type].filter(Boolean).join(' · ')}</small>
    {end.nodeId&&<button onClick={()=>open({id:end.nodeId!,name:end.nodeName??end.nodeId!},end.portKey??undefined)}>
      <ArrowRight size={13}/>{end.portKey?'View port':'View router'}</button>}</div>;
}
