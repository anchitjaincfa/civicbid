import {test,expect,type Page,type Download} from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {createHash} from 'node:crypto';
import {canonicalJson,resolveDeadline} from '../shared/domain.js';
import type {WorkspaceEnvelope,Artifact,ManifestEntry} from '../shared/model.js';
async function nav(page:Page,name:string){
 await expect(page.getByRole('button',{name:'New bid',exact:true})).toBeVisible();
 const navName=new RegExp('^'+name+'(?:\\s+\\d+)?
 if(!await visible.count())await page.getByRole('button',{name:'Open navigation'}).click();
 await page.getByRole('button',{name:navName}).filter({visible:true}).first().click();
}
async function downloadText(d:Download){const s=await d.createReadStream();if(!s)throw new Error('Download unavailable');const a:Buffer[]=[];for await(const b of s)a.push(Buffer.from(b));return Buffer.concat(a).toString('utf8');}
function verifyPacket(p:{hash:string;manifest:ManifestEntry[];artifacts:Artifact[]}){
 expect(p.artifacts.length).toBeGreaterThan(4);
 const files=[...p.artifacts].sort((a,b)=>a.path<b.path?-1:1).map(a=>({path:a.path,sha256:createHash('sha256').update(a.content,'utf8').digest('hex'),bytes:Buffer.byteLength(a.content)}));
 expect(p.manifest).toEqual(files);
 expect(p.hash).toBe(createHash('sha256').update(canonicalJson({canonicalVersion:'v1',algorithm:'SHA-256',files})).digest('hex'));
}
const futureLocal='2030-01-15T14:00';
async function addUiBid(page:Page,title:string){
 await page.getByRole('button',{name:'New bid',exact:true}).click();
 const d=page.getByRole('dialog');
 await d.getByLabel('Bid title',{exact:true}).fill(title);
 await d.getByLabel('Agency',{exact:true}).fill('CI test agency — no external bid');
 await d.getByLabel('Due date & time (Pacific)',{exact:true}).fill(futureLocal);
 await d.getByLabel('I verified this deadline and timezone against the agency notice.').check();
 await d.getByLabel('Required license class',{exact:true}).fill('C-36');
 await d.getByLabel('Solicitation text',{exact:true}).fill('TEST FIXTURE ONLY. A valid C-36 plumbing license is required.');
 await d.getByRole('button',{name:'Save bid',exact:true}).click();
 await expect(d).toBeHidden();
 await expect(page.getByRole('heading',{name:title,exact:true})).toBeVisible();
}
test('sample desk navigation is responsive and accessible',async({page},info)=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('/');
 await expect(page.getByRole('heading',{name:'Your bid desk, in order.'})).toBeVisible();
 await expect(page.getByText('Harbor Plumbing',{exact:false}).filter({visible:true}).first()).toBeVisible();
 await page.screenshot({path:info.outputPath('today.png'),fullPage:true});
 const axe=await new AxeBuilder({page}).analyze();
 expect(axe.violations.filter(v=>['serious','critical'].includes(v.impact||''))).toEqual([]);
 await nav(page,'Pipeline');
 await expect(page.getByRole('heading',{name:'Pipeline',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Board',exact:true}).click();
 await page.screenshot({path:info.outputPath('pipeline.png'),fullPage:true});
 for(const name of ['Company & evidence','Informal lists','Activity','Settings']){await nav(page,name);await expect(page.getByRole('heading',{name,exact:true})).toBeVisible();}
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
 expect(errors).toEqual([]);
});
test('sample cited requirements, exact estimate and browser-produced packet',async({page},info)=>{
 await page.goto('/');await addUiBid(page,'CI sample packet');
 await page.getByRole('navigation',{name:'Bid workspace sections'}).getByRole('button',{name:'Requirements',exact:false}).click();
 await page.getByRole('button',{name:'Suggest requirements',exact:true}).click();
 await page.getByRole('button',{name:'Review suggestion 1',exact:true}).click();
 const d=page.getByRole('dialog');
 await d.getByLabel('Applicability',{exact:true}).selectOption('required');
 await d.getByLabel('Evidence record',{exact:true}).selectOption('sample-license');
 await d.getByLabel('I checked this requirement, its applicability and the source citation.').check();
 await d.getByRole('button',{name:'Save requirement',exact:true}).click();
 await expect(d).toBeHidden();
 await page.getByRole('button',{name:'Confirm requirements reviewed',exact:true}).click();
 await page.getByRole('navigation',{name:'Bid workspace sections'}).getByRole('button',{name:'Estimate',exact:true}).click();
 await page.getByLabel('Import estimate CSV',{exact:true}).setInputFiles({name:'estimate.csv',mimeType:'text/csv',buffer:Buffer.from('description,category,quantity,unitCost\nPipe,material,2,50\n')});
 await page.getByLabel('Overhead %',{exact:true}).fill('0');
 await page.getByLabel('Contingency %',{exact:true}).fill('0');
 await page.getByLabel('Target gross margin %',{exact:true}).fill('20');
 await page.getByRole('button',{name:'Save estimate',exact:true}).click();
 await expect(page.getByText('$125.00',{exact:true}).first()).toBeVisible();
 await page.getByRole('navigation',{name:'Bid workspace sections'}).getByRole('button',{name:'Package',exact:true}).click();
 await expect(page.getByRole('button',{name:'Approve exact packet',exact:true})).toBeDisabled();
 const pending=page.waitForEvent('download');await page.getByRole('button',{name:'Download packet',exact:true}).first().click();
 const packet=JSON.parse(await downloadText(await pending));verifyPacket(packet);
 expect(packet.mode).toBe('draft');
 expect(packet.artifacts.find((a:Artifact)=>a.path==='packet.json').content).toContain('SAMPLE');
 const internal=JSON.parse(packet.artifacts.find((a:Artifact)=>a.path==='packet.json').content);
 expect(internal.totals.bidCents).toBe(12500);
 await page.screenshot({path:info.outputPath('package.png'),fullPage:true});
});
test('cloud workspace survives reload, freezes an approval and records receipt/outcome history',async({page,request})=>{
 let key='';let envelope:WorkspaceEnvelope|undefined;
 async function read(){const r=await request.get('/api/index?action=read',{headers:{Authorization:'Bearer '+key}});expect(r.ok()).toBe(true);return await r.json() as WorkspaceEnvelope;}
 async function change(action:string,body:unknown){const r=await request.post('/api/index?action='+action,{headers:{Authorization:'Bearer '+key},data:body});expect(r.status(),'mutation status').toBe(200);envelope=await r.json();}
 try{
 await page.goto('/');await nav(page,'Settings');
 await page.getByRole('button',{name:'Create cloud workspace',exact:true}).click();
 let d=page.getByRole('dialog');await d.getByLabel('Workspace name',{exact:true}).fill('CI isolated cloud');
 await d.getByLabel('Remember the owner key on this device').check();
 await d.getByRole('button',{name:'Create workspace',exact:true}).click();
 await expect(page.getByRole('button',{name:'Download private key backup'})).toBeVisible();
 const dl=page.waitForEvent('download');await page.getByRole('button',{name:'Download private key backup'}).click();
 const backup=JSON.parse(await downloadText(await dl));key=backup.accessKey;expect(key.length).toBeGreaterThan(40);
 await page.getByRole('button',{name:'I saved the key',exact:true}).click();
 envelope=await read();expect(envelope.workspace.synthetic).toBe(false);expect(envelope.bids).toHaveLength(0);
 await nav(page,'Company & evidence');
 await page.getByLabel('Company name',{exact:true}).fill('CI plumbing — test records only');
 await page.getByLabel('CSLB license number',{exact:true}).fill('TEST-NOT-A-LICENSE');
 await page.getByLabel('License expiration',{exact:true}).fill('2031-01-01');
 await page.getByRole('button',{name:'Save company profile',exact:true}).click();
 await expect.poll(async()=>(await read()).workspace.profile.companyName).toBe('CI plumbing — test records only');
 await addUiBid(page,'CI cloud bid');
 envelope=await read();let b=envelope.bids[0];
 await change('workspace',{expectedRevision:envelope.revision,command:{type:'document',document:{id:'ci-license',label:'CI license fixture',kind:'license',reference:'TEST ONLY',sourceUrl:'',expiresOn:'2031-01-01',content:'Test evidence, no real credential claim.',verified:true}}});
 envelope=await read();b=envelope.bids[0];const s=envelope.snapshots.find(s=>s.id===b.data.sourceSnapshotId)!;const quote='A valid C-36 plumbing license is required.';const start=s.text.indexOf(quote);
 const commands=[
 {type:'requirement',requirement:{id:'ci-req',label:'License fixture',kind:'license',snapshotId:s.id,start,end:start+quote.length,quote,applicability:'required',reason:'CI fixture',documentId:'ci-license',confirmed:true}},
 {type:'reviewRequirements'},
 {type:'estimate',estimate:{lines:[{id:'ci-line',item:'1',description:'Test material',category:'material',quantityMilli:1000,unitCents:10000,burdenBps:0}],overheadBps:0,contingencyBps:0,marginBps:2000,wage:{required:'no',reason:'Synthetic test specification only; no actual public project.',county:'',craft:'',determination:'',sourceUrl:'',issueDate:'',verifiedOn:'',baseCents:0,fringeCents:0,enteredRateCents:0}}},
 {type:'reviewItems',reviewed:true},{type:'decision',decision:'bid',reason:'CI internal evaluation only'},{type:'checkSource'}];
 for(const command of commands){b=envelope!.bids[0];await change('bid',{bidId:b.id,expectedRevision:b.revision,command});}
 await page.reload();await nav(page,'Pipeline');
 await page.getByRole('button',{name:'Open CI cloud bid',exact:true}).first().click();
 await page.getByRole('navigation',{name:'Bid workspace sections'}).getByRole('button',{name:'Package',exact:true}).click();
 await expect(page.getByRole('button',{name:'Approve exact packet',exact:true})).toBeEnabled();
 await page.getByRole('button',{name:'Approve exact packet',exact:true}).click();
 await page.getByRole('button',{name:'I reviewed and approve',exact:true}).click();
 await expect(page.getByRole('dialog')).toBeHidden();
 envelope=await read();expect(envelope.approvalRecords).toHaveLength(1);
 const dl2=page.waitForEvent('download');await page.getByRole('button',{name:'Download packet',exact:true}).first().click();
 const approved=JSON.parse(await downloadText(await dl2));expect(approved.mode).toBe('approved');verifyPacket(approved);
 await page.getByRole('navigation',{name:'Bid workspace sections'}).getByRole('button',{name:'Source',exact:true}).click();
 await page.getByRole('button',{name:'Add addendum',exact:true}).click();d=page.getByRole('dialog');
 await d.getByLabel('Addendum number',{exact:true}).fill('1');await d.getByLabel('Addendum title',{exact:true}).fill('CI correction');
 await d.getByRole('button',{name:'Save addendum',exact:true}).click();await expect(d).toBeHidden();
 await page.getByRole('navigation',{name:'Bid workspace sections'}).getByRole('button',{name:'Package',exact:true}).click();
 await expect(page.getByRole('button',{name:'Approve exact packet',exact:true})).toBeDisabled();
 const frozen=page.waitForEvent('download');await page.getByRole('button',{name:'Download frozen approval',exact:true}).first().click();
 const historical=JSON.parse(await downloadText(await frozen));verifyPacket(historical);expect(historical.hash).toBe(approved.hash);
 await page.getByRole('navigation',{name:'Bid workspace sections'}).getByRole('button',{name:'Outcome',exact:true}).click();
 await page.getByRole('button',{name:'Record reported receipt',exact:true}).click();d=page.getByRole('dialog');
 await d.getByLabel('Confirmation / receipt number',{exact:true}).fill('CI-UNVERIFIED-RECEIPT');
 await d.getByLabel('Received timestamp (ISO with offset)',{exact:true}).fill(envelope!.approvalRecords[0].approvedAt);
 await d.getByRole('button',{name:'Save reported receipt',exact:true}).click();await expect(d).toBeHidden();
 await expect.poll(async()=>(await read()).submissionEvents.length).toBe(1);
 await page.getByRole('button',{name:'Record outcome',exact:true}).click();d=page.getByRole('dialog');
 await d.getByLabel('Award value ($)',{exact:true}).fill('125');
 await d.getByLabel('Bid tabulation',{exact:true}).fill('CI plumbing | 125 | ours\nOther fixture | 150');
 await d.getByRole('button',{name:'Save outcome',exact:true}).click();await expect(d).toBeHidden();
 envelope=await read();expect(envelope.outcomeEvents).toHaveLength(1);expect(envelope.outcomeEvents[0].awardCents).toBe(12500);
 await page.reload();await nav(page,'Pipeline');await expect(page.getByRole('button',{name:'Open CI cloud bid',exact:true}).first()).toBeVisible();
 }finally{if(key){const gone=await request.post('/api/index?action=delete',{headers:{Authorization:'Bearer '+key},data:{confirm:'DELETE'}});expect(gone.status()).toBe(200);expect((await request.get('/api/index?action=read',{headers:{Authorization:'Bearer '+key}})).status()).toBe(401);}}
});
test('official discovery metadata has truthful timezone and error states',async({page})=>{
 await page.route('**/api/index?action=sources*',r=>r.fulfill({json:{providers:[{provider:'la',title:'Los Angeles RAMP',fetchedAt:'2026-10-28T16:30:00Z',datasetUpdatedAt:'2026-10-28T16:00:00Z',truncated:false,leads:[{id:'la-ramp:ci-fixture',provider:'la',title:'CI fixture plumbing maintenance',agency:'Test agency',county:'Los Angeles',status:'Open',category:'Construction',procurementType:'IFB',sourceUrl:'https://www.rampla.org/',deadlineOriginalText:'2030-01-15T22:00:00',deadlineAtUtc:resolveDeadline(futureLocal),deadlineTimezoneVerified:true,publishedAt:'',sourceUpdatedAt:'2026-10-28T16:00:00Z',raw:{title:'CI fixture plumbing maintenance'}}]},{provider:'sf',title:'San Francisco',fetchedAt:'',datasetUpdatedAt:'',truncated:false,leads:[],error:'CI upstream unavailable fixture',stale:true}],directory:[]}}));
 await page.goto('/');await nav(page,'Discover');
 await expect(page.getByRole('heading',{name:'CI fixture plumbing maintenance'})).toBeVisible();
 await expect(page.getByText('CI upstream unavailable fixture',{exact:false}).first()).toBeVisible();
 await page.getByRole('button',{name:'Save lead',exact:true}).click();
 const d=page.getByRole('dialog');await expect(d.getByLabel('I verified this deadline and timezone against the agency notice.')).not.toBeChecked();
 await d.getByRole('button',{name:'Save bid',exact:true}).click();
 await page.getByRole('navigation',{name:'Bid workspace sections'}).getByRole('button',{name:'Package',exact:true}).click();
 await expect(page.getByRole('button',{name:'Approve exact packet',exact:true})).toBeDisabled();
});
);
 const visible=page.getByRole('button',{name:navName}).filter({visible:true});
 if(!await visible.count())await page.getByRole('button',{name:'Open navigation'}).click();
 await page.getByRole('button',{name,exact:true}).filter({visible:true}).first().click();
}
async function downloadText(d:Download){const s=await d.createReadStream();if(!s)throw new Error('Download unavailable');const a:Buffer[]=[];for await(const b of s)a.push(Buffer.from(b));return Buffer.concat(a).toString('utf8');}
function verifyPacket(p:{hash:string;manifest:ManifestEntry[];artifacts:Artifact[]}){
 expect(p.artifacts.length).toBeGreaterThan(4);
 const files=[...p.artifacts].sort((a,b)=>a.path<b.path?-1:1).map(a=>({path:a.path,sha256:createHash('sha256').update(a.content,'utf8').digest('hex'),bytes:Buffer.byteLength(a.content)}));
 expect(p.manifest).toEqual(files);
 expect(p.hash).toBe(createHash('sha256').update(canonicalJson({canonicalVersion:'v1',algorithm:'SHA-256',files})).digest('hex'));
}
const futureLocal='2030-01-15T14:00';
async function addUiBid(page:Page,title:string){
 await page.getByRole('button',{name:'New bid',exact:true}).click();
 const d=page.getByRole('dialog');
 await d.getByLabel('Bid title',{exact:true}).fill(title);
 await d.getByLabel('Agency',{exact:true}).fill('CI test agency — no external bid');
 await d.getByLabel('Due date & time (Pacific)',{exact:true}).fill(futureLocal);
 await d.getByLabel('I verified this deadline and timezone against the agency notice.').check();
 await d.getByLabel('Required license class',{exact:true}).fill('C-36');
 await d.getByLabel('Solicitation text',{exact:true}).fill('TEST FIXTURE ONLY. A valid C-36 plumbing license is required.');
 await d.getByRole('button',{name:'Save bid',exact:true}).click();
 await expect(d).toBeHidden();
 await expect(page.getByRole('heading',{name:title,exact:true})).toBeVisible();
}
test('sample desk navigation is responsive and accessible',async({page},info)=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('/');
 await expect(page.getByRole('heading',{name:'Your bid desk, in order.'})).toBeVisible();
 await expect(page.getByText('Harbor Plumbing',{exact:false}).first()).toBeVisible();
 await page.screenshot({path:info.outputPath('today.png'),fullPage:true});
 const axe=await new AxeBuilder({page}).analyze();
 expect(axe.violations.filter(v=>['serious','critical'].includes(v.impact||''))).toEqual([]);
 await nav(page,'Pipeline');
 await expect(page.getByRole('heading',{name:'Pipeline',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Board',exact:true}).click();
 await page.screenshot({path:info.outputPath('pipeline.png'),fullPage:true});
 for(const name of ['Company & evidence','Informal lists','Activity','Settings']){await nav(page,name);await expect(page.getByRole('heading',{name,exact:true})).toBeVisible();}
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
 expect(errors).toEqual([]);
});
test('sample cited requirements, exact estimate and browser-produced packet',async({page},info)=>{
 await page.goto('/');await addUiBid(page,'CI sample packet');
 await page.getByRole('navigation',{name:'Bid workspace sections'}).getByRole('button',{name:'Requirements',exact:false}).click();
 await page.getByRole('button',{name:'Suggest requirements',exact:true}).click();
 await page.getByRole('button',{name:'Review suggestion 1',exact:true}).click();
 const d=page.getByRole('dialog');
 await d.getByLabel('Applicability',{exact:true}).selectOption('required');
 await d.getByLabel('Evidence record',{exact:true}).selectOption('sample-license');
 await d.getByLabel('I checked this requirement, its applicability and the source citation.').check();
 await d.getByRole('button',{name:'Save requirement',exact:true}).click();
 await expect(d).toBeHidden();
 await page.getByRole('button',{name:'Confirm requirements reviewed',exact:true}).click();
 await page.getByRole('navigation',{name:'Bid workspace sections'}).getByRole('button',{name:'Estimate',exact:true}).click();
 await page.getByLabel('Import estimate CSV',{exact:true}).setInputFiles({name:'estimate.csv',mimeType:'text/csv',buffer:Buffer.from('description,category,quantity,unitCost\nPipe,material,2,50\n')});
 await page.getByLabel('Overhead %',{exact:true}).fill('0');
 await page.getByLabel('Contingency %',{exact:true}).fill('0');
 await page.getByLabel('Target gross margin %',{exact:true}).fill('20');
 await page.getByRole('button',{name:'Save estimate',exact:true}).click();
 await expect(page.getByText('$125.00',{exact:true}).first()).toBeVisible();
 await page.getByRole('navigation',{name:'Bid workspace sections'}).getByRole('button',{name:'Package',exact:true}).click();
 await expect(page.getByRole('button',{name:'Approve exact packet',exact:true})).toBeDisabled();
 const pending=page.waitForEvent('download');await page.getByRole('button',{name:'Download packet',exact:true}).first().click();
 const packet=JSON.parse(await downloadText(await pending));verifyPacket(packet);
 expect(packet.mode).toBe('draft');
 expect(packet.artifacts.find((a:Artifact)=>a.path==='packet.json').content).toContain('SAMPLE');
 const internal=JSON.parse(packet.artifacts.find((a:Artifact)=>a.path==='packet.json').content);
 expect(internal.totals.bidCents).toBe(12500);
 await page.screenshot({path:info.outputPath('package.png'),fullPage:true});
});
test('cloud workspace survives reload, freezes an approval and records receipt/outcome history',async({page,request})=>{
 let key='';let envelope:WorkspaceEnvelope|undefined;
 async function read(){const r=await request.get('/api/index?action=read',{headers:{Authorization:'Bearer '+key}});expect(r.ok()).toBe(true);return await r.json() as WorkspaceEnvelope;}
 async function change(action:string,body:unknown){const r=await request.post('/api/index?action='+action,{headers:{Authorization:'Bearer '+key},data:body});expect(r.status(),'mutation status').toBe(200);envelope=await r.json();}
 try{
 await page.goto('/');await nav(page,'Settings');
 await page.getByRole('button',{name:'Create cloud workspace',exact:true}).click();
 let d=page.getByRole('dialog');await d.getByLabel('Workspace name',{exact:true}).fill('CI isolated cloud');
 await d.getByLabel('Remember the owner key on this device').check();
 await d.getByRole('button',{name:'Create workspace',exact:true}).click();
 await expect(page.getByRole('button',{name:'Download private key backup'})).toBeVisible();
 const dl=page.waitForEvent('download');await page.getByRole('button',{name:'Download private key backup'}).click();
 const backup=JSON.parse(await downloadText(await dl));key=backup.accessKey;expect(key.length).toBeGreaterThan(40);
 await page.getByRole('button',{name:'I saved the key',exact:true}).click();
 envelope=await read();expect(envelope.workspace.synthetic).toBe(false);expect(envelope.bids).toHaveLength(0);
 await nav(page,'Company & evidence');
 await page.getByLabel('Company name',{exact:true}).fill('CI plumbing — test records only');
 await page.getByLabel('CSLB license number',{exact:true}).fill('TEST-NOT-A-LICENSE');
 await page.getByLabel('License expiration',{exact:true}).fill('2031-01-01');
 await page.getByRole('button',{name:'Save company profile',exact:true}).click();
 await expect.poll(async()=>(await read()).workspace.profile.companyName).toBe('CI plumbing — test records only');
 await addUiBid(page,'CI cloud bid');
 envelope=await read();let b=envelope.bids[0];
 await change('workspace',{expectedRevision:envelope.revision,command:{type:'document',document:{id:'ci-license',label:'CI license fixture',kind:'license',reference:'TEST ONLY',sourceUrl:'',expiresOn:'2031-01-01',content:'Test evidence, no real credential claim.',verified:true}}});
 envelope=await read();b=envelope.bids[0];const s=envelope.snapshots.find(s=>s.id===b.data.sourceSnapshotId)!;const quote='A valid C-36 plumbing license is required.';const start=s.text.indexOf(quote);
 const commands=[
 {type:'requirement',requirement:{id:'ci-req',label:'License fixture',kind:'license',snapshotId:s.id,start,end:start+quote.length,quote,applicability:'required',reason:'CI fixture',documentId:'ci-license',confirmed:true}},
 {type:'reviewRequirements'},
 {type:'estimate',estimate:{lines:[{id:'ci-line',item:'1',description:'Test material',category:'material',quantityMilli:1000,unitCents:10000,burdenBps:0}],overheadBps:0,contingencyBps:0,marginBps:2000,wage:{required:'no',reason:'Synthetic test specification only; no actual public project.',county:'',craft:'',determination:'',sourceUrl:'',issueDate:'',verifiedOn:'',baseCents:0,fringeCents:0,enteredRateCents:0}}},
 {type:'reviewItems',reviewed:true},{type:'decision',decision:'bid',reason:'CI internal evaluation only'},{type:'checkSource'}];
 for(const command of commands){b=envelope!.bids[0];await change('bid',{bidId:b.id,expectedRevision:b.revision,command});}
 await page.reload();await nav(page,'Pipeline');
 await page.getByRole('button',{name:'Open CI cloud bid',exact:true}).first().click();
 await page.getByRole('navigation',{name:'Bid workspace sections'}).getByRole('button',{name:'Package',exact:true}).click();
 await expect(page.getByRole('button',{name:'Approve exact packet',exact:true})).toBeEnabled();
 await page.getByRole('button',{name:'Approve exact packet',exact:true}).click();
 await page.getByRole('button',{name:'I reviewed and approve',exact:true}).click();
 await expect(page.getByRole('dialog')).toBeHidden();
 envelope=await read();expect(envelope.approvalRecords).toHaveLength(1);
 const dl2=page.waitForEvent('download');await page.getByRole('button',{name:'Download packet',exact:true}).first().click();
 const approved=JSON.parse(await downloadText(await dl2));expect(approved.mode).toBe('approved');verifyPacket(approved);
 await page.getByRole('navigation',{name:'Bid workspace sections'}).getByRole('button',{name:'Source',exact:true}).click();
 await page.getByRole('button',{name:'Add addendum',exact:true}).click();d=page.getByRole('dialog');
 await d.getByLabel('Addendum number',{exact:true}).fill('1');await d.getByLabel('Addendum title',{exact:true}).fill('CI correction');
 await d.getByRole('button',{name:'Save addendum',exact:true}).click();await expect(d).toBeHidden();
 await page.getByRole('navigation',{name:'Bid workspace sections'}).getByRole('button',{name:'Package',exact:true}).click();
 await expect(page.getByRole('button',{name:'Approve exact packet',exact:true})).toBeDisabled();
 const frozen=page.waitForEvent('download');await page.getByRole('button',{name:'Download frozen approval',exact:true}).first().click();
 const historical=JSON.parse(await downloadText(await frozen));verifyPacket(historical);expect(historical.hash).toBe(approved.hash);
 await page.getByRole('navigation',{name:'Bid workspace sections'}).getByRole('button',{name:'Outcome',exact:true}).click();
 await page.getByRole('button',{name:'Record reported receipt',exact:true}).click();d=page.getByRole('dialog');
 await d.getByLabel('Confirmation / receipt number',{exact:true}).fill('CI-UNVERIFIED-RECEIPT');
 await d.getByLabel('Received timestamp (ISO with offset)',{exact:true}).fill(envelope!.approvalRecords[0].approvedAt);
 await d.getByRole('button',{name:'Save reported receipt',exact:true}).click();await expect(d).toBeHidden();
 await expect.poll(async()=>(await read()).submissionEvents.length).toBe(1);
 await page.getByRole('button',{name:'Record outcome',exact:true}).click();d=page.getByRole('dialog');
 await d.getByLabel('Award value ($)',{exact:true}).fill('125');
 await d.getByLabel('Bid tabulation',{exact:true}).fill('CI plumbing | 125 | ours\nOther fixture | 150');
 await d.getByRole('button',{name:'Save outcome',exact:true}).click();await expect(d).toBeHidden();
 envelope=await read();expect(envelope.outcomeEvents).toHaveLength(1);expect(envelope.outcomeEvents[0].awardCents).toBe(12500);
 await page.reload();await nav(page,'Pipeline');await expect(page.getByRole('button',{name:'Open CI cloud bid',exact:true}).first()).toBeVisible();
 }finally{if(key){const gone=await request.post('/api/index?action=delete',{headers:{Authorization:'Bearer '+key},data:{confirm:'DELETE'}});expect(gone.status()).toBe(200);expect((await request.get('/api/index?action=read',{headers:{Authorization:'Bearer '+key}})).status()).toBe(401);}}
});
test('official discovery metadata has truthful timezone and error states',async({page})=>{
 await page.route('**/api/index?action=sources*',r=>r.fulfill({json:{providers:[{provider:'la',title:'Los Angeles RAMP',fetchedAt:'2026-10-28T16:30:00Z',datasetUpdatedAt:'2026-10-28T16:00:00Z',truncated:false,leads:[{id:'la-ramp:ci-fixture',provider:'la',title:'CI fixture plumbing maintenance',agency:'Test agency',county:'Los Angeles',status:'Open',category:'Construction',procurementType:'IFB',sourceUrl:'https://www.rampla.org/',deadlineOriginalText:'2030-01-15T22:00:00',deadlineAtUtc:resolveDeadline(futureLocal),deadlineTimezoneVerified:true,publishedAt:'',sourceUpdatedAt:'2026-10-28T16:00:00Z',raw:{title:'CI fixture plumbing maintenance'}}]},{provider:'sf',title:'San Francisco',fetchedAt:'',datasetUpdatedAt:'',truncated:false,leads:[],error:'CI upstream unavailable fixture',stale:true}],directory:[]}}));
 await page.goto('/');await nav(page,'Discover');
 await expect(page.getByRole('heading',{name:'CI fixture plumbing maintenance'})).toBeVisible();
 await expect(page.getByText('CI upstream unavailable fixture',{exact:false}).first()).toBeVisible();
 await page.getByRole('button',{name:'Save lead',exact:true}).click();
 const d=page.getByRole('dialog');await expect(d.getByLabel('I verified this deadline and timezone against the agency notice.')).not.toBeChecked();
 await d.getByRole('button',{name:'Save bid',exact:true}).click();
 await page.getByRole('navigation',{name:'Bid workspace sections'}).getByRole('button',{name:'Package',exact:true}).click();
 await expect(page.getByRole('button',{name:'Approve exact packet',exact:true})).toBeDisabled();
});
