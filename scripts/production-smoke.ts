import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {emptyWorkspace,emptyEstimate,canonicalJson} from '../shared/domain.js';
import type {WorkspaceEnvelope,BidInput,Artifact,ManifestEntry,BidCommand} from '../shared/model.js';
const raw=process.env.BASE_URL;if(!raw)throw new Error('BASE_URL is required');
const target=new URL(raw);assert.equal(target.protocol,'https:');assert.match(target.hostname,/^[a-z0-9-]+\.vercel\.app$/);target.pathname='/';target.search='';target.hash='';
const base=target.origin;
async function call(action:string,method='GET',body?:unknown,key?:string,expected=200){
 const r=await fetch(base+'/api/index?action='+action,{method,headers:{...(method==='POST'?{'Content-Type':'application/json'}:{}),...(key?{Authorization:'Bearer '+key}:{})},...(body!==undefined?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(30000)});
 assert.equal(r.status,expected,'Unexpected status for '+action.split('&')[0]);
 if(expected===200||expected===201){assert.match(r.headers.get('cache-control')||'',/no-store/);return await r.json();}
 await r.text();return null;
}
function verify(p:{hash:string;manifest:ManifestEntry[];artifacts:Artifact[]}){
 const files=[...p.artifacts].sort((a,b)=>a.path<b.path?-1:1).map(a=>({path:a.path,sha256:createHash('sha256').update(a.content).digest('hex'),bytes:Buffer.byteLength(a.content)}));
 assert.deepEqual(p.manifest,files);assert.equal(p.hash,createHash('sha256').update(canonicalJson({canonicalVersion:'v1',algorithm:'SHA-256',files})).digest('hex'));
}
const home=await fetch(base,{signal:AbortSignal.timeout(30000)});assert.equal(home.status,200);assert.match(home.headers.get('content-security-policy')||'',/script-src 'self'/);assert.match(await home.text(),/CivicBid/);
const health=await call('health');assert.deepEqual({ok:health.ok,database:health.database,runtimeRestricted:health.runtimeRestricted},{ok:true,database:true,runtimeRestricted:true});
const sources=await call('sources');assert.equal(sources.providers.length,2);
assert.ok(sources.providers.some((p:{error?:string;leads:unknown[]})=>!p.error&&p.leads.length>0),'No official source returned records');
const keys:string[]=[];let checks=5;
try{
 let env=await call('create','POST',{name:'Production verification — disposable fixture',copyExample:false},undefined,201) as WorkspaceEnvelope&{key:string};
 const key=env.key;keys.push(key);assert.equal(env.workspace.synthetic,false);
 const other=await call('create','POST',{name:'Isolation verification — disposable fixture',copyExample:false},undefined,201);keys.push(other.key);
 const profile={...emptyWorkspace().profile,companyName:'TEST ONLY — no actual contractor credential',licenseNumber:'TEST-ONLY',licenseExpiresOn:'2031-01-01'};
 env=await call('workspace','POST',{expectedRevision:env.revision,command:{type:'profile',profile}},key);
 const input:BidInput={title:'TEST ONLY — no real bid',agency:'Fictional verification agency',county:'Los Angeles',procurementType:'IFB',noticeStatus:'open',sourceId:'',requiredClass:'C-36',dueLocal:'2030-01-15T14:00',dueTimezone:'America/Los_Angeles',deadlineOriginalText:'Test fixture future deadline',deadlineVerified:true,estimatedValueCents:10000,workType:'unknown',sourceText:'TEST FIXTURE ONLY. Inspect a fictional valve. The test operator must review all requirements manually.',sourceUrl:'https://example.com/test-fixture',sourceKind:'text',synthetic:false};
 env=await call('bid-create','POST',{expectedWorkspaceRevision:env.revision,input},key);const bidId=env.bids[0].id;
 await call('packet&bidId='+bidId,'GET',undefined,other.key,404);checks++;
 const estimate=emptyEstimate();estimate.lines=[{id:'fixture',item:'1',description:'Test item',category:'material',quantityMilli:1000,unitCents:10000,burdenBps:0}];estimate.overheadBps=0;estimate.contingencyBps=0;estimate.wage.required='no';estimate.wage.reason='Test specification only; no real public project applicability claim.';
 const commands:BidCommand[]=[{type:'estimate',estimate},{type:'decision',decision:'bid',reason:'Internal verification fixture'},{type:'reviewRequirements'},{type:'reviewItems',reviewed:true},{type:'checkSource'}];
 async function command(c:BidCommand){const b=env.bids.find(b=>b.id===bidId)!;env=await call('bid','POST',{bidId,expectedRevision:b.revision,command:c},key);}
 for(const c of commands)await command(c);checks+=commands.length;
 const preview=await call('packet&bidId='+bidId+'&mode=draft','GET',undefined,key);await command({type:'approve',expectedManifestHash:preview.hash});
 const packet=await call('packet&bidId='+bidId+'&mode=approved','GET',undefined,key);assert.equal(packet.mode,'approved');verify(packet);const approval=env.approvalRecords[0];assert.equal(packet.hash,approval.manifestHash);
 await command({type:'narrative',text:'An edit after internal approval'});
 const current=await call('packet&bidId='+bidId+'&mode=approved','GET',undefined,key);assert.equal(current.mode,'draft');
 const historic=await call('packet&bidId='+bidId+'&approvalId='+approval.id,'GET',undefined,key);verify(historic);assert.equal(historic.hash,packet.hash);checks+=3;
 await command({type:'recordReceipt',approvalId:approval.id,receivedAt:approval.approvedAt,method:'TEST ONLY manual report',confirmation:'TEST-UNVERIFIED',receiptUrl:'',notes:'No external submission occurred. Verification fixture only.',supersedesId:'',correctionReason:''});
 assert.equal(env.submissionEvents.length,1);
 await command({type:'recordOutcome',submissionEventId:env.submissionEvents[0].id,status:'lost',awardCents:0,tabulation:[],notes:'TEST ONLY',supersedesId:'',correctionReason:''});
 assert.equal(env.outcomeEvents.length,1);checks+=2;
 const issued=await call('key-create','POST',{label:'Disposable viewer',role:'viewer'},key);
 await call('read','GET',undefined,issued.key);
 await call('workspace','POST',{expectedRevision:env.revision,command:{type:'rename',name:'not allowed'}},issued.key,403);
 const viewer=issued.keys.find((k:{role:string})=>k.role==='viewer');assert.ok(viewer);
 await call('key-revoke','POST',{id:viewer.id},key);await call('read','GET',undefined,issued.key,401);checks+=4;
 console.log(JSON.stringify({ok:true,base,checks,officialSources:sources.providers.map((p:{provider:string;leads:unknown[];error?:string})=>({provider:p.provider,records:p.leads.length,available:!p.error})),extractorConfigured:health.extractorConfigured,productionVisualsVerified:false}));
}finally{
 for(const key of keys)try{await call('delete','POST',{confirm:'DELETE'},key);await call('read','GET',undefined,key,401);}catch{console.error('Disposable workspace cleanup requires expiry maintenance');process.exitCode=1;}
}
