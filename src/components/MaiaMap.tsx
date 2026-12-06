'use client';
import { useEffect, useRef } from 'react';
import type { FeatureCollection,LineString,Point } from 'geojson';
import type { Map as Globe, GeoJSONSource, MapLayerMouseEvent } from 'maplibre-gl';
import type {Topology} from '@/lib/maia-client';
export default function MaiaMap({map,data,alarms,onSelect,onLink}:{map:Globe|null;data?:Topology;alarms:Record<string,number>;
  onSelect:(ids:string[])=>void;onLink:(id:string)=>void}){
  const handlers=useRef({onSelect,onLink});
  useEffect(()=>{handlers.current={onSelect,onLink};},[onSelect,onLink]);
  useEffect(()=>{
    if(!map)return;
    const empty:FeatureCollection={type:'FeatureCollection',features:[]};
    map.addSource('maia-lines',{type:'geojson',data:empty});map.addSource('maia-points',{type:'geojson',data:empty});
    map.addLayer({id:'maia-lines',type:'line',source:'maia-lines',paint:{'line-color':'#71bac8','line-width':3,'line-dasharray':[3,2]}});
    map.addLayer({id:'maia-points',type:'circle',source:'maia-points',paint:{'circle-color':['case',['>', ['get','alarms'],0],'#f99250','#58cbd7'],'circle-radius':7,'circle-stroke-color':'#fff','circle-stroke-width':1.5}});
    const point=(e:MapLayerMouseEvent)=>{const ids=e.features?.[0]?.properties.ids;if(ids)handlers.current.onSelect(JSON.parse(ids));};
    const line=(e:MapLayerMouseEvent)=>{if(map.queryRenderedFeatures(e.point,{layers:['maia-points']}).length)return;const id=e.features?.[0]?.properties.id;if(id)handlers.current.onLink(id);};
    map.on('click','maia-points',point);map.on('click','maia-lines',line);
    return ()=>{map.off('click','maia-points',point);map.off('click','maia-lines',line);
      for(const k of ['maia-points','maia-lines']){if(map.getLayer(k))map.removeLayer(k);if(map.getSource(k))map.removeSource(k);}};
  },[map]);
  useEffect(()=>{
    if(!map||!data)return;
    const groups=new Map<string,{point:[number,number];ids:string[];alarms:number}>();
    const nodes=new Map(data.nodes.map(n=>[n.id,n]));
    for(const n of data.nodes)if(n.point){const key=n.point.join(',');const g=groups.get(key)??{point:n.point,ids:[],alarms:0};g.ids.push(n.id);g.alarms+=alarms[n.id]??0;groups.set(key,g);}
    const points:FeatureCollection<Point>={type:'FeatureCollection',features:[...groups.values()].map(g=>({type:'Feature',properties:{ids:JSON.stringify(g.ids),alarms:g.alarms},geometry:{type:'Point',coordinates:g.point}}))};
    const lines:FeatureCollection<LineString>={type:'FeatureCollection',features:data.edges.flatMap(e=>{
      const a=nodes.get(e.from)?.point,b=nodes.get(e.to)?.point;return a&&b?[{type:'Feature',properties:{id:e.id},geometry:{type:'LineString',coordinates:[a,b]}}]:[];})};
    (map.getSource('maia-points') as GeoJSONSource)?.setData(points);(map.getSource('maia-lines') as GeoJSONSource)?.setData(lines);
  },[map,data,alarms]);
  return null;
}
