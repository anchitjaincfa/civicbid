import {describe,it,expect,beforeEach} from 'vitest';
import {mapLA,mapSF,utcDate,safeHttps,fetchJsonBounded,loadProvider,clearSourceCacheForTests} from '../server/sources.js';
beforeEach(clearSourceCacheForTests);
describe('official opportunity sources',()=>{
 it('resolves documented LA UTC and keeps SF floating deadline unknown',()=>{
  const la=mapLA({rampid:'1',title:'Valve work',closedate:'2026-10-29T21:00:00',url:{url:'https://www.rampla.org/a'}},true);
  expect(la?.deadlineAtUtc).toBe('2026-10-29T21:00:00.000Z');expect(la?.deadlineTimezoneVerified).toBe(true);
  const sf=mapSF({event_id:'2',title:'Plumbing',due_date:'2026-11-01T01:30:00',sfcitypartner_link:{url:'https://sfcitypartner.sfgov.org/a'}});
  expect(sf?.deadlineAtUtc).toBe('');expect(sf?.deadlineOriginalText).toBe('2026-11-01T01:30:00');expect(sf?.deadlineTimezoneVerified).toBe(false);
 });
 it('rejects unsafe URLs and malformed dates',()=>{expect(safeHttps('javascript:alert(1)')).toBe('');expect(safeHttps('https://user:pass@example.com')).toBe('');expect(utcDate('not-a-date')).toBe(null);expect(mapLA({rampid:'1',title:'x',url:{url:'http://example.com'}})).toBe(null);});
 it('fails on HTML and oversize responses',async()=>{
  await expect(fetchJsonBounded('https://example.com',async()=>new Response('<html>',{headers:{'Content-Type':'text/html'}}))).rejects.toThrow('JSON');
  await expect(fetchJsonBounded('https://example.com',async()=>new Response('{}',{headers:{'Content-Type':'application/json','Content-Length':'2000001'}}))).rejects.toThrow('limit');
 });
 it('deduplicates source identities and reports dropped records',async()=>{
  let calls=0;const f:typeof fetch=async(url)=>{calls++;return new Response(JSON.stringify(String(url).includes('/api/views')?{rowsUpdatedAt:1793205007,columns:[{fieldName:'closedate',description:'Date in UTC'},{fieldName:'bidpost',description:'Date in UTC'}]}:[{rampid:'1',title:'A',url:{url:'https://www.rampla.org/a'}},{rampid:'1',title:'A',url:{url:'https://www.rampla.org/a'}},{title:'Missing identity'}]),{headers:{'Content-Type':'application/json'}});};
  const p=await loadProvider('la',f);expect(p.error).toBeUndefined();expect(p.leads).toHaveLength(1);expect(p.dropped).toBe(2);expect(p.datasetUpdatedAt).toBe('2026-10-28T16:30:07.000Z');
  await loadProvider('la',f);expect(calls).toBe(2);
 });
 it('shows source failure without inventing leads',async()=>{
  const p=await loadProvider('sf',async()=>{throw new Error('source offline');});expect(p.error).toBe('source offline');expect(p.leads).toEqual([]);
 });
});

describe('source transport and metadata safety',()=>{
 it('does not verify LA timezone without supporting column metadata',()=>{
  const lead=mapLA({rampid:'1',title:'Valve work',closedate:'2026-10-29T21:00:00',url:{url:'https://www.rampla.org/a'}});
  expect(lead?.deadlineAtUtc).toBe('');expect(lead?.deadlineTimezoneVerified).toBe(false);
 });
 it('rejects invalid calendar instants rather than normalizing them',()=>{expect(utcDate('2026-02-30T12:00:00')).toBe(null);});
 it('bounds streamed content and rejects malformed UTF8 and redirects',async()=>{
  const stream=new ReadableStream<Uint8Array>({start(c){c.enqueue(new Uint8Array(1000000));c.enqueue(new Uint8Array(1000000));c.enqueue(new Uint8Array(1));c.close();}});
  await expect(fetchJsonBounded('https://example.com',async()=>new Response(stream,{headers:{'Content-Type':'application/json'}}))).rejects.toThrow('limit');
  await expect(fetchJsonBounded('https://example.com',async()=>new Response(new Uint8Array([0xc3,0x28]),{headers:{'Content-Type':'application/json'}}))).rejects.toThrow();
  let redirectMode:RequestRedirect|undefined;
  await expect(fetchJsonBounded('https://example.com',async(_url,init)=>{redirectMode=init?.redirect;return new Response('{}',{status:302,headers:{'Content-Type':'application/json'}});})).rejects.toThrow('302');
  expect(redirectMode).toBe('error');
 });
 it('uses a fresh persistent cache without contacting upstream',async()=>{
  const cached={provider:'sf' as const,title:'SF',fetchedAt:'2026-10-28T00:00:00Z',datasetUpdatedAt:'',truncated:false,coverageLimit:500,dropped:0,leads:[]};
  const p=await loadProvider('sf',async()=>{throw new Error('must not fetch');},{get:async()=>cached,set:async()=>{}});
  expect(p).toEqual(cached);
 });
 it('requests current statuses and deterministic newest-first coverage',async()=>{
  const urls:string[]=[];
  await loadProvider('la',async(url)=>{urls.push(String(url));return new Response(JSON.stringify(String(url).includes('/api/views')?{rowsUpdatedAt:1793205007,columns:[{fieldName:'closedate',description:'UTC'},{fieldName:'bidpost',description:'UTC'}]}:[]),{headers:{'Content-Type':'application/json'}});});
  const u=new URL(urls.find(x=>x.includes('/resource/'))!);expect(u.searchParams.get('$where')).toContain("lower(stagename)");expect(u.searchParams.get('$order')).toBe('bidpost DESC,rampid');expect(u.searchParams.get('$limit')).toBe('500');
 });
});

it('degrades metadata failure to unverified deadlines while keeping official notices',async()=>{
 clearSourceCacheForTests();
 const p=await loadProvider('la',async(url)=>{if(String(url).includes('/api/views'))throw new Error('metadata unavailable');return new Response(JSON.stringify([{rampid:'1',title:'Valve work',closedate:'2026-10-29T21:00:00',url:{url:'https://www.rampla.org/a'}}]),{headers:{'Content-Type':'application/json'}});});
 expect(p.error).toBeUndefined();expect(p.leads).toHaveLength(1);expect(p.leads[0].deadlineTimezoneVerified).toBe(false);expect(p.leads[0].deadlineAtUtc).toBe('');
});
