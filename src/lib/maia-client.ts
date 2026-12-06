'use client';
import { useEffect, useState, useSyncExternalStore } from 'react';
export type Router = {id:string;name:string;type:string;point:[number,number]|null};
export type Link = {id:string;from:string;to:string;name:string;linkId:string|null;state:string;remote:boolean};
export type Topology = {nodes:Router[];edges:Link[]};
export type Named = {id:string;name:string};
export type Site = Named & {nodeId?:string;location?:Named|null};
export type NetworkPort = {key:string;kind:string;label:string|null;role:string|null;transport:string|null;rate:string|null;refs:string[]};
export type Termination = {type:string|null;name:string|null;nodeId:string|null;nodeName:string|null;location:string|null;ref:string|null};
export type Connection = Named & {transport:string|null;kind:string|null;state:string|null;a:Termination;z:Termination};
export type ResolvedEnd = Termination & {portKey:string|null;portName:string|null;reason:string|null};
export type ConnectionDetail = Connection & {a:ResolvedEnd;z:ResolvedEnd};
export type AlarmMap = {byNode:Record<string,number>;bySite:Record<string,number>;partial:boolean};
export type Notice = {id:string;message:string;time:string;nodeId?:string;siteId?:string;severity?:string;ack?:boolean;type:string};
export type Alarm = Notice & {nodeName?:string;siteName?:string;deviceId?:string;portId?:string;portName?:string;
  intfId?:string;intfName?:string;subIntfId?:string;subIntfName?:string;linkId?:string};
export type Page<T> = {items:T[];next:string|null};
export type RouterInfo = {id:string;name:string;locationName:string|null;status:string|null;url:string|null;ports:NetworkPort[];interfaces:{id:string;port:string;type:string;mbps:number|null}[]};
export type Metric = {name:string;route:string;kind:string;required:string[]};
export const localOrigin = () => typeof window!=='undefined' && window.location.origin==='http://localhost:3005';
let opened=false;
const subs=new Set<()=>void>();
const subscribe=(fn:()=>void)=>{subs.add(fn);return ()=>{subs.delete(fn);};};
export function openMaia(value:boolean){opened=localOrigin()&&value; for(const fn of subs)fn();}
export const useMaiaOpen=()=>useSyncExternalStore(subscribe,()=>opened,()=>false);
export const useMaiaLocal=()=>useSyncExternalStore(subscribe,localOrigin,()=>false);
class RequestError extends Error {constructor(readonly status:number,message:string){super(message);}}
export async function request<T>(action:string,args:object={},signal?:AbortSignal):Promise<T>{
  if(!localOrigin())throw new Error('Local access required.');
  const res=await fetch('http://localhost:3006/network',{method:'POST',cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',
    headers:{'content-type':'application/json','x-sentra-network':'1'},body:JSON.stringify({...args,action}),
    signal:signal?AbortSignal.any([signal,AbortSignal.timeout(25000)]):AbortSignal.timeout(25000)});
  const data=await res.json(); if(!res.ok)throw new RequestError(res.status,data.error||'Network Intel unavailable.');
  return data;
}
type Reading<T>={key:string;data?:T;time?:number;error?:string};
export function useRead<T>(action:string|null,args:object,refresh:number,period=0){
  const key=JSON.stringify([action,args]);
  const [value,set]=useState<Reading<T>>({key:''});
  useEffect(()=>{
    if(!action)return;
    const abort=new AbortController(); let busy=false,denied=false;
    async function load(){
      if(busy||denied||abort.signal.aborted)return; busy=true;
      try{const data=await request<T>(action!,JSON.parse(key)[1],abort.signal);
        if(!abort.signal.aborted)set({key,data,time:Date.now()});
      }catch(err){denied=err instanceof RequestError && [401,403].includes(err.status);
        if(!abort.signal.aborted)set(prev=>({...((prev.key===key&&!denied)?prev:{}),key,
        error:err instanceof RequestError?err.message:'Local Maia service unavailable.'}));}
      finally{busy=false;}
    }
    void load();const timer=period?setInterval(()=>{if(!document.hidden)void load();},period):undefined;
    return ()=>{abort.abort();clearInterval(timer);};
  },[action,key,refresh,period]);
  return value.key===key?value:{key};
}
