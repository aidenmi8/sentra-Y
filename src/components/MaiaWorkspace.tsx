'use client';
import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ArrowRight, ExternalLink, MapPin, Network, RefreshCw, X } from 'lucide-react';
import type { Map as Globe } from 'maplibre-gl';
import { openMaia, useMaiaOpen, useRead, type Topology, type Named, type ConnectionDetail, type Router, type Site, type Alarm, type AlarmMap, type Page, type RouterInfo } from '@/lib/maia-client';
import MaiaAlarmDetail from './MaiaAlarmDetail';
import MaiaMap from './MaiaMap';
import { MaiaTraffic, MaiaTriage, Enrollment } from './MaiaTools';
import { State, Connections, Locations, LinkEnd, PortList } from './MaiaInventory';
import styles from './maia.module.css';

type QueueState={severity:string;filter:string;cursors:string[]};
function Queue({tab,scope,site,refresh,locate,initial,inspect}:{tab:'alarms'|'events';scope:string;site:string;refresh:number;locate:(id:string,site?:string)=>void;initial?:QueueState;inspect:(a:Alarm,state:QueueState)=>void}){
  const [severity,setSeverity]=useState(initial?.severity??''),[filter,setFilter]=useState(initial?.filter??''),[cursors,setCursors]=useState<string[]>(initial?.cursors??[]),[event,setEvent]=useState('');
  const page=useRead<Page<Alarm>>(tab,{node:site?'':scope,site,severity,type:tab==='events'?filter:'',ack:tab==='alarms'&&filter?filter==='yes':undefined,cursor:cursors.at(-1)},refresh,30000);
  return <><div className={styles.row}>{tab==='alarms'?<>
    <select aria-label="Severity" value={severity} onChange={e=>{setSeverity(e.target.value);setCursors([]);}}><option value="">All severities</option>{['critical','high','medium','low'].map(v=><option key={v}>{v}</option>)}</select>
    <select aria-label="Acknowledgement" value={filter} onChange={e=>{setFilter(e.target.value);setCursors([]);}}><option value="">All alarms</option><option value="no">Unacknowledged</option><option value="yes">Acknowledged</option></select></>:
    <input aria-label="Filter by event type" placeholder="Exact event type" value={filter} onChange={e=>{setFilter(e.target.value);setCursors([]);setEvent('');}}/>}</div>
    <State reading={page}/>{page.data?.items.length===0&&<p>No matching {tab}.</p>}
    {page.data?.items.map(n=><article key={n.id}>{tab==='alarms'?<button className={styles.alarmRow} aria-label={'Inspect alarm: '+n.message} onClick={()=>inspect(n,{severity,filter,cursors})}>
      <span><strong>{n.severity??n.type}</strong><small>{new Date(n.time).toLocaleString()}</small><span>{n.message}</span></span><ArrowRight size={15}/></button>:
      <><div className={styles.row}><strong>{n.type}</strong><small>{new Date(n.time).toLocaleString()}</small></div><p>{n.message}</p></>}
      <div className={styles.row}>{(n.nodeId||n.siteId)&&<button onClick={()=>locate(n.nodeId??'',n.siteId)}><MapPin size={13}/>{n.siteId||n.nodeId}</button>}
      {tab==='alarms'?<small>{n.ack?'Acknowledged':'Unacknowledged'} · Read-only</small>:<button onClick={()=>setEvent(n.id)}>Event details</button>}</div>
      {event===n.id&&<MaiaTriage key={event} event={event}/>}</article>)}
    <div className={styles.row}><button aria-label="Previous page" disabled={!cursors.length} onClick={()=>{setCursors(c=>c.slice(0,-1));setEvent('');}}><ArrowLeft size={15}/></button>
    <small>Page {cursors.length+1}</small><button aria-label="Next page" disabled={!page.data?.next} onClick={()=>{setCursors(c=>[...c,page.data!.next!]);setEvent('');}}><ArrowRight size={15}/></button></div></>;
}
function LinkDetails({link,refresh,open}:{link:Named;refresh:number;open:(r:Named,port?:string)=>void}){
  const [cursors,setCursors]=useState<string[]>([]),[path,setPath]=useState('');
  const detail=useRead<ConnectionDetail>('connection',{id:link.id},refresh);
  const paths=useRead<Page<{id:string;group:string;state:string}>>('paths',{id:link.id,cursor:cursors.at(-1)},refresh);
  const hops=useRead<{nodes:{id:string;type:string}[];edges:{from:string;to:string}[]}>(path?'path':null,{id:path},refresh);
  const node=detail.data?.a.nodeId??detail.data?.z.nodeId;
  return <section><h3>{link.name}</h3><State reading={detail}/>{detail.data&&<>
    <p>{[detail.data.transport??'Transport not reported',detail.data.kind,detail.data.state].filter(Boolean).join(' · ')}</p>
    <div className={styles.ends}><LinkEnd side="A-end · source" end={detail.data.a} open={open}/><LinkEnd side="Z-end · destination" end={detail.data.z} open={open}/></div></>}
    <h3>Paths using this link</h3><State reading={paths}/>{paths.data?.items.map(p=><button key={p.id} onClick={()=>setPath(p.id)}>{p.group} · {p.id} · {p.state}</button>)}
      {paths.data&&!paths.data.items.length&&<p>No paths reported.</p>}
      <div className={styles.row}>{!!cursors.length&&<button onClick={()=>{setPath('');setCursors(c=>c.slice(0,-1));}}>Previous paths</button>}{paths.data?.next&&<button onClick={()=>{setPath('');setCursors(c=>[...c,paths.data!.next!]);}}>More paths</button>}</div>
    {path&&<><State reading={hops}/>{hops.data?.edges.map((e,i)=><p key={i}>{e.from} → {e.to}</p>)}{node&&<MaiaTraffic node={node} path={path} refresh={refresh}/>}</>}</section>;
}
function RouterDetails({router,refresh,portKey,choose,openLink}:{router:Named;refresh:number;portKey:string;choose:(key:string)=>void;openLink:(l:Named)=>void}){
  const info=useRead<RouterInfo>('router',{id:router.id},refresh);
  const latest=useRead<{name:string;value:number;time:string}[]>('latest',{id:router.id},refresh,60000);
  const [intf,setIntf]=useState('');
  const port=info.data?.ports.find(p=>p.key===portKey);
  return <><State reading={info}/><p>Router status: {info.data?.status??'Not reported'}</p>
    {info.data?.url&&<a href={info.data.url} target="_blank" rel="noreferrer">Open in Maia <ExternalLink size={14}/></a>}
    {info.data&&<PortList ports={info.data.ports} selected={portKey} choose={choose}/>}
    {portKey&&<button onClick={()=>choose('')}><ArrowLeft size={13}/> All router links</button>}
    {portKey&&!port?<p>{info.data?'Selected port no longer reported.':'Waiting for selected port inventory.'}</p>:
      <Connections node={router.id} port={port} refresh={refresh} onPick={openLink}/>}
    <details><summary>Interface telemetry</summary>{info.data?.interfaces.map(i=><button key={i.id} onClick={()=>setIntf(i.id)}>{i.port||i.id} · {i.type}{i.mbps?' · '+i.mbps.toLocaleString()+' Mbps':''}</button>)}
    {info.data&&!info.data.interfaces.length&&<p>No interfaces reported.</p>}
    {intf&&<MaiaTraffic key={intf} node={router.id} intf={intf} capacity={info.data?.interfaces.find(i=>i.id===intf)?.mbps??null} refresh={refresh}/>}</details>
    <details><summary>Latest telemetry</summary><State reading={latest}/>{latest.data?.map((s,i)=><p key={i}>{s.name} · {s.value} · {new Date(s.time).toLocaleString()}</p>)}</details></>;
}
type Tab='overview'|'alarms'|'events';
type View=({kind:'home'|'links'|'locations'}|{kind:'group';ids:string[]}|{kind:'site';site:Site}|{kind:'location'|'link';item:Named}|{kind:'router';item:Named;port:string}|{kind:'alarm';notice:Alarm}) & {tab?:Tab;queue?:QueueState};
function Workspace({map}:{map:Globe|null}){
  const [tick,reload]=useState(0),[trail,setTrail]=useState<View[]>([{kind:'home'}]);
  const view=trail[trail.length-1],scope=view.kind==='router'?view.item.id:'', site=view.kind==='site'?view.site.id:'';
  const status=useRead<{mode:string}>('status',{},tick);
  const on=['fixture','live'].includes(status.data?.mode??'')&&!status.error;
  const graph=useRead<Topology>(on?'topology':null,{},tick,60000),sites=useRead<Site[]>(on?'sites':null,{},tick,60000);
  const counts=useRead<{acknowledged:number;unacknowledged:number}>(on?'counts':null,{},tick,30000);
  const alarmMap=useRead<AlarmMap>(on?'alarmLocations':null,{},tick,30000);
  const badges=useMemo(()=>{const out={...alarmMap.data?.byNode};
    for(const s of sites.data??[])if(s.nodeId&&alarmMap.data?.bySite[s.id])out[s.nodeId]=(out[s.nodeId]??0)+alarmMap.data.bySite[s.id];return out;
  },[alarmMap.data,sites.data]);
  const nodeById=(id:string)=>graph.data?.nodes.find(n=>n.id===id);
  const tab=view.tab??'overview';
  const setTab=(tab:Tab)=>setTrail(t=>[...t.slice(0,-1),{...t[t.length-1],tab,queue:undefined}]);
  const inspect=(notice:Alarm,queue:QueueState)=>setTrail(t=>[...t.slice(0,-1),{...t[t.length-1],queue},{kind:'alarm',notice}]);
  const go=(v:View,reset=false)=>setTrail(t=>reset?[{kind:'home'},v]:[...t,v]);
  const router=(item:Named,port='',reset=false)=>{go({kind:'router',item,port},reset);const point=nodeById(item.id)?.point;
    if(point)map?.easeTo({center:point,zoom:Math.max(map.getZoom(),7),duration:500});};
  const openLink=(l:Named)=>go({kind:'link',item:{id:l.id,name:l.name}});
  const row=(n:Router)=><button key={n.id} onClick={()=>router(n)}><MapPin size={13}/>{n.name}{badges[n.id]?<b>{badges[n.id]} alarms</b>:null}</button>;
  const locate=(id:string,siteId?:string)=>{const s=sites.data?.find(x=>x.id===siteId);if(s)go({kind:'site',site:s});else if(id)router(nodeById(id)??{id,name:id});};
  const facility=view.kind==='location'?view.item:view.kind==='site'?view.site.location:null;
  const heading=view.kind==='site'?view.site.name:view.kind==='router'||view.kind==='location'?view.item.name:null;
  return <>{graph.data&&<MaiaMap map={map} data={graph.data} alarms={badges} onSelect={ids=>{if(ids.length===1)router(nodeById(ids[0])??{id:ids[0],name:ids[0]},'',true);else go({kind:'group',ids},true);}}
    onLink={id=>{const e=graph.data?.edges.find(e=>e.id===id);if(e)go({kind:'link',item:{id:e.linkId||e.id,name:e.name}},true);}}/>}
    {createPortal(<aside className={styles.panel} aria-label="Maia Network"><header><Network size={18}/><h2>Maia Network</h2>
      <small>{status.data?.mode==='fixture'?'Fixture data':status.data?.mode==='live'?'Production · read-only':'Local'}</small>
      <button title="Refresh network data" aria-label="Refresh network data" onClick={()=>reload(i=>i+1)}><RefreshCw size={16}/></button>
      <button title="Close Maia Network" aria-label="Close Maia Network" onClick={()=>openMaia(false)}><X size={17}/></button></header>
      <section>{!on?<><State reading={status}/><p>{status.error?'Start the local Maia connector and retry.':'Maia connection is not configured.'}</p></>:<>
        {view.kind!=='home'&&<div className={styles.row}><button onClick={()=>setTrail(t=>t.slice(0,-1))}><ArrowLeft size={14}/> Back</button>
          <button onClick={()=>setTrail([{kind:'home'}])}>Network overview</button></div>}
        {heading&&<h3>{heading}</h3>}
        {['home','router','site'].includes(view.kind)&&<nav>{(['overview','alarms','events'] as const).map(v=><button key={v} aria-pressed={v===tab} onClick={()=>setTab(v)}>{v}</button>)}</nav>}
        {tab==='overview'?<>
          {view.kind==='home'&&<><h3>Network overview</h3><State reading={graph}/><p>{graph.data?graph.data.nodes.length+' topology nodes · '+graph.data.edges.length+' logical links':'Topology unavailable'}</p>
            <div className={styles.row}><button onClick={()=>go({kind:'locations'})}><MapPin size={14}/> Locations</button>
            <button onClick={()=>go({kind:'links'})}><Network size={14}/> All configured links</button></div>
            <State reading={counts}/>{counts.data&&<button onClick={()=>setTab('alarms')}>{counts.data.unacknowledged} unacknowledged · {counts.data.acknowledged} acknowledged</button>}
            <State reading={alarmMap}/>{alarmMap.data?.partial&&<small>Map alarm coverage is partial.</small>}
            <h3>Sites</h3><State reading={sites}/>{sites.data?.map(s=><button key={s.id} onClick={()=>go({kind:'site',site:s})}>{s.name}</button>)}
            {sites.data?.length===0&&<p>No customer sites reported.</p>}
            <h3>Located</h3>{graph.data?.nodes.filter(n=>n.point).map(row)}<h3>Unlocated</h3>{graph.data?.nodes.filter(n=>!n.point).map(row)}
            {graph.data?.nodes.length===0&&<p>No nodes reported.</p>}<Enrollment/></>}
          {view.kind==='group'&&<><h3>At this map position</h3>{graph.data?.nodes.filter(n=>view.ids.includes(n.id)).map(row)}</>}
          {view.kind==='locations'&&<><h3>Locations</h3><Locations refresh={tick} onPick={item=>go({kind:'location',item})}/></>}
          {view.kind==='site'&&<><h3>Serving router</h3>{view.site.nodeId?<button onClick={()=>router(nodeById(view.site.nodeId!)??{id:view.site.nodeId!,name:view.site.nodeId!})}>{nodeById(view.site.nodeId)?.name??view.site.nodeId}</button>:<p>No serving router reported.</p>}</>}
          {facility&&<><h3>Routers at {facility.name}</h3><Locations key={facility.id} refresh={tick} location={facility} onPick={item=>router(item)}/></>}
          {view.kind==='router'&&(nodeById(scope)&&nodeById(scope)?.type!=='node'?<><p>External topology endpoint</p><Connections node={scope} refresh={tick} onPick={openLink}/></>:
            <RouterDetails key={scope} router={view.item} refresh={tick} portKey={view.port} openLink={openLink} choose={port=>setTrail(t=>[...t.slice(0,-1),{...view,port}])}/>)}
          {view.kind==='links'&&<Connections refresh={tick} onPick={openLink}/>}
          {view.kind==='link'&&<LinkDetails key={view.item.id} link={view.item} refresh={tick} open={router}/>}
          {view.kind==='alarm'&&<MaiaAlarmDetail key={view.notice.id} alarm={view.notice} refresh={tick} sites={sites} routerName={nodeById(view.notice.nodeId??'')?.name}
            openRouter={router} openSite={site=>go({kind:'site',site})} openLink={openLink}/>}
          </>:<Queue key={[tab,scope,site].join(':')} tab={tab} scope={scope} site={site} refresh={tick} locate={locate} initial={view.queue} inspect={inspect}/>}</>}
      </section></aside>,document.body)}</>;
}
export default function MaiaWorkspace({map}:{map:Globe|null}){return useMaiaOpen()?<Workspace map={map}/>:null;}
