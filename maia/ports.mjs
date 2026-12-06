// Endpoint IDs are scoped to a router and an attachment type. Names, VLANs
// and matching coordinates are not evidence that two ports are connected.
const text = v => typeof v === 'string' && v.trim() ? v : null;
const ref = (kind, id) => text(id) ? kind + ':' + id : null;

export function portInventory(node) {
  const switches = node.switchPorts ?? [];
  const rows = switches.map((s, index) => ({
    key:'sw:'+(s.switchPortIndex??index)+':'+(s.id??''), kind:'Switch port',
    label:text(s.switchPortName) ?? (Number.isInteger(s.switchPortIndex)?'Port '+s.switchPortIndex:null),
    role:text(s.switchPortType), transport:text(s.switchPortTransportType),
    rate:text(s.linkSpeed), refs:[ref('switchport',s.id)],
  }));
  const matches = id => id ? switches.flatMap((s,i)=>s.id===id?[rows[i]]:[]) : [];
  for(const [index,i] of (node.interfaces??[]).entries()){
    const bound=matches(i.id);
    const port={key:'if:'+(i.id??index),kind:'Interface',label:text(i.portId),
      role:text(i.interfaceType),transport:null,rate:i.speed>0?i.speed+' Mbps':null,refs:[]};
    if(!bound.length)rows.push(port);
    for(const row of bound.length?bound:[port])row.refs.push(ref('interface',i.id),ref('physical',i.portId));
    for(const sub of [...(i.subInterfaces??[]),...(i.generatedSubInterfaces??[])]){
      const exact=matches(sub.id);
      for(const row of exact.length?exact:bound.length?bound:[port])row.refs.push(ref('subinterface',sub.id));
    }
  }
  const usage=new Map(), keys=new Set();
  for(const [i,row] of rows.entries()){
    if(keys.has(row.key))row.key+=':duplicate:'+i;
    keys.add(row.key);
    row.refs=[...new Set(row.refs.filter(Boolean))];
    for(const id of row.refs)usage.set(id,(usage.get(id)??0)+1);
  }
  for(const row of rows)row.refs=row.refs.filter(id=>usage.get(id)===1);
  return rows;
}

function endpoint(e={}) {
  const type=text(e?.endpointType), nni=type==='nni'?e.nniEndpoint:null;
  const n=nni??(type==='interface'?e.interfaceLinkEndpoint:type==='switchport'?e.switchPortLinkEndpoint:
    type==='subinterface'?e.subInterfaceLinkEndpoint:null);
  const kind=nni?nni.endpointType:type, id=nni?nni.endpointId:e?.endpointId;
  return {type, name:text(e?.name)??text(nni?.endpointName), nodeId:text(n?.nodeId), nodeName:text(n?.nodeName),
    location:text(nni?.locationName), ref:['switchport','subinterface','interface'].includes(kind)?ref(kind,id):null};
}
export function connection(l) {
  return {id:l.id,name:l.name||l.id,transport:text(l.transportType),kind:text(l.linkType),state:text(l.overallState),
    a:endpoint(l.source),z:endpoint(l.dest)};
}
export async function connectionDetail(l, getNode) {
  const link=connection(l), cache=new Map();
  async function resolve(end) {
    const result={...end,portName:null,portKey:null,reason:'Physical port not reported'};
    if(!end.nodeId)return result;
    if(!cache.has(end.nodeId)) cache.set(end.nodeId,getNode(end.nodeId).then(n=>{
      if(n.id!==end.nodeId)throw Error('Node mismatch');
      return {name:text(n.name),ports:portInventory(n)};
    }));
    try {
      const {name,ports}=await cache.get(end.nodeId); result.nodeName??=name;
      const port=end.ref && ports.find(p=>p.refs.includes(end.ref));
      if(port?.label)return {...result,portName:port.label,portKey:port.key,reason:null};
    } catch(e) {
      if(e.status===401)throw e;
      result.reason=e.status===403?'Port inventory restricted':'Port inventory unavailable';
    }
    return result;
  }
  const [a,z]=await Promise.all([resolve(link.a),resolve(link.z)]);
  return {...link,a,z};
}
