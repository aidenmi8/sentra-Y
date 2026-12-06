'use client';
import { useState } from 'react';
import { ArrowLeft, ArrowRight, Cable, MapPin, Network } from 'lucide-react';
import { alarmEventScope, resolveAlarmPort } from '@/lib/maia-alarm';
import { useRead, type Alarm, type Named, type Notice, type Page, type RouterInfo, type Site } from '@/lib/maia-client';
import { Connections, State } from './MaiaInventory';
import styles from './maia.module.css';

function RelatedEvents({alarm,refresh}:{alarm:Alarm;refresh:number}){
  const [cursors,setCursors]=useState<string[]>([]);
  const scope=alarmEventScope(alarm);
  const page=useRead<Page<Notice>>(scope?'alarmEvents':null,{scope:scope?.scope,target:scope?.target,time:alarm.time,cursor:cursors.at(-1)},refresh);
  return <section><h3>Related events</h3>{!scope?<p>No usable resource ID and timestamp for an event search.</p>:<>
    <small>Same {scope.label} · 30 minutes before and after the alarm</small>
    <State reading={page}/>
    {page.data?.items.map(e=><article key={e.id}><strong>{e.type}</strong><small>{new Date(e.time).toLocaleString()}</small><p>{e.message}</p></article>)}
    {page.data?.items.length===0&&<p>No matching events in this window.</p>}
    {(cursors.length>0||page.data?.next)&&<div className={styles.row}>
      <button aria-label="Previous related events" disabled={!cursors.length} onClick={()=>setCursors(c=>c.slice(0,-1))}><ArrowLeft size={15}/></button>
      <small>Page {cursors.length+1}</small>
      <button aria-label="Next related events" disabled={!page.data?.next} onClick={()=>setCursors(c=>[...c,page.data!.next!])}><ArrowRight size={15}/></button>
    </div>}</>}</section>;
}

type Props={alarm:Alarm;refresh:number;sites:{data?:Site[];error?:string;time?:number};routerName?:string;
  openSite:(s:Site)=>void;openRouter:(r:Named,port?:string)=>void;openLink:(l:Named)=>void};
export default function MaiaAlarmDetail({alarm,refresh,sites,routerName,openSite,openRouter,openLink}:Props){
  const site=alarm.siteId?sites.data?.find(s=>s.id===alarm.siteId):undefined;
  const nodeId=alarm.nodeId??site?.nodeId;
  const info=useRead<RouterInfo>(nodeId?'router':null,{id:nodeId},refresh);
  const router=nodeId?{id:nodeId,name:info.data?.name||alarm.nodeName||routerName||nodeId}:null;
  const served=alarm.nodeId&&!alarm.siteId?sites.data?.filter(s=>s.nodeId===alarm.nodeId):undefined;
  const port=resolveAlarmPort(alarm,info.data);
  const reported=[alarm.portName||alarm.portId,alarm.intfName||alarm.intfId,alarm.subIntfName||alarm.subIntfId].filter(Boolean);
  return <section aria-label="Alarm details">
    <h3>Alarm details</h3><div className={styles.row}><strong>{alarm.severity}</strong><span>{alarm.type}</span><small>{alarm.ack?'Acknowledged':'Unacknowledged'} · Read-only</small></div>
    <p>{alarm.message}</p><small>Raised {new Date(alarm.time).toLocaleString()}</small>
    <h3>Site</h3>
    {site?<button onClick={()=>openSite(site)}><MapPin size={14}/>{site.name}</button>:<p>{alarm.siteName||alarm.siteId||'No customer site named by this alarm.'}</p>}
    {(sites.error||(!sites.data&&alarm.siteId))&&<State reading={sites}/>}
    {!!served?.length&&<><small>Sites served by this router · impact not confirmed</small>
      {served.map(s=><button key={s.id} onClick={()=>openSite(s)}>{s.name}</button>)}</>}
    <h3>Router</h3>
    {router?<>{!alarm.nodeId&&<small>Serving router from site inventory</small>}
      <button onClick={()=>openRouter(router)}><Network size={14}/>{router.name}</button>
      {info.data?.locationName&&<p>Router location: {info.data.locationName}</p>}<State reading={info}/></>:<p>{alarm.nodeName||'No router reported.'}</p>}
    <h3>Port</h3>
    {port&&router?<><button onClick={()=>openRouter(router,port.key)}>{port.label??port.key} · {port.kind}</button>
      {(alarm.intfId||alarm.subIntfId)&&<small>Alarm interface: {[alarm.intfName||alarm.intfId,alarm.subIntfName||alarm.subIntfId].filter(Boolean).join(' / ')}</small>}</>:
      reported.length?<><p>Reported: {reported.join(' / ')}</p><small>{info.data?'No unique inventory match.':'Inventory match not confirmed.'}</small></>:<p>No port reported.</p>}
    {alarm.linkId&&<><h3>Reported link</h3><button onClick={()=>openLink({id:alarm.linkId!,name:alarm.linkId!})}><Cable size={14}/>{alarm.linkId}</button></>}
    {port&&alarm.nodeId?<Connections node={alarm.nodeId} port={port} refresh={refresh} onPick={openLink}/>:
      !alarm.linkId&&<><h3>Connected link</h3><p>No link identified by this alarm or a matched port.</p></>}
    <RelatedEvents key={alarm.id} alarm={alarm} refresh={refresh}/>
  </section>;
}
