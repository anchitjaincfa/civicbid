import { InstantSchema, type Lead, type SourceResult } from '../shared/model.js';
export type Provider=SourceResult & {coverageLimit:number;dropped:number};
export const SOURCE_DIRECTORY=[
 {name:'Los Angeles RAMP',city:'Los Angeles',url:'https://www.rampla.org/',mode:'manual'},
 {name:'San Francisco City Partner',city:'San Francisco',url:'https://sfcitypartner.sfgov.org/',mode:'manual'},
 {name:'San Diego vendor opportunities',city:'San Diego',url:'https://www.sandiego.gov/purchasing/vendor',mode:'manual'},
 {name:'Sacramento Bid Center',city:'Sacramento',url:'https://www.cityofsacramento.gov/finance/procurement/bid-opportunities',mode:'manual'},
 {name:'West Sacramento OpenGov',city:'West Sacramento',url:'https://www.cityofwestsacramento.org/government/departments/economic-development-and-housing/bid-and-contract-opportunities',mode:'manual'}
] as const;
const CONFIG={
 la:{name:'Los Angeles RAMP',url:'https://data.lacity.org/resource/hf3r-utnq.json?$limit=500&$where=lower(stagename)%20in(%27open%27,%27amended%27)&$order=bidpost%20DESC,rampid',meta:'https://data.lacity.org/api/views/hf3r-utnq.json'},
 sf:{name:'San Francisco open bids',url:'https://data.sf.gov/resource/eshn-8t3a.json?$limit=500&$where=lower(status)%20in(%27open%27,%27amended%27)&$order=open_date%20DESC,event_id',meta:'https://data.sf.gov/api/views/eshn-8t3a.json'}
} as const;
function string(v:unknown,max=1000):string{return typeof v==='string'?v.slice(0,max):'';}
function object(v:unknown):Record<string,unknown>{return v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:{};}
export function safeHttps(v:unknown):string{try{const u=new URL(string(v,2000));return u.protocol==='https:'&&!u.username&&!u.password?u.href:'';}catch{return '';}}
export function utcDate(v:unknown):string|null{const x=string(v,100);if(!x)return null;const s=/[zZ]$|[+-]\d{2}:?\d{2}$/.test(x)?x:x+'Z';const parsed=InstantSchema.safeParse(s);return parsed.success?new Date(parsed.data).toISOString():null;}
export function mapLA(raw:Record<string,unknown>,utcDocumented=false):Lead|null{
 const id=string(raw.rampid,100),title=string(raw.title),sourceUrl=safeHttps(object(raw.url).url);
 if(!id||!title||!sourceUrl)return null;
 return {id:'la-ramp:'+id,provider:'la',title,agency:string(raw.department),county:'Los Angeles',status:string(raw.stagename,100),category:string(raw.category,200),procurementType:string(raw.type,100),sourceUrl,publishedAt:utcDocumented?(utcDate(raw.bidpost)??''):'',sourceUpdatedAt:'',deadlineAtUtc:utcDocumented?(utcDate(raw.closedate)??''):'',deadlineOriginalText:string(raw.closedate,100),deadlineTimezoneVerified:utcDocumented&&!!utcDate(raw.closedate),raw};
}
export function mapSF(raw:Record<string,unknown>):Lead|null{
 const id=string(raw.event_id,100),title=string(raw.title),sourceUrl=safeHttps(object(raw.sfcitypartner_link).url);
 if(!id||!title||!sourceUrl)return null;
 return {id:'sf:'+id,provider:'sf',title,agency:string(raw.department),county:'San Francisco',status:string(raw.status,100),category:string(raw.category,200),procurementType:string(raw.type,100),sourceUrl,publishedAt:'',sourceUpdatedAt:'',deadlineAtUtc:'',deadlineOriginalText:string(raw.due_date,100),deadlineTimezoneVerified:false,raw};
}
export async function fetchJsonBounded(url:string,fetcher:typeof fetch=fetch):Promise<unknown>{
 const response=await fetcher(url,{redirect:'error',signal:AbortSignal.timeout(8000),headers:{Accept:'application/json'}});
 if(!response.ok)throw new Error('Official source returned HTTP '+response.status);
 if(!/application\/(?:[a-z.+-]*\+)?json/i.test(response.headers.get('content-type')??''))throw new Error('Official source did not return JSON');
 const advertised=Number(response.headers.get('content-length')??'0');if(advertised>2000000)throw new Error('Official source exceeded response limit');
 if(!response.body)throw new Error('Official source returned an empty body');
 const reader=response.body.getReader();const chunks:Uint8Array[]=[];let size=0;
 try{while(true){const part=await reader.read();if(part.done)break;size+=part.value.byteLength;if(size>2000000)throw new Error('Official source exceeded response limit');chunks.push(part.value);}}
 finally{await reader.cancel().catch(()=>{});}
 const data=new Uint8Array(size);let offset=0;for(const c of chunks){data.set(c,offset);offset+=c.length;}
 return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data));
}
export type SourceCache={get:(id:string)=>Promise<Provider|null>;set:(id:string,p:Provider)=>Promise<void>};
const memory=new Map<string,{expires:number,value:Provider}>();const inflight=new Map<string,Promise<Provider>>();
export async function loadProvider(id:'la'|'sf',fetcher:typeof fetch=fetch,cache?:SourceCache):Promise<Provider>{
 const cached=memory.get(id);if(cached&&cached.expires>Date.now())return cached.value;
 if(inflight.has(id))return inflight.get(id)!;
 const promise=(async()=>{
  const persistent=await cache?.get(id).catch(()=>null);if(persistent){memory.set(id,{expires:Date.now()+900000,value:persistent});return persistent;}
  const c=CONFIG[id],now=new Date().toISOString();
  try{
   const [rowResult,metaResult]=await Promise.allSettled([fetchJsonBounded(c.url,fetcher),fetchJsonBounded(c.meta,fetcher)]);
   if(rowResult.status==='rejected')throw rowResult.reason;
   const rows=rowResult.value,meta=metaResult.status==='fulfilled'?metaResult.value:{};
   if(!Array.isArray(rows)||rows.length>500)throw new Error('Official source schema or row limit changed');
   const columns=Array.isArray(object(meta).columns)?object(meta).columns as unknown[]:[];
   const utcDocumented=['closedate','bidpost'].every(field=>columns.some(c=>{const value=object(c);return value.fieldName===field&&/(^|[^a-z])UTC([^a-z]|$)|coordinated universal time/i.test(string(value.description,5000));}));
   const seen=new Set<string>();const leads:Lead[]=[];let dropped=0;
   for(const row of rows){const lead=id==='la'?mapLA(object(row),utcDocumented):mapSF(object(row));if(!lead||seen.has(lead.id)){dropped++;continue;}seen.add(lead.id);leads.push(lead);}
   const updated=object(meta).rowsUpdatedAt;const at=typeof updated==='number'&&Number.isFinite(updated)?new Date(updated*1000).toISOString():null;
   const value:Provider={provider:id,title:c.name,fetchedAt:now,datasetUpdatedAt:at??'',coverageLimit:500,truncated:rows.length===500,dropped,leads:leads.map(lead=>({...lead,sourceUpdatedAt:at??''}))};
   memory.set(id,{expires:Date.now()+900000,value});await cache?.set(id,value).catch(()=>{});return value;
  }catch(e){
   const error=e instanceof Error?e.message:'Official source unavailable';
   const value:Provider=cached?{...cached.value,stale:true,error}:{provider:id,title:c.name,fetchedAt:now,datasetUpdatedAt:'',coverageLimit:500,truncated:false,dropped:0,error,leads:[]};
   memory.set(id,{expires:Date.now()+60000,value});return value;
  }
 })();inflight.set(id,promise);try{return await promise;}finally{inflight.delete(id);}
}
export async function loadSources(cache?:SourceCache){return {providers:await Promise.all([loadProvider('la',fetch,cache),loadProvider('sf',fetch,cache)]),directory:SOURCE_DIRECTORY};}
export function clearSourceCacheForTests(){memory.clear();inflight.clear();}
