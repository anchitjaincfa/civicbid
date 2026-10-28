import {describe,it,expect,beforeAll,afterAll,beforeEach} from 'vitest';
import pg from 'pg';
import {createServer} from 'node:http';
import type {AddressInfo} from 'node:net';
import {ApiService} from '../server/service.js';
import {probeRuntime} from '../server/db.js';
import {emptyEstimate,emptyWorkspace,digestArtifacts} from '../shared/domain.js';
import type {WorkspaceEnvelope,BidInput,BidCommand} from '../shared/model.js';
const dsn=process.env.APP_DATABASE_URL??process.env.RUNTIME_DATABASE_URL;
const ownerDsn=process.env.MIGRATION_DATABASE_URL;
const configured=!!(dsn&&ownerDsn);
describe.skipIf(!configured&&!process.env.CI)('PostgreSQL-backed API and authority',()=>{
 let runtime:pg.Pool,owner:pg.Pool,service:ApiService,server:ReturnType<typeof createServer>,base:string;
 const createdIds:string[]=[];let testNow:string;
 beforeAll(async()=>{
  if(!configured)throw new Error('CI must configure runtime and migration DSNs; refusing to skip database tests');
  runtime=new pg.Pool({connectionString:dsn,max:6});owner=new pg.Pool({connectionString:ownerDsn,max:2});
  testNow=new Date().toISOString();service=new ApiService(runtime,{...process.env,NODE_ENV:'test',IP_HASH_SALT:'ci-only-civicbid-ip-salt'},()=>testNow);
  server=createServer((req,res)=>{void service.handle(req,res);});await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
 });
 beforeEach(async()=>{await owner.query('DELETE FROM request_buckets');});
 afterAll(async()=>{
  for(const id of createdIds)await owner.query('DELETE FROM workspaces WHERE id=$1',[id]);
  await new Promise<void>(resolve=>server.close(()=>resolve()));await runtime.end();await owner.end();
 });
 async function request(action:string,method='GET',data?:unknown,key?:string,extra:Record<string,string>={}){
  const response=await fetch(base+'/api/index?action='+action,{method,headers:{...(method==='POST'?{'Content-Type':'application/json'}:{}),...(key?{Authorization:'Bearer '+key}:{}),...extra},...(method==='POST'?{body:JSON.stringify(data??{})}:{})});
  return {status:response.status,data:await response.json()};
 }
 async function create(name='Integration fixture',copyExample=false):Promise<WorkspaceEnvelope&{key:string}>{
  const response=await request('create','POST',{name,copyExample});expect(response.status).toBe(201);createdIds.push(response.data.workspaceId);return response.data;
 }
 function input(title='Source-grounded test bid'):BidInput{
  const due=new Date(Date.now()+7*86400000).toISOString().slice(0,10)+'T14:00';
  return {title,agency:'Fictional integration agency',county:'Los Angeles',procurementType:'IFB',noticeStatus:'open',sourceId:'',requiredClass:'C-36',dueLocal:due,dueTimezone:'America/Los_Angeles',deadlineOriginalText:'Fixture date; no real solicitation',deadlineVerified:true,estimatedValueCents:500000,workType:'maintenance',sourceText:'Fixture scope: inspect and repair a water valve. All requirements must be reviewed by the test operator.',sourceUrl:'https://example.com/fixture',sourceKind:'text',synthetic:false};
 }
 async function addBid(ws:WorkspaceEnvelope&{key:string},title?:string){const r=await request('bid-create','POST',{expectedWorkspaceRevision:ws.revision,input:input(title)},ws.key);expect(r.status).toBe(200);return {...r.data,key:ws.key} as WorkspaceEnvelope&{key:string};}
 async function command(ws:WorkspaceEnvelope&{key:string},bidId:string,c:BidCommand){
  const b=ws.bids.find(x=>x.id===bidId)!;const r=await request('bid','POST',{bidId,expectedRevision:b.revision,command:c},ws.key);expect(r.status,JSON.stringify(r.data)).toBe(200);return {...r.data,key:ws.key} as WorkspaceEnvelope&{key:string};
 }
 it('actively probes runtime authority and reports only booleans',async()=>{
  const db=await runtime.connect();try{const probe=await probeRuntime(db);expect(probe.attempted).toBe(2);expect(probe.restricted).toBe(true);}finally{db.release();}
  const r=await request('health');expect(r.status).toBe(200);expect(r.data).toEqual({ok:true,database:true,runtimeRestricted:true,extractorConfigured:!!(process.env.ANTHROPIC_API_KEY&&process.env.ANTHROPIC_MODEL)});
  const role=await runtime.query("SELECT rolname,rolinherit,rolsuper,rolcreaterole,rolcreatedb,rolbypassrls FROM pg_roles WHERE rolname=current_user");
  expect(role.rows[0]).toMatchObject({rolname:'civicbid_app',rolinherit:false,rolsuper:false,rolcreaterole:false,rolcreatedb:false,rolbypassrls:false});
  const membership=await runtime.query("SELECT pg_has_role(current_user,pg_get_userbyid(relowner),'MEMBER') AS member FROM pg_class WHERE oid='public.workspaces'::regclass");expect(membership.rows[0].member).toBe(false);
 });
 it('rejects foreign origins, missing authorization and URL keys',async()=>{
  expect((await request('create','POST',{name:'x' },undefined,{Origin:'https://evil.example'})).status).toBe(403);
  expect((await request('read')).status).toBe(401);
  expect((await request('read&key=secret')).status).toBe(400);
  expect((await request('create','GET')).status).toBe(405);
 });
 it('stores hashes only and separates viewer/editor/owner permissions',async()=>{
  const ws=await create();expect(ws.bids).toHaveLength(0);expect(ws.key).toMatch(/^[A-Za-z0-9_-]{43}$/);
  const stored=await owner.query('SELECT key_hash FROM capabilities WHERE workspace_id=$1',[ws.workspaceId]);expect(stored.rows[0].key_hash).not.toBe(ws.key);expect(stored.rows[0].key_hash).toHaveLength(64);
  const view=await request('key-create','POST',{role:'viewer',label:'Read only'},ws.key);expect(view.status).toBe(200);const viewer=view.data.key;
  const read=await request('read','GET',undefined,viewer);expect(read.status).toBe(200);expect(read.data.keys).toBeUndefined();expect(JSON.stringify(read.data)).not.toContain('key_hash');
  expect((await request('workspace','POST',{expectedRevision:0,command:{type:'rename',name:'forbidden'}},viewer)).status).toBe(403);
  expect((await request('keys','GET',undefined,viewer)).status).toBe(403);
  const editor=(await request('key-create','POST',{role:'editor',label:'Estimator'},ws.key)).data.key;
  expect((await request('key-create','POST',{role:'owner',label:'Escalation'},editor)).status).toBe(403);
  const ownerKey=ws.keys!.find(k=>k.role==='owner')!;expect((await request('key-revoke','POST',{id:ownerKey.id},ws.key)).status).toBe(409);
 });
 it('enforces cross-tenant bid/snapshot scope, revision CAS, strict patches and atomic audit',async()=>{
  let a=await addBid(await create('Tenant A'));const b=await addBid(await create('Tenant B'));const aBid=a.bids[0],bBid=b.bids[0];
  expect((await request('packet&bidId='+aBid.id,'GET',undefined,b.key)).status).toBe(404);
  expect((await request('bid','POST',{bidId:aBid.id,expectedRevision:aBid.revision,command:{type:'narrative',text:'wrong tenant'}},b.key)).status).toBe(404);
  const baseline=await owner.query('SELECT count(*)::int AS n FROM audit WHERE workspace_id=$1',[a.workspaceId]);
  const stale=await request('bid','POST',{bidId:aBid.id,expectedRevision:99,command:{type:'narrative',text:'stale'}},a.key);expect(stale.status).toBe(409);
  expect((await owner.query('SELECT count(*)::int AS n FROM audit WHERE workspace_id=$1',[a.workspaceId])).rows[0].n).toBe(baseline.rows[0].n);
  const fake={id:'foreign-citation',label:'Bad citation',kind:'other',snapshotId:b.snapshots[0].id,start:0,end:7,quote:b.snapshots[0].text.slice(0,7),applicability:'required',reason:'',documentId:'',confirmed:true};
  expect((await request('bid','POST',{bidId:aBid.id,expectedRevision:aBid.revision,command:{type:'requirement',requirement:fake}},a.key)).status).toBe(400);
  expect((await request('bid','POST',{bidId:aBid.id,expectedRevision:aBid.revision,command:{type:'narrative',text:'x',approvalId:'forged'}},a.key)).status).toBe(400);
  const changed=await command(a,aBid.id,{type:'source',text:'New normalized source.\r\nInsurance must be reviewed.',url:'https://example.com/updated',kind:'text'});a=changed;
  expect(a.snapshots).toHaveLength(2);expect(a.snapshots.at(-1)!.text).not.toContain('\r');expect(a.bids[0].revision).toBe(1);
  const foreignInsert=await runtime.query('INSERT INTO snapshots(id,workspace_id,bid_id,data,created_at) VALUES(gen_random_uuid(),$1,$2,$3,now())',[a.workspaceId,bBid.id,'{}']).then(()=>false,()=>true);expect(foreignInsert).toBe(true);
 });
 it('denies UPDATE DELETE TRUNCATE on all runtime-immutable tables and public DDL',async()=>{
  let attempts=0;
  for(const table of ['snapshots','audit','approval_records','submission_events','outcome_events']){
   for(const sql of ['UPDATE '+table+" SET data='{}'::jsonb WHERE false",'DELETE FROM '+table+' WHERE false','TRUNCATE '+table]){
    const statement=table==='audit'?sql.replace("SET data='{}'::jsonb","SET details='{}'::jsonb"):sql;
    const error=await runtime.query(statement).then(()=>null,e=>e);attempts++;expect(error?.code,statement).toBe('42501');
   }
  }expect(attempts).toBe(15);
  expect((await runtime.query('CREATE TABLE public.forbidden_test(id int)').then(()=>null,e=>e)).code).toBe('42501');
  const ownerName=(await owner.query("SELECT pg_get_userbyid(relowner) AS owner FROM pg_class WHERE oid='public.workspaces'::regclass")).rows[0].owner;
  const escapedOwner='"'+String(ownerName).replace(/"/g,'""')+'"';
  expect((await runtime.query('SET ROLE '+escapedOwner).then(()=>null,e=>e)).code).toBe('42501');
  expect((await runtime.query('SET SESSION AUTHORIZATION '+escapedOwner).then(()=>null,e=>e)).code).toBe('42501');
  expect((await runtime.query('DELETE FROM workspaces WHERE false').then(()=>null,e=>e)).code).toBe('42501');
  expect((await runtime.query('DELETE FROM bids WHERE false').then(()=>null,e=>e)).code).toBe('42501');
  const triggers=await owner.query("SELECT count(*)::int AS n FROM pg_trigger WHERE tgname IN('immutable_rows','immutable_truncate') AND tgrelid IN('snapshots'::regclass,'audit'::regclass,'approval_records'::regclass,'submission_events'::regclass,'outcome_events'::regclass)");
  expect(triggers.rows[0].n).toBe(10);
  await owner.query('GRANT UPDATE ON snapshots TO civicbid_app');
  try{expect((await runtime.query('UPDATE snapshots SET data=data WHERE false').then(()=>null,e=>e)).code).toBe('42501');}
  finally{await owner.query('REVOKE UPDATE ON snapshots FROM civicbid_app');}
 });
 it('preserves exact historic approval across edits and appends receipt/correction/outcome events',async()=>{
  let ws=await create('Reviewed bid fixture');const profile={...emptyWorkspace().profile,companyName:'Fixture plumbing',licenseNumber:'TEST-ONLY',licenseExpiresOn:new Date(Date.now()+90*86400000).toISOString().slice(0,10)};
  const p=await request('workspace','POST',{expectedRevision:ws.revision,command:{type:'profile',profile}},ws.key);expect(p.status).toBe(200);ws={...p.data,key:ws.key};
  ws=await addBid(ws);const bidId=ws.bids[0].id;
  const estimate=emptyEstimate();estimate.lines=[{id:'labor',item:'1',description:'Fixture labor',category:'labor',quantityMilli:8000,unitCents:10000,burdenBps:0}];estimate.wage={...estimate.wage,required:'no',reason:'Test fixture only: explicit applicability review'};
  for(const c of [{type:'estimate',estimate},{type:'decision',decision:'bid',reason:'Reviewed fixture'},{type:'reviewRequirements'},{type:'reviewItems',reviewed:true},{type:'checkSource'}] as BidCommand[])ws=await command(ws,bidId,c);
  const oldPreview=await request('packet&bidId='+bidId+'&mode=draft','GET',undefined,ws.key),unchangedBidRevision=ws.bids[0].revision;
  const changedProfile={...ws.workspace.profile,contactName:'Updated after bid preview'};
  const profileWrite=await request('workspace','POST',{expectedRevision:ws.revision,command:{type:'profile',profile:changedProfile}},ws.key);expect(profileWrite.status).toBe(200);ws={...profileWrite.data,key:ws.key};expect(ws.bids[0].revision).toBe(unchangedBidRevision);
  const staleApproval=await request('bid','POST',{bidId,expectedRevision:unchangedBidRevision,command:{type:'approve',expectedManifestHash:oldPreview.data.hash}},ws.key);expect(staleApproval.status).toBe(409);expect((await owner.query('SELECT 1 FROM approval_records WHERE workspace_id=$1',[ws.workspaceId])).rowCount).toBe(0);
  const currentPreview=await request('packet&bidId='+bidId+'&mode=draft','GET',undefined,ws.key);expect(currentPreview.data.hash).not.toBe(oldPreview.data.hash);
  ws=await command(ws,bidId,{type:'approve',expectedManifestHash:currentPreview.data.hash});
  const approval=ws.approvalRecords[0];expect(approval).toBeTruthy();expect(approval.artifacts).toEqual([]);expect(ws.bids[0].data.approvalId).toBe(approval.id);
  const packet=await request('packet&bidId='+bidId+'&mode=approved','GET',undefined,ws.key);expect(packet.data.mode).toBe('approved');expect((await digestArtifacts(packet.data.artifacts)).hash).toBe(approval.manifestHash);
  const raceRevision=ws.bids[0].revision;
  const edits=await Promise.all([request('bid','POST',{bidId,expectedRevision:raceRevision,command:{type:'narrative',text:'Edited after approval'}},ws.key),request('bid','POST',{bidId,expectedRevision:raceRevision,command:{type:'narrative',text:'Edited after approval'}},ws.key)]);
  expect(edits.map(x=>x.status).sort()).toEqual([200,409]);ws={...edits.find(x=>x.status===200)!.data,key:ws.key};expect(ws.bids[0].data.approvalId).toBe('');
  const invalidated=await request('packet&bidId='+bidId+'&mode=approved','GET',undefined,ws.key);expect(invalidated.data.mode).toBe('draft');
  const historic=await request('packet&bidId='+bidId+'&approvalId='+approval.id,'GET',undefined,ws.key);expect(historic.data.historical).toBe(true);expect((await digestArtifacts(historic.data.artifacts)).hash).toBe(approval.manifestHash);
  ws=await command(ws,bidId,{type:'recordReceipt',approvalId:approval.id,receivedAt:approval.approvedAt,method:'Official portal, manual upload',confirmation:'TEST-RECEIPT',receiptUrl:'https://example.com/receipt',notes:'User-reported test',supersedesId:'',correctionReason:''});
  const first=ws.submissionEvents[0];expect(first.approvalId).toBe(approval.id);expect(first.reportedLate).toBe(false);
  const correction:BidCommand={type:'recordReceipt',approvalId:approval.id,receivedAt:approval.approvedAt,method:'Official portal, manual upload',confirmation:'TEST-CORRECTED',receiptUrl:'https://example.com/receipt',notes:'Corrected receipt',supersedesId:first.id,correctionReason:'Corrected confirmation number'};
  const receiptRevision=ws.bids[0].revision;
  const corrections=await Promise.all([request('bid','POST',{bidId,expectedRevision:receiptRevision,command:correction},ws.key),request('bid','POST',{bidId,expectedRevision:receiptRevision,command:correction},ws.key)]);
  expect(corrections.map(x=>x.status).sort()).toEqual([200,409]);ws={...corrections.find(x=>x.status===200)!.data,key:ws.key};
  expect(ws.submissionEvents).toHaveLength(2);expect(ws.submissionEvents.find(e=>e.id===ws.bids[0].data.receiptHeadId)!.fieldDiff.confirmation).toEqual({from:'TEST-RECEIPT',to:'TEST-CORRECTED'});
  const head=ws.bids[0].data.receiptHeadId;
  ws=await command(ws,bidId,{type:'recordOutcome',submissionEventId:head,status:'won',awardCents:120000,tabulation:[{bidder:'Fixture plumbing',amountCents:120000,ours:true}],notes:'Test fixture',supersedesId:'',correctionReason:''});
  expect(ws.outcomeEvents).toHaveLength(1);expect(ws.bids[0].data.outcomeStatus).toBe('won');
  const stored=await owner.query('SELECT data FROM approval_records WHERE workspace_id=$1 AND id=$2',[ws.workspaceId,approval.id]);expect((await digestArtifacts(stored.rows[0].data.artifacts)).hash).toBe(approval.manifestHash);
 });
 it('keeps copied samples sticky and blocks real approval',async()=>{
  const ws=await create('Copied sample',true);expect(ws.workspace.synthetic).toBe(true);expect(ws.bids).toHaveLength(3);expect(ws.bids.every(b=>b.data.synthetic)).toBe(true);
  const b=ws.bids[0];expect((await request('bid','POST',{bidId:b.id,expectedRevision:b.revision,command:{type:'approve',expectedManifestHash:'0'.repeat(64)}},ws.key)).status).toBe(403);
  const packet=await request('packet&bidId='+b.id,'GET',undefined,ws.key);expect(packet.data.mode).toBe('draft');expect(packet.data.artifacts[0].content).toContain('SAMPLE');
 });
 it('serializes concurrent owner revocation without losing the last owner',async()=>{
  const a=await create('Owner race');const added=await request('key-create','POST',{role:'owner',label:'Owner B'},a.key);expect(added.status).toBe(200);const keyB=added.data.key,ownerA=a.keys!.find(k=>k.role==='owner')!,ownerB=added.data.keys.find((k:{id:string})=>k.id!==ownerA.id);
  const results=await Promise.all([request('key-revoke','POST',{id:ownerB.id},a.key),request('key-revoke','POST',{id:ownerA.id},keyB)]);
  expect(results.filter(r=>r.status===200)).toHaveLength(1);expect(results.some(r=>r.status===401||r.status===409)).toBe(true);
  const owners=await owner.query("SELECT count(*)::int AS n FROM capabilities WHERE workspace_id=$1 AND role='owner' AND revoked_at IS NULL",[a.workspaceId]);expect(owners.rows[0].n).toBe(1);
 });
 it('allows only the narrow expiry cleanup exception and preserves active data',async()=>{
  const expired=await create('Expired cleanup fixture'),active=await create('Active cleanup fixture');
  await owner.query("UPDATE workspaces SET expires_at=now()-interval '1 second' WHERE id=$1",[expired.workspaceId]);
  const result=await runtime.query('SELECT public.purge_expired_workspaces() AS purged');expect(result.rows[0].purged).toBeGreaterThanOrEqual(1);
  expect((await owner.query('SELECT 1 FROM workspaces WHERE id=$1',[expired.workspaceId])).rowCount).toBe(0);
  expect((await owner.query('SELECT 1 FROM workspaces WHERE id=$1',[active.workspaceId])).rowCount).toBe(1);
  expect((await owner.query('SELECT 1 FROM audit WHERE workspace_id=$1',[expired.workspaceId])).rowCount).toBe(0);
  const fn=await owner.query("SELECT prosecdef,proconfig FROM pg_proc WHERE oid='public.purge_expired_workspaces()'::regprocedure");expect(fn.rows[0].prosecdef).toBe(true);expect(fn.rows[0].proconfig).toContain('search_path=pg_catalog, public, pg_temp');
  const tombstone=await owner.query("SELECT 1 FROM purge_tombstones WHERE workspace_hash=encode(sha256(convert_to($1::text,'UTF8')),'hex')",[expired.workspaceId]);expect(tombstone.rowCount).toBe(1);
  const functions=await owner.query("SELECT count(*)::int AS n FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname='purge_expired_workspaces'");expect(functions.rows[0].n).toBe(1);
  const publicExec=await owner.query("SELECT count(*)::int AS n FROM pg_proc p,LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid='public.purge_expired_workspaces()'::regprocedure AND a.grantee=0 AND a.privilege_type='EXECUTE'");expect(publicExec.rows[0].n).toBe(0);
 });
 it('bounds workspace writes and preserves security revocation and deletion',async()=>{
  const ws=await create('Write quota fixture'),view=await request('key-create','POST',{role:'viewer',label:'Revocable'},ws.key),viewerId=view.data.keys.find((k:{role:string})=>k.role==='viewer').id;
  const window=new Date(testNow);window.setUTCMinutes(0,0,0);
  await owner.query('INSERT INTO request_buckets(bucket,window_start,count) VALUES($1,$2,300) ON CONFLICT(bucket,window_start) DO UPDATE SET count=300',['write:'+ws.workspaceId,window.toISOString()]);
  const write=await request('workspace','POST',{expectedRevision:ws.revision,command:{type:'rename',name:'Rejected'}},ws.key);expect(write.status).toBe(429);expect(write.data.code).toBe('WRITE_LIMIT');
  const count=await owner.query('SELECT count FROM request_buckets WHERE bucket=$1',['write:'+ws.workspaceId]);expect(count.rows[0].count).toBe(300);
  expect((await request('key-revoke','POST',{id:viewerId},ws.key)).status).toBe(200);
  expect((await request('delete','POST',{confirm:'DELETE'},ws.key)).status).toBe(200);
 });
 it('enforces the audit cap while retaining revoke and delete escape actions',async()=>{
  const ws=await create('Audit quota fixture'),view=await request('key-create','POST',{role:'viewer',label:'Revoke at quota'},ws.key),viewerId=view.data.keys.find((k:{role:string})=>k.role==='viewer').id;
  await owner.query("INSERT INTO audit(id,workspace_id,actor_id,action,details,at) SELECT gen_random_uuid(),$1,$2,'fixture','{}'::jsonb,now() FROM generate_series(1,10000)",[ws.workspaceId,ws.actorId]);
  const rejected=await request('workspace','POST',{expectedRevision:ws.revision,command:{type:'rename',name:'Blocked by activity cap'}},ws.key);
  expect(rejected.status).toBe(413);expect(rejected.data.code).toBe('AUDIT_LIMIT');
  expect((await request('key-revoke','POST',{id:viewerId},ws.key)).status).toBe(200);
  expect((await request('delete','POST',{confirm:'DELETE'},ws.key)).status).toBe(200);
 });
 it('rejects new frozen packet growth beyond the workspace quota atomically',async()=>{
  let ws=await addBid(await create('Frozen quota fixture'));const bid=ws.bids[0],now=testNow;
  const {randomUUID}=await import('node:crypto');
  for(let i=0;i<5;i++){
   const id=randomUUID(),record={id,bidId:bid.id,manifestHash:String(i).repeat(64),manifest:[],artifacts:[{path:'fixture.txt',content:'x'.repeat(1700000),mime:'text/plain'}],canonicalVersion:'v1',algorithm:'SHA-256',actorId:ws.actorId,approvedAt:now,expiresAt:now,workspaceRevision:0,bidRevision:0,snapshotIds:[],dueAtUtc:'',deadlineVerified:false};
   await owner.query('INSERT INTO approval_records(id,workspace_id,bid_id,manifest_hash,data,created_at) VALUES($1,$2,$3,$4,$5,$6)',[id,ws.workspaceId,bid.id,record.manifestHash,JSON.stringify(record),now]);
  }
  const r=await request('bid','POST',{bidId:bid.id,expectedRevision:bid.revision,command:{type:'narrative',text:'Should roll back'}},ws.key);expect(r.status).toBe(413);expect(r.data.code).toBe('FROZEN_STORAGE_LIMIT');
  const persisted=await owner.query('SELECT revision,data FROM bids WHERE workspace_id=$1 AND id=$2',[ws.workspaceId,bid.id]);expect(persisted.rows[0].revision).toBe(bid.revision);expect(persisted.rows[0].data.narrative).toBe('');
 });
 it('caps total cloud workspaces before creating more stored data',async()=>{
  const {randomUUID}=await import('node:crypto'),seeded:string[]=[];const current=await owner.query('SELECT count(*)::int AS n FROM workspaces');
  try{
   for(let i=current.rows[0].n;i<19;i++){const id=randomUUID();seeded.push(id);createdIds.push(id);await owner.query("INSERT INTO workspaces(id,data,revision,created_at,updated_at,expires_at) VALUES($1,$2,0,now(),now(),now()+interval '90 days')",[id,JSON.stringify(emptyWorkspace('Cap fixture'))]);}
   const raced=await Promise.all([request('create','POST',{name:'Concurrent last slot A'}),request('create','POST',{name:'Concurrent last slot B'})]);
   expect(raced.map(r=>r.status).sort()).toEqual([201,429]);
   const winner=raced.find(r=>r.status===201)!;seeded.push(winner.data.workspaceId);createdIds.push(winner.data.workspaceId);
   const r=await request('create','POST',{name:'Beyond deployment cap'});expect(r.status).toBe(429);expect(r.data.code).toBe('WORKSPACE_CAP');expect((await owner.query('SELECT count(*)::int AS n FROM workspaces')).rows[0].n).toBe(20);
  }finally{for(const id of seeded)await owner.query('DELETE FROM workspaces WHERE id=$1',[id]);}
 });
 it('throttles the shared creation bucket and expires workspace access on delete',async()=>{
  const ws=await create('Deletion fixture');const deleted=await request('delete','POST',{confirm:'DELETE'},ws.key);expect(deleted.status).toBe(200);expect((await request('read','GET',undefined,ws.key)).status).toBe(401);
  // Fill only this test service's isolated HMAC bucket, preserving production/global configuration.
  const {createHmac}=await import('node:crypto');const stamp=new Date(testNow),window=new Date(stamp);window.setUTCMinutes(0,0,0);const bucket=createHmac('sha256','ci-only-civicbid-ip-salt').update(stamp.toISOString().slice(0,10)+':shared').digest('hex');
  await owner.query('INSERT INTO request_buckets(bucket,window_start,count) VALUES($1,$2,10) ON CONFLICT(bucket,window_start) DO UPDATE SET count=10',[bucket,window.toISOString()]);
  expect((await request('create','POST',{name:'Over cap'})).status).toBe(429);
 });
});
