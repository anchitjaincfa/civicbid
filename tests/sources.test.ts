import {describe,it,expect,beforeEach} from 'vitest';
import {mapLA,mapSF,utcDate,safeHttps,fetchJsonBounded,loadProvider,clearSourceCacheForTests} from '../server/sources.js';
beforeEach(clearSourceCacheForTests);
describe('official opportunity sources',()=>{
 it('resolves documented LA UTC and keeps SF floating deadline unknown',()=>{
  const la=mapLA({rampid:'1',title:'Valve work',closedate:'2026-10-29T21:00:00',url:{url:'https://www.rampla.org/a'}});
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
  let calls=0;const f:typeof fetch=async(url)=>{calls++;return new Response(JSON.stringify(String(url).includes('/api/views')?{rowsUpdatedAt:1793205007}:[{rampid:'1',title:'A',url:{url:'https://www.rampla.org/a'}},{rampid:'1',title:'A',url:{url:'https://www.rampla.org/a'}},{title:'Missing identity'}]),{headers:{'Content-Type':'application/json'}});};
  const p=await loadProvider('la',f);expect(p.error).toBeUndefined();expect(p.leads).toHaveLength(1);expect(p.dropped).toBe(2);expect(p.datasetUpdatedAt).toBe('2026-10-28T16:30:07.000Z');
  await loadProvider('la',f);expect(calls).toBe(2);
 });
 it('shows source failure without inventing leads',async()=>{
  const p=await loadProvider('sf',async()=>{throw new Error('source offline');});expect(p.error).toBe('source offline');expect(p.leads).toEqual([]);
 });
});
