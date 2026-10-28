import { Temporal } from '@js-temporal/polyfill';
import {
  WorkspaceDataSchema, BidInputSchema, BidSchema, SnapshotSchema, WorkspaceCommandSchema, BidCommandSchema,
  EstimateSchema, InstantSchema, wellFormed,
  type WorkspaceData,type BidInput,type Bid,type Snapshot,type Requirement,type Estimate,type Role,
  type WorkspaceCommand,type BidCommand,type CommandContext,type BidMutation,type Artifact,type ManifestEntry,
  type ApprovalRecord,type SubmissionEvent,type OutcomeEvent,type Profile,type Lead
} from './model.js';

export class DomainError extends Error {
  constructor(message:string,public code='INVALID',public status=400){super(message);this.name='DomainError';}
}
function fail(message:string,code='INVALID',status=400):never{throw new DomainError(message,code,status);}
const clone=<T>(value:T):T=>structuredClone(value);
const emptyWage=()=>({required:'unknown' as const,reason:'',county:'',craft:'',determination:'',sourceUrl:'',issueDate:'',verifiedOn:'',baseCents:0,fringeCents:0,enteredRateCents:0});
export const emptyEstimate=():Estimate=>({lines:[],overheadBps:1000,contingencyBps:500,marginBps:2000,wage:emptyWage()});
export function emptyWorkspace(name='My company'):WorkspaceData {
  return {name,synthetic:false,profile:{companyName:'',contactName:'',email:'',phone:'',trade:'plumbing',counties:[],
    licenseNumber:'',licenseClass:'C-36',licenseExpiresOn:'',dirNumber:'',dirExpiresOn:'',insuranceExpiresOn:'',
    bondCapacityCents:0,crewSize:0,weeklyHours:0,notes:''},documents:[],bidderLists:[],
    settings:{sourceFreshHours:24,approvalTtlHours:24,separationOfDuties:false},lastEditorId:''};
}
export function normalizeSource(value:string):string {
  if(!wellFormed(value))fail('Source contains unsupported NUL or an unpaired Unicode surrogate');
  const out=value.replace(/\r\n?/g,'\n');
  if(out.length>100000)fail('Source is limited to 100,000 characters','TOO_LARGE',413);
  return out;
}
export async function sha256(value:string):Promise<string>{
  if(!wellFormed(value))fail('Cannot hash malformed Unicode');
  const input=new TextEncoder().encode(value);
  const buffer=await crypto.subtle.digest('SHA-256',new Uint8Array(input).buffer);
  return Array.from(new Uint8Array(buffer),v=>v.toString(16).padStart(2,'0')).join('');
}
export function canonicalJson(value:unknown):string {
  if(value===null)return 'null';
  if(typeof value==='string'){if(!wellFormed(value))fail('Malformed Unicode in canonical value');return JSON.stringify(value);}
  if(typeof value==='boolean')return value?'true':'false';
  if(typeof value==='number'){if(!Number.isSafeInteger(value))fail('Canonical numbers must be safe integers');return String(value);}
  if(Array.isArray(value))return '['+value.map(canonicalJson).join(',')+']';
  if(typeof value==='object'){
    const obj=value as Record<string,unknown>;
    return '{'+Object.keys(obj).filter(k=>obj[k]!==undefined).sort().map(k=>JSON.stringify(k)+':'+canonicalJson(obj[k])).join(',')+'}';
  }
  return fail('Unsupported canonical value');
}
export function resolveDeadline(local:string,zone='America/Los_Angeles'):string{
  if(!local)return '';
  if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local))fail('Deadline needs local date and time (YYYY-MM-DDTHH:mm)');
  try{return Temporal.PlainDateTime.from(local).toZonedDateTime(zone,{disambiguation:'reject'}).toInstant().toString();}
  catch{return fail('Deadline is invalid, ambiguous, or nonexistent in '+zone);}
}
export function resolveReportedTime(local:string,zone='America/Los_Angeles'):string{
  if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?$/.test(local))fail('Receipt time needs an exact local date and time');
  try{return Temporal.PlainDateTime.from(local).toZonedDateTime(zone,{disambiguation:'reject'}).toInstant().toString();}
  catch{return fail('Receipt time is invalid, ambiguous, or nonexistent in '+zone);}
}
export function instantToLocalPrecise(value:string,zone='America/Los_Angeles'):string{
  try{return Temporal.Instant.from(value).toZonedDateTimeISO(zone).toPlainDateTime().toString({smallestUnit:'millisecond'});}
  catch{return '';}
}
export function instantToLocal(value:string,zone='America/Los_Angeles'):string {
  try{return Temporal.Instant.from(value).toZonedDateTimeISO(zone).toPlainDateTime().toString({smallestUnit:'minute'});}
  catch{return '';}
}
export const instantMs=(value:string):number=>Temporal.Instant.from(value).epochMilliseconds;
const nowNumber=(value:string)=>instantMs(InstantSchema.parse(value));
const newId=(ctx?:CommandContext)=>ctx?.idFactory?.()??crypto.randomUUID();
const ensureEdit=(role:Role)=>{if(role==='viewer')fail('Viewer access cannot change records','FORBIDDEN',403);};
const capValue=(v:bigint):number=>{if(v<0n||v>1000000000000n)fail('Estimate exceeds the 1,000,000,000,000-cent limit');return Number(v);};
/** Parse a nonnegative decimal into exact scaled integer units; round half-up. */
export function parseScaledDecimal(value:string,scaleDigits:number):number{
  if(typeof value!=='string'||!Number.isInteger(scaleDigits)||scaleDigits<0||scaleDigits>9)fail('Invalid decimal scale');
  if(value.length>80)fail('Decimal input is limited to 80 characters');
  const raw=value.trim();
  if(raw.length>80||!/^\+?(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw))fail('Enter a nonnegative decimal without exponent notation');
  const [whole,fraction='']=raw.replace(/^\+/,'').split('.');
  const base=10n**BigInt(scaleDigits);
  let result=BigInt(whole||'0')*base+BigInt(fraction.slice(0,scaleDigits).padEnd(scaleDigits,'0')||'0');
  if(fraction.length>scaleDigits&&fraction.charCodeAt(scaleDigits)>=53)result+=1n;
  if(result>BigInt(Number.MAX_SAFE_INTEGER))fail('Decimal value exceeds safe integer precision');
  return Number(result);
}
export function calculateEstimate(input:Estimate){
  const estimate=EstimateSchema.parse(input);
  const lineTotals=estimate.lines.map(line=>{
    let value=(BigInt(line.quantityMilli)*BigInt(line.unitCents)+500n)/1000n;
    if(line.category==='labor')value=(value*BigInt(10000+line.burdenBps)+5000n)/10000n;
    return capValue(value);
  });
  const direct=lineTotals.reduce((n,v)=>n+BigInt(v),0n);
  const overhead=(direct*BigInt(estimate.overheadBps)+5000n)/10000n;
  const contingency=(direct*BigInt(estimate.contingencyBps)+5000n)/10000n;
  const cost=direct+overhead+contingency;
  const denom=BigInt(10000-estimate.marginBps);
  const price=(cost*10000n+denom-1n)/denom;
  return {directCents:capValue(direct),overheadCents:capValue(overhead),contingencyCents:capValue(contingency),
    totalCostCents:capValue(cost),bidCents:capValue(price),profitCents:capValue(price-cost),lineTotals};
}
export async function createBid(raw:BidInput,now:string,id:string=crypto.randomUUID()):Promise<{bid:Bid;snapshot:Snapshot}>{
  const input=BidInputSchema.parse(raw);now=InstantSchema.parse(now);nowNumber(now);
  const source=normalizeSource(input.sourceText);
  const snapshot:Snapshot={id:crypto.randomUUID(),bidId:id,text:source,url:input.sourceUrl,observedAt:now,sha256:await sha256(source),kind:input.sourceKind};
  const {sourceText:_text,sourceUrl:_url,sourceKind:_kind,synthetic,...details}=input;
  const bid:Bid={...details,id,synthetic,sourceSnapshotId:snapshot.id,sourceCheckedAt:'',addendaCheckedAt:'',
    dueAtUtc:resolveDeadline(input.dueLocal,input.dueTimezone),requirementsReviewedSnapshotId:'',itemsReviewed:false,
    requirements:[],tasks:[],addenda:[],estimate:emptyEstimate(),narrative:'',decision:'undecided',decisionReason:'',
    approvalId:'',handoffAt:'',receiptHeadId:'',outcomeHeadId:'',outcomeStatus:'',createdAt:now,updatedAt:now,lastEditorId:''};
  return {bid:BidSchema.parse(bid),snapshot:SnapshotSchema.parse(snapshot)};
}
export function validateCitation(requirement:Requirement,snapshots:Snapshot[],bidId?:string):boolean{
  const s=snapshots.find(x=>x.id===requirement.snapshotId);
  return !!s&&(!bidId||s.bidId===bidId)&&requirement.start>=0&&requirement.end>requirement.start&&requirement.end<=s.text.length&&s.text.slice(requirement.start,requirement.end)===requirement.quote;
}
export function proposeRequirements(snapshot:Snapshot):Requirement[]{
  const result:Requirement[]=[];
  const patterns:Array<[Requirement['kind'],RegExp]>=[
    ['license',/licen[cs]e|C-36/i],['insurance',/insurance|liability/i],['bond',/\bbond\b|surety/i],
    ['dir',/\bDIR\b|public works registration/i],['wage',/prevailing wage|wage determination/i],
    ['site_visit',/site (visit|walk)|pre.?bid (meeting|conference)/i],['form',/non.?collusion|bid form|subcontractor list/i]
  ];
  const re=/[^\n.!?]+(?:[.!?]|$)/g;
  let match:RegExpExecArray|null;
  while((match=re.exec(snapshot.text))&&result.length<100){
    const full=match[0];const trimmed=full.trim();if(!trimmed||trimmed.length>2000)continue;
    const start=match.index+full.indexOf(trimmed);const kind=patterns.find(([,r])=>r.test(trimmed))?.[0];
    if(!kind)continue;
    result.push({id:'proposed-'+snapshot.id+'-'+start,label:trimmed.slice(0,500),kind,snapshotId:snapshot.id,start,end:start+trimmed.length,
      quote:trimmed,applicability:'unknown',reason:'',documentId:'',confirmed:false});
  }
  return result;
}
function sameUniqueIds(values:Array<{id:string}>,label:string){
  if(new Set(values.map(x=>x.id)).size!==values.length)fail('Duplicate '+label+' identifiers');
}
function validateWorkspace(value:WorkspaceData):WorkspaceData{
  const out=WorkspaceDataSchema.parse(value);sameUniqueIds(out.documents,'evidence');sameUniqueIds(out.bidderLists,'bidder list');return out;
}
function validateBid(value:Bid):Bid{
  const out=BidSchema.parse(value);
  for(const [a,label] of [[out.requirements,'requirement'],[out.tasks,'task'],[out.addenda,'addendum'],[out.estimate.lines,'estimate line']] as const)sameUniqueIds(a,label);
  calculateEstimate(out.estimate);
  return out;
}
const upsert=<T extends {id:string}>(items:T[],item:T)=>{const i=items.findIndex(x=>x.id===item.id);if(i<0)items.push(item);else items[i]=item;};
export function applyWorkspaceCommand(input:WorkspaceData,raw:WorkspaceCommand,ctx:CommandContext):WorkspaceData{
  ensureEdit(ctx.role);nowNumber(ctx.now);const command=WorkspaceCommandSchema.parse(raw),ws=clone(input);
  if(command.type==='settings'&&ctx.role!=='owner')fail('Only an owner can change review settings','FORBIDDEN',403);
  switch(command.type){
    case 'profile':ws.profile=command.profile;break;
    case 'document':upsert(ws.documents,command.document);break;
    case 'deleteDocument':ws.documents=ws.documents.filter(x=>x.id!==command.id);break;
    case 'bidderList':upsert(ws.bidderLists,command.list);break;
    case 'deleteBidderList':ws.bidderLists=ws.bidderLists.filter(x=>x.id!==command.id);break;
    case 'settings':ws.settings=command.settings;break;
    case 'rename':ws.name=command.name;break;
  }
  // Only packet-relevant edits affect the separation-of-duties editor.
  if(command.type==='profile'||command.type==='document'||command.type==='deleteDocument')ws.lastEditorId=ctx.actorId;
  return validateWorkspace(ws);
}
function dateValidThrough(value:string,instant:string):boolean{return !!value&&value>=instant.slice(0,10);}
export function evaluateReadiness(workspace:WorkspaceData,bid:Bid,snapshots:Snapshot[],now:string){
  const t=nowNumber(now),blockers:string[]=[],warnings:string[]=[];
  const source=snapshots.find(s=>s.id===bid.sourceSnapshotId&&s.bidId===bid.id);
  if(workspace.synthetic||bid.synthetic)blockers.push('Sample records cannot receive a real approval.');
  if(!workspace.profile.companyName.trim())blockers.push('Add the company name.');
  if(!workspace.profile.licenseNumber.trim())blockers.push('Add the contractor license reference.');
  const at=bid.dueLocal||instantToLocal(now);
  if(!dateValidThrough(workspace.profile.licenseExpiresOn,at))blockers.push('Review the contractor license expiry through the bid deadline.');
  if(bid.requiredClass&&!workspace.profile.licenseClass.toUpperCase().split(/[,;\s]+/).includes(bid.requiredClass.toUpperCase()))blockers.push('Required license class differs from the entered company class.');
  if(!source?.text.trim())blockers.push('Import the solicitation text.');
  if(source?.kind==='feed')blockers.push('Feed metadata is a lead; import and review the full solicitation.');
  if(!bid.deadlineVerified||!bid.dueAtUtc)blockers.push('Verify the agency deadline and timezone.');
  if(bid.dueAtUtc&&instantMs(bid.dueAtUtc)<=t)blockers.push('The current bid deadline has passed.');
  if(bid.dueLocal){try{if(resolveDeadline(bid.dueLocal,bid.dueTimezone)!==bid.dueAtUtc)blockers.push('Deadline local time and UTC instant do not agree.');}catch{blockers.push('Deadline local time is invalid or ambiguous.');}}
  if(bid.noticeStatus==='closed'||bid.noticeStatus==='planned')blockers.push('The notice is not confirmed open.');
  const fresh=(stamp:string)=>!!stamp&&instantMs(stamp)<=t&&t-instantMs(stamp)<=workspace.settings.sourceFreshHours*3600000;
  if(!fresh(bid.sourceCheckedAt))blockers.push('Check the official source within the freshness window.');
  if(!fresh(bid.addendaCheckedAt))blockers.push('Confirm the known-addenda check within the freshness window.');
  if(bid.addenda.some(a=>!a.acknowledgedAt))blockers.push('Acknowledge every known addendum.');
  if(bid.addenda.some(a=>instantMs(a.observedAt)>instantMs(bid.addendaCheckedAt||'1970-01-01T00:00:00Z')))blockers.push('Recheck the source after the newest known addendum.');
  if(bid.requirementsReviewedSnapshotId!==bid.sourceSnapshotId)blockers.push('Attest that the current solicitation requirements were reviewed in full.');
  if(bid.procurementType==='IFB'&&!bid.itemsReviewed)blockers.push('Review agency bid items and transfer to the official price form.');
  for(const r of bid.requirements){
    if(!validateCitation(r,snapshots,bid.id)){blockers.push('Invalid source citation: '+r.label);continue;}
    if(r.snapshotId!==bid.sourceSnapshotId)blockers.push('Reconfirm a requirement from a superseded source: '+r.label);
    if(!r.confirmed||r.applicability==='unknown'){blockers.push('Review requirement applicability: '+r.label);continue;}
    if(r.applicability==='not_applicable'){if(!r.reason.trim())blockers.push('Give a not-applicable reason: '+r.label);continue;}
    if(r.kind==='site_visit'){
      if(!bid.tasks.some(task=>task.kind==='site_visit'&&task.status==='done'))blockers.push('Complete the required site visit: '+r.label);
    }else{
      const doc=workspace.documents.find(d=>d.id===r.documentId);
      if(!doc||!doc.verified||(!doc.content.trim()&&!doc.reference.trim()&&!doc.sourceUrl))blockers.push('Map reviewed evidence: '+r.label);
      else if(doc.expiresOn&&!dateValidThrough(doc.expiresOn,at))blockers.push('Evidence expires before the deadline: '+doc.label);
      else if(doc.kind!==r.kind&&doc.kind!=='other'&&r.kind!=='other')blockers.push('Evidence kind does not match the requirement: '+r.label);
    }
  }
  for(const task of bid.tasks)if(task.mandatory&&task.status!=='done')blockers.push((task.dueAt&&instantMs(task.dueAt)<t?'Mandatory task overdue: ':'Complete mandatory task: ')+task.title);
  if(bid.decision!=='bid')blockers.push('Record the decision to bid.');
  try{const calc=calculateEstimate(bid.estimate);if(!bid.estimate.lines.length||calc.bidCents===0)blockers.push('Add a nonzero reviewed estimate.');}catch(e){blockers.push(e instanceof Error?e.message:'Invalid estimate');}
  const wage=bid.estimate.wage;
  if(wage.required==='unknown')blockers.push('Review prevailing-wage applicability separately from registration.');
  else if(wage.required==='no'&&!wage.reason.trim())blockers.push('Explain why prevailing-wage evidence is not applicable.');
  else if(wage.required==='yes'){
    if(!wage.determination||!wage.craft||!wage.county||!wage.sourceUrl||!wage.issueDate||!wage.verifiedOn)blockers.push('Enter the cited wage determination, county, craft and dates.');
    if(wage.county.toLowerCase()!==bid.county.toLowerCase())warnings.push('Entered wage county differs from the bid county.');
    if(wage.issueDate>instantToLocal(now).slice(0,10)||wage.verifiedOn>instantToLocal(now).slice(0,10))blockers.push('Wage issue and verification dates cannot be in the future.');
    if(wage.verifiedOn&&t-instantMs(wage.verifiedOn+'T00:00:00Z')>workspace.settings.sourceFreshHours*3600000)warnings.push('Recheck the entered wage evidence dates against the current solicitation.');
    if(wage.enteredRateCents<wage.baseCents+wage.fringeCents)warnings.push('Entered rate is below the entered determination total; review the estimate.');
    if(bid.estimate.lines.some(l=>l.category==='labor'&&l.unitCents<wage.baseCents+wage.fringeCents))warnings.push('An entered labor unit rate is below the entered determination total.');
  }
  if(bid.procurementType!=='IFB'&&!bid.narrative.trim())blockers.push('Draft the qualifications or proposal narrative.');
  if(bid.noticeStatus==='amended')warnings.push('The source notice is amended; confirm all official changes are captured.');
  warnings.push('Readiness is an internal evidence check, not agency eligibility verification.');
  return {ready:blockers.length===0,blockers:[...new Set(blockers)],warnings:[...new Set(warnings)]};
}
export function deriveStage(bid:Bid,approvalCurrent=false):'saved'|'preparing'|'approved'|'handed_off'|'submitted'|'won'|'lost'|'no_bid'{
  if(bid.outcomeStatus==='won')return 'won';
  if(bid.outcomeStatus==='lost'||bid.outcomeStatus==='withdrawn')return 'lost';
  if(bid.receiptHeadId)return 'submitted';
  if(bid.handoffAt&&approvalCurrent)return 'handed_off';
  if(bid.decision==='no_bid')return 'no_bid';
  if(bid.approvalId&&approvalCurrent)return 'approved';
  return bid.decision==='bid'||bid.requirements.length>0||bid.estimate.lines.length>0?'preparing':'saved';
}
export function matchLead(profile:Profile,lead:Lead){
  const reasons:string[]=[],warnings:string[]=['Discovery fit does not establish eligibility.'];let score=10;
  const value=(lead.title+' '+lead.category).toLowerCase();
  if(/plumb|pipe|water|pump|valve|sewer|drain|backflow/.test(value)){score+=50;reasons.push('Water, piping or plumbing keyword match.');}
  if(profile.counties.some(c=>c.toLowerCase()===lead.county.toLowerCase())){score+=25;reasons.push('Within an entered service county.');}
  if(/construction|maintenance|repair/.test(value)){score+=15;reasons.push('Construction or maintenance wording.');}
  if(/commodity|goods|supply/.test(value))warnings.push('May be a goods purchase rather than plumbing-service work.');
  if(!lead.deadlineTimezoneVerified)warnings.push('Source deadline timezone is unverified.');
  if(!reasons.length)reasons.push('No specific trade-fit evidence from notice metadata.');
  return {score:Math.min(score,100),reasons,warnings};
}
const md=(s:string)=>s.replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]!));
const csvCell=(value:unknown)=>{let s=String(value??'');if(/^[=+\-@\t\r]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};
const csv=(rows:unknown[][])=>rows.map(row=>row.map(csvCell).join(',')).join('\n')+'\n';
const icsEscape=(s:string)=>s.replace(/\\/g,'\\\\').replace(/\r\n?|\n/g,'\\n').replace(/,/g,'\\,').replace(/;/g,'\\;');
function foldIcs(line:string):string{
  const lines:string[]=[];let current='',bytes=0;
  for(const char of line){const n=new TextEncoder().encode(char).length;
    if(bytes+n>75){lines.push(current);current=' '+char;bytes=1+n;}else{current+=char;bytes+=n;}
  }lines.push(current);return lines.join('\r\n');
}
const icsDate=(s:string)=>new Date(instantMs(s)).toISOString().replace(/[-:]/g,'').replace(/\.\d{3}Z$/,'Z');
export function buildArtifacts(workspace:WorkspaceData,bid:Bid,snapshots:Snapshot[]):Artifact[]{
  const sourceIds=new Set([bid.sourceSnapshotId,...bid.requirements.map(r=>r.snapshotId)]);
  const usedSources=snapshots.filter(s=>s.bidId===bid.id&&sourceIds.has(s.id)).sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
  const docs=new Set(bid.requirements.filter(r=>r.applicability==='required').map(r=>r.documentId));
  const evidence=workspace.documents.filter(d=>docs.has(d.id)).sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
  const calc=calculateEstimate(bid.estimate);
  const sample=workspace.synthetic||bid.synthetic;
  const label=sample?'SAMPLE / DRAFT — fictional preparation packet':'INTERNAL PREPARATION PACKET — agency forms and portal submission remain separate';
  const {id,title,agency,county,procurementType,noticeStatus,sourceId,requiredClass,dueLocal,dueTimezone,dueAtUtc,deadlineOriginalText,
    deadlineVerified,estimatedValueCents,workType,sourceSnapshotId,requirementsReviewedSnapshotId,itemsReviewed,requirements,tasks,addenda,estimate,narrative,decision,decisionReason}=bid;
  const packet={canonicalVersion:'v1',algorithm:'SHA-256',label,synthetic:sample,company:workspace.profile,evidence,
    bid:{id,title,agency,county,procurementType,noticeStatus,sourceId,requiredClass,dueLocal,dueTimezone,dueAtUtc,deadlineOriginalText,deadlineVerified,
      estimatedValueCents,workType,sourceSnapshotId,requirementsReviewedSnapshotId,itemsReviewed,requirements,tasks,addenda,estimate,narrative,decision,decisionReason},
    sources:usedSources.map(({text:_text,...meta})=>meta),totals:calc};
  const intro='# '+label+'\n\n'+md(title)+' · '+md(agency)+'\n\nThis packet prepares an internal bid review. It does not replace agency forms, certify legal compliance, or submit a bid. Review status is recorded in the external approval manifest.\n\n';
  const checklist=requirements.map(r=>'- ['+(r.confirmed&&r.applicability!=='unknown'?'x':' ')+'] '+md(r.label)+' — '+r.applicability+(r.reason?' ('+md(r.reason)+')':'')+'; evidence: '+md(r.documentId||'unmapped')).join('\n');
  const items=[['Agency item','Description','Category','Quantity (units)','Unit price (cents)','Burden (bps)','Extended cost (cents)'],
    ...estimate.lines.map((l,i)=>[l.item,l.description,l.category,String(l.quantityMilli/1000),l.unitCents,l.burdenBps,calc.lineTotals[i]])];
  const sourceStamp=usedSources.find(s=>s.id===bid.sourceSnapshotId)?.observedAt??bid.createdAt;
  const events=[...(dueAtUtc?[{id:'bid-deadline',title:'Bid deadline: '+title,due:dueAtUtc}]:[]),
    ...tasks.filter(t=>t.dueAt).map(t=>({id:t.id,title:t.title,due:t.dueAt}))];
  const calendar=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//CivicBid//Preparation v1//EN','CALSCALE:GREGORIAN',
    ...events.flatMap(e=>['BEGIN:VEVENT','UID:'+icsEscape(id+'-'+e.id+'@civicbid.local'),'DTSTAMP:'+icsDate(sourceStamp),'DTSTART:'+icsDate(e.due),
      'SUMMARY:'+icsEscape((sample?'SAMPLE: ':'')+e.title),'DESCRIPTION:'+icsEscape('Internal preparation reminder; verify the agency deadline. No bid is submitted by this calendar.'),'END:VEVENT']),
    'END:VCALENDAR'].map(foldIcs).join('\r\n')+'\r\n';
  const artifacts:Artifact[]=[
    {path:'packet.json',content:canonicalJson(packet)+'\n',mime:'application/json'},
    {path:'README.md',content:intro+'## Requirements\n\n'+(checklist||'No requirements entered; completeness still requires review.')+'\n\n## Estimate\n\nInternal offer: '+calc.bidCents+' cents. Transfer items to the agency form; this worksheet is not the agency bid form.\n\n## Proposal or qualifications\n\n'+md(narrative||'No narrative entered.')+'\n',mime:'text/markdown'},
    {path:'internal-price-worksheet.csv',content:csv([[label],['Internal worksheet only — transfer to the official agency price form'],...items,
      ['Direct cost',calc.directCents],['Overhead',calc.overheadCents],['Contingency',calc.contingencyCents],['Total cost',calc.totalCostCents],['Bid price',calc.bidCents],['Profit',calc.profitCents]]),mime:'text/csv'},
    {path:'evidence-register.csv',content:csv([[label],['Label','Kind','Reference','Source URL','Expiry','User reviewed'],...evidence.map(d=>[d.label,d.kind,d.reference,d.sourceUrl,d.expiresOn,d.verified])]),mime:'text/csv'},
    {path:'deadlines.ics',content:calendar,mime:'text/calendar'},
    ...usedSources.map(s=>({path:'sources/'+s.id+'.txt',content:s.text,mime:'text/plain'}))
  ];return artifacts;
}
export async function digestArtifacts(artifacts:Artifact[]):Promise<{hash:string;manifest:ManifestEntry[]}>{
  if(new Set(artifacts.map(a=>a.path)).size!==artifacts.length)fail('Duplicate artifact paths');
  const sorted=[...artifacts].sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
  const manifest=await Promise.all(sorted.map(async a=>({path:a.path,sha256:await sha256(a.content),bytes:new TextEncoder().encode(a.content).length})));
  return {hash:await sha256(canonicalJson({canonicalVersion:'v1',algorithm:'SHA-256',files:manifest})),manifest};
}
export async function currentApproval(workspace:WorkspaceData,bid:Bid,snapshots:Snapshot[],approvals:ApprovalRecord[],now:string):Promise<ApprovalRecord|null>{
  const t=nowNumber(now),approval=approvals.find(a=>a.id===bid.approvalId&&a.bidId===bid.id);
  if(!approval||instantMs(approval.expiresAt)<=t||!evaluateReadiness(workspace,bid,snapshots,now).ready)return null;
  const digest=await digestArtifacts(buildArtifacts(workspace,bid,snapshots));
  return digest.hash===approval.manifestHash?approval:null;
}
export async function applyBidCommand(workspace:WorkspaceData,input:Bid,snapshots:Snapshot[],raw:BidCommand,ctx:CommandContext):Promise<BidMutation>{
  ensureEdit(ctx.role);ctx={...ctx,now:InstantSchema.parse(ctx.now)};const now=nowNumber(ctx.now);const command=BidCommandSchema.parse(raw),bid=clone(input),out:BidMutation={bid};
  const approvals=(ctx.approvals??[]).filter(a=>a.bidId===bid.id),submissions=(ctx.submissions??[]).filter(a=>a.bidId===bid.id),outcomes=(ctx.outcomes??[]).filter(a=>a.bidId===bid.id);
  let changesPacket=true;
  switch(command.type){
    case 'details':{
      const due=resolveDeadline(command.details.dueLocal,command.details.dueTimezone);
      const changed=due!==bid.dueAtUtc||command.details.deadlineOriginalText!==bid.deadlineOriginalText;
      Object.assign(bid,command.details,{dueAtUtc:due,deadlineVerified:changed?false:command.details.deadlineVerified});break;
    }
    case 'source':{
      const value=normalizeSource(command.text);
      const snapshot:Snapshot={id:newId(ctx),bidId:bid.id,text:value,url:command.url,observedAt:ctx.now,sha256:await sha256(value),kind:command.kind};
      out.snapshot=SnapshotSchema.parse(snapshot);bid.sourceSnapshotId=snapshot.id;bid.requirementsReviewedSnapshotId='';bid.itemsReviewed=false;bid.sourceCheckedAt='';bid.addendaCheckedAt='';break;
    }
    case 'requirement':
      if(!validateCitation(command.requirement,snapshots,bid.id))fail('Citation does not match this bid’s immutable source');
      if(command.requirement.applicability==='not_applicable'&&!command.requirement.reason.trim())fail('Give a reason for not-applicable requirements');
      upsert(bid.requirements,command.requirement);bid.requirementsReviewedSnapshotId='';break;
    case 'deleteRequirement':bid.requirements=bid.requirements.filter(r=>r.id!==command.id);bid.requirementsReviewedSnapshotId='';break;
    case 'reviewRequirements':{
      const current=snapshots.find(s=>s.id===bid.sourceSnapshotId&&s.bidId===bid.id);
      if(!current?.text.trim()||current.kind!=='text')fail('Import full solicitation text before confirming completeness');
      if(bid.requirements.some(r=>!r.confirmed||r.applicability==='unknown'||r.snapshotId!==bid.sourceSnapshotId||!validateCitation(r,snapshots,bid.id)))fail('Review each current source-cited requirement before confirming completeness');
      bid.requirementsReviewedSnapshotId=bid.sourceSnapshotId;break;
    }
    case 'reviewItems':bid.itemsReviewed=command.reviewed;break;
    case 'estimate':calculateEstimate(command.estimate);if(canonicalJson(command.estimate.lines)!==canonicalJson(bid.estimate.lines))bid.itemsReviewed=false;bid.estimate=command.estimate;break;
    case 'narrative':bid.narrative=command.text;break;
    case 'task':upsert(bid.tasks,command.task);break;
    case 'deleteTask':bid.tasks=bid.tasks.filter(t=>t.id!==command.id);break;
    case 'addendum':
      if(bid.addenda.some(a=>a.id===command.addendum.id||a.number===command.addendum.number))fail('Known addenda are append-only; add a new correction entry');
      if(instantMs(command.addendum.observedAt)>now)fail('An addendum cannot be observed in the future');
      bid.addenda.push({...command.addendum,acknowledgedAt:''});bid.requirementsReviewedSnapshotId='';bid.itemsReviewed=false;bid.addendaCheckedAt='';break;
    case 'ackAddendum':{
      const a=bid.addenda.find(a=>a.id===command.id);if(!a)fail('Unknown addendum');a.acknowledgedAt=ctx.now;break;
    }
    case 'checkSource':bid.sourceCheckedAt=ctx.now;bid.addendaCheckedAt=ctx.now;changesPacket=false;break;
    case 'decision':bid.decision=command.decision;bid.decisionReason=command.reason;if(command.decision==='no_bid'&&!command.reason.trim())fail('Give a no-bid reason');break;
    case 'approve':{
      changesPacket=false;
      if(!ctx.approvals)fail('Authoritative approval history is required','UNAVAILABLE',503);
      if(ctx.role!=='owner'&&ctx.role!=='reviewer')fail('An owner or reviewer must approve the packet','FORBIDDEN',403);
      const readiness=evaluateReadiness(workspace,bid,snapshots,ctx.now);
      if(!readiness.ready)fail(readiness.blockers.join(' '),'NOT_READY',403);
      if(workspace.settings.separationOfDuties){
        if(!ctx.editorIdsSinceApproval)fail('Independent review history is unavailable','UNAVAILABLE',503);
        if(ctx.editorIdsSinceApproval.includes(ctx.actorId)||bid.lastEditorId===ctx.actorId||workspace.lastEditorId===ctx.actorId)fail('A different reviewer must approve the latest edits','FORBIDDEN',403);
      }
      if(ctx.workspaceRevision===undefined||ctx.bidRevision===undefined)fail('Authoritative revisions are required for approval');
      const artifacts=buildArtifacts(workspace,bid,snapshots),digest=await digestArtifacts(artifacts);
      if(digest.hash!==command.expectedManifestHash)fail('The bid package changed since preview; reload and review it before approving','CONFLICT',409);
      const prior=approvals.find(a=>a.manifestHash===digest.hash&&a.actorId===ctx.actorId&&instantMs(a.expiresAt)>now);
      if(prior){if(bid.approvalId!==prior.id)bid.handoffAt='';bid.approvalId=prior.id;break;}
      if(approvals.length>=10)fail('This bid reached its 10 immutable approval records; create a new bid for further revisions','LIMIT',409);
      const record:ApprovalRecord={id:newId(ctx),bidId:bid.id,manifestHash:digest.hash,manifest:digest.manifest,artifacts,
        canonicalVersion:'v1',algorithm:'SHA-256',actorId:ctx.actorId,approvedAt:ctx.now,
        expiresAt:new Date(Math.min(now+workspace.settings.approvalTtlHours*3600000,instantMs(bid.dueAtUtc))).toISOString(),
        workspaceRevision:ctx.workspaceRevision,bidRevision:ctx.bidRevision,
        snapshotIds:[...new Set([bid.sourceSnapshotId,...bid.requirements.map(r=>r.snapshotId)])].sort(),dueAtUtc:bid.dueAtUtc,deadlineVerified:bid.deadlineVerified};
      if(new TextEncoder().encode(JSON.stringify(record)).length>1000000)fail('Frozen approval exceeds 1MB','TOO_LARGE',413);
      out.approvalRecord=record;if(bid.approvalId!==record.id)bid.handoffAt='';bid.approvalId=record.id;break;
    }
    case 'handoff':
      changesPacket=false;
      if(ctx.role!=='owner'&&ctx.role!=='reviewer')fail('An owner or reviewer must track an approved package handoff','FORBIDDEN',403);
      if(!await currentApproval(workspace,bid,snapshots,approvals,ctx.now))fail('Approve the current ready packet before tracking a package handoff','NOT_READY',403);
      bid.handoffAt=ctx.now;break;
    case 'recordReceipt':{
      changesPacket=false;if(workspace.synthetic||bid.synthetic)fail('Sample bids cannot record real submission receipts','FORBIDDEN',403);
      const approval=approvals.find(a=>a.id===command.approvalId);if(!approval)fail('Select an immutable approval from this bid');
      const received=instantMs(command.receivedAt);
      if(received>now||received<instantMs(approval.approvedAt))fail('Received time must fall between approval and now');
      if(bid.receiptHeadId!==command.supersedesId)fail('Receipt history changed; reload before correcting it','CONFLICT',409);
      if(command.supersedesId&&!command.correctionReason.trim())fail('A receipt correction needs a reason');
      const prior=submissions.find(s=>s.id===command.supersedesId);
      if(command.supersedesId&&!prior)fail('The previous receipt does not belong to this bid');
      const tracked=['approvalId','receivedAt','method','confirmation','receiptUrl','notes'] as const;
      const fieldDiff:SubmissionEvent['fieldDiff']={};
      for(const key of tracked)if(prior&&prior[key]!==command[key])fieldDiff[key]={from:prior[key],to:command[key]};
      const event:SubmissionEvent={id:newId(ctx),bidId:bid.id,approvalId:approval.id,supersedesId:command.supersedesId,correctionReason:command.correctionReason,
        receivedAt:command.receivedAt,loggedAt:ctx.now,method:command.method,confirmation:command.confirmation,receiptUrl:command.receiptUrl,notes:command.notes,
        reportedLate:!!approval.dueAtUtc&&received>instantMs(approval.dueAtUtc),reportedLateAgainstCurrent:!!bid.dueAtUtc&&received>instantMs(bid.dueAtUtc),
        deadlineUnverified:!approval.deadlineVerified||!bid.deadlineVerified,approvalExpiredAtReceipt:received>instantMs(approval.expiresAt),actorId:ctx.actorId,fieldDiff};
      out.submissionEvent=event;bid.receiptHeadId=event.id;break;
    }
    case 'recordOutcome':{
      changesPacket=false;if(workspace.synthetic||bid.synthetic)fail('Sample bids cannot record real outcomes','FORBIDDEN',403);
      if(command.submissionEventId!==bid.receiptHeadId||!submissions.some(s=>s.id===command.submissionEventId))fail('A new outcome must reference the current receipt head from this bid');
      if(command.tabulation.filter(t=>t.ours).length>1)fail('Only one bid-tabulation row can represent our company');
      if(bid.outcomeHeadId!==command.supersedesId)fail('Outcome history changed; reload before correcting it','CONFLICT',409);
      if(command.supersedesId&&(!command.correctionReason.trim()||!outcomes.some(o=>o.id===command.supersedesId)))fail('An outcome correction needs the previous event and a reason');
      const event:OutcomeEvent={id:newId(ctx),bidId:bid.id,submissionEventId:command.submissionEventId,supersedesId:command.supersedesId,correctionReason:command.correctionReason,
        status:command.status,awardCents:command.awardCents,tabulation:command.tabulation,notes:command.notes,actorId:ctx.actorId,loggedAt:ctx.now};
      out.outcomeEvent=event;bid.outcomeHeadId=event.id;bid.outcomeStatus=event.status;break;
    }
  }
  if(changesPacket){bid.approvalId='';bid.handoffAt='';bid.lastEditorId=ctx.actorId;}
  bid.synthetic=workspace.synthetic||input.synthetic;bid.updatedAt=ctx.now;
  out.bid=validateBid(bid);return out;
}
export function exampleWorkspace(now=new Date().toISOString()):{workspace:WorkspaceData;bids:Bid[];snapshots:Snapshot[]}{
  now=InstantSchema.parse(now);
  const workspace=emptyWorkspace('Harbor Plumbing · sample');workspace.synthetic=true;
  const future=(days:number)=>new Date(instantMs(now)+days*86400000).toISOString();
  workspace.profile={...workspace.profile,companyName:'Harbor Plumbing (sample)',contactName:'Alex Rivera (sample)',counties:['Los Angeles','San Francisco'],
    licenseNumber:'SAMPLE-C36',licenseExpiresOn:future(90).slice(0,10),dirNumber:'SAMPLE-DIR',dirExpiresOn:future(90).slice(0,10),
    insuranceExpiresOn:future(60).slice(0,10),bondCapacityCents:25000000,crewSize:4,weeklyHours:160,notes:'Fictional contractor data for trying the workflow.'};
  workspace.documents=[
    {id:'sample-license',label:'C-36 license — SAMPLE',kind:'license',reference:'SAMPLE-C36',sourceUrl:'',expiresOn:future(90).slice(0,10),content:'Fictional license evidence.',verified:true},
    {id:'sample-insurance',label:'Liability certificate — SAMPLE',kind:'insurance',reference:'SAMPLE-COI',sourceUrl:'',expiresOn:future(60).slice(0,10),content:'Fictional insurance evidence.',verified:true}
  ];
  workspace.bidderLists=[{id:'sample-list',city:'Sample City',portalUrl:'',status:'research',renewalOn:future(45).slice(0,10),notes:'Example informal bidder-list renewal tracker.'}];
  const text="SAMPLE SOLICITATION — FICTIONAL CITY AND CONTRACTOR.\nA valid C-36 plumbing license is required.\nProvide general liability insurance evidence.\nAttend the mandatory site visit before bidding.\nA bid bond is required.\nUse the agency bid form and acknowledge all addenda.\n";
  const snapshots:Snapshot[]=[],bids:Bid[]=[];
  for(let i=0;i<3;i++){
    const id='sample-bid-'+(i+1),snapshot:Snapshot={id:'sample-source-'+(i+1),bidId:id,text,url:'',observedAt:now,sha256:'b7436c44cd5d6044e8d566ce530c4e22d958dfd0d166aeb747898a156314c0ea',kind:'text'};
    snapshots.push(snapshot);const due=instantToLocal(future(7+i*5)).slice(0,10)+'T14:00';
    const proposed=proposeRequirements(snapshot).slice(0,4).map((r,index)=>({...r,applicability:'required' as const,confirmed:index<2,documentId:index===0?'sample-license':index===1?'sample-insurance':''}));
    const bid:Bid={id,title:['Community center restroom renewal','Water-service maintenance contract','Backflow device replacement'][i]+' · SAMPLE',
      agency:'Sample City Facilities (fictional)',county:i===2?'San Francisco':'Los Angeles',procurementType:i===1?'RFP':'IFB',
      noticeStatus:'open',sourceId:'sample:'+id,requiredClass:'C-36',dueLocal:due,dueTimezone:'America/Los_Angeles',dueAtUtc:resolveDeadline(due),
      deadlineOriginalText:'Fictional deadline for product evaluation',deadlineVerified:true,estimatedValueCents:[8500000,14000000,3200000][i],workType:i===1?'maintenance':'construction',
      synthetic:true,sourceSnapshotId:snapshot.id,sourceCheckedAt:now,addendaCheckedAt:now,requirementsReviewedSnapshotId:'',itemsReviewed:false,
      requirements:proposed,tasks:[{id:id+'-visit',title:'Confirm mandatory site visit',kind:'site_visit',dueAt:future(2),status:'waiting',mandatory:true,notes:'Sample external dependency.'}],
      addenda:[],estimate:{...emptyEstimate(),lines:[{id:id+'-labor',item:'1',description:'Plumbing crew labor',category:'labor',quantityMilli:80000,unitCents:9500,burdenBps:2000},
        {id:id+'-materials',item:'2',description:'Fixtures and piping allowance',category:'material',quantityMilli:1000,unitCents:1800000,burdenBps:0}]},
      narrative:i===1?'Sample qualifications: a four-person plumbing crew with experience maintaining public facilities. Replace every claim with actual evidence.':'',
      decision:i===2?'undecided':'bid',decisionReason:'Sample fit review',approvalId:'',handoffAt:'',receiptHeadId:'',outcomeHeadId:'',outcomeStatus:'',createdAt:now,updatedAt:now,lastEditorId:'sample-editor'};
    bids.push(bid);
  }return {workspace,bids,snapshots};
}
