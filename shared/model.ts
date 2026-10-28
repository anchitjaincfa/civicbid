import { z } from 'zod';
import { Temporal } from '@js-temporal/polyfill';

// Text offsets are UTF-16 code units. Sources normalize line endings before citation.
export const wellFormed = (value: string) => {
  if(value.includes('\u0000'))return false;
  for (let i=0; i<value.length; i++) { const n=value.charCodeAt(i);
    if (n>=0xd800 && n<=0xdbff) { const next=value.charCodeAt(++i); if (!(next>=0xdc00 && next<=0xdfff)) return false; }
    else if (n>=0xdc00 && n<=0xdfff) return false;
  } return true;
};
export const text = (max=500) => z.string().max(max).refine(wellFormed,'Text contains unsupported NUL or an unpaired Unicode surrogate');
export const IdSchema = text(100).min(1);
export const RoleSchema = z.enum(['owner','editor','reviewer','viewer']);
export type Role = z.infer<typeof RoleSchema>;
export const HttpsUrlSchema = text(2000).refine(v => {if (!v) return true; try{const u=new URL(v);return u.protocol==='https:'&&!u.username&&!u.password;}catch{return false;}}, 'Use an HTTPS URL');
export const InstantSchema = text(40).refine(v => {try {Temporal.Instant.from(v);return /(?:Z|[+-]\d{2}:\d{2})$/.test(v);}catch{return false;}}, 'Use an ISO instant with timezone').transform(v=>Temporal.Instant.from(v).toString());
export const OptionalInstantSchema = z.union([z.literal(''),InstantSchema]);
export const DateSchema = text(10).refine(v => (()=>{if(!v)return true;try{return /^\d{4}-\d{2}-\d{2}$/.test(v)&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;}catch{return false;}})(), 'Use YYYY-MM-DD');
export const CentsSchema = z.number().int().min(0).max(1e12);
export const ProfileSchema = z.object({
  companyName:text(160), contactName:text(160), email:text(254), phone:text(50),
  trade:z.literal('plumbing'), counties:z.array(text(80)).max(60),
  licenseNumber:text(80),licenseClass:text(80),licenseExpiresOn:DateSchema,
  dirNumber:text(80),dirExpiresOn:DateSchema,insuranceExpiresOn:DateSchema,
  bondCapacityCents:CentsSchema,crewSize:z.number().int().min(0).max(1000),
  weeklyHours:z.number().int().min(0).max(100000), notes:text(5000)
}).strict();
export type Profile=z.infer<typeof ProfileSchema>;
export const DocumentEvidenceSchema=z.object({
  id:IdSchema,label:text(160).min(1),kind:z.enum(['license','dir','insurance','bond','wage','form','other']),
  reference:text(500),sourceUrl:HttpsUrlSchema,expiresOn:DateSchema,content:text(10000),verified:z.boolean()
}).strict();
export type DocumentEvidence=z.infer<typeof DocumentEvidenceSchema>;
export const BidderListSchema=z.object({
  id:IdSchema,city:text(160).min(1),portalUrl:HttpsUrlSchema,status:z.enum(['research','applied','active','renewal']),
  renewalOn:DateSchema,notes:text(2000)
}).strict();
export type BidderList=z.infer<typeof BidderListSchema>;
export const WorkspaceDataSchema=z.object({
  name:text(160).min(1),synthetic:z.boolean(),profile:ProfileSchema,documents:z.array(DocumentEvidenceSchema).max(100),
  bidderLists:z.array(BidderListSchema).max(100),
  settings:z.object({sourceFreshHours:z.number().int().min(1).max(168),approvalTtlHours:z.number().int().min(1).max(24),separationOfDuties:z.boolean()}).strict(),
  lastEditorId:text(100)
}).strict().refine(v=>new TextEncoder().encode(JSON.stringify(v)).length<=300000,'Workspace exceeds 300KB; reduce evidence text or records');
export type WorkspaceData=z.infer<typeof WorkspaceDataSchema>;
export const SnapshotSchema=z.object({
  id:IdSchema.regex(/^[A-Za-z0-9_-]+$/),bidId:IdSchema,text:text(100000),url:HttpsUrlSchema,observedAt:InstantSchema,
  sha256:text(64).regex(/^[a-f0-9]{64}$/),kind:z.enum(['text','feed'])
}).strict();
export type Snapshot=z.infer<typeof SnapshotSchema>;
export const RequirementSchema=z.object({
  id:IdSchema,label:text(500).min(1),kind:z.enum(['license','dir','insurance','bond','wage','form','site_visit','other']),
  snapshotId:IdSchema,start:z.number().int().min(0).max(100000),end:z.number().int().min(0).max(100000),quote:text(2000).min(1),
  applicability:z.enum(['unknown','required','not_applicable']),reason:text(1000),documentId:text(100),
  confirmed:z.boolean()
}).strict().refine(v=>v.end>v.start,'Citation end must follow start');
export type Requirement=z.infer<typeof RequirementSchema>;
export const TaskSchema=z.object({
  id:IdSchema,title:text(500).min(1),kind:z.enum(['site_visit','bond','insurance','question','post_award','other']),
  dueAt:OptionalInstantSchema,status:z.enum(['todo','waiting','done']),mandatory:z.boolean(),notes:text(1000)
}).strict();
export type Task=z.infer<typeof TaskSchema>;
export const AddendumSchema=z.object({
  id:IdSchema,number:text(80).min(1),title:text(500),observedAt:InstantSchema,acknowledgedAt:OptionalInstantSchema,notes:text(2000)
}).strict();
export type Addendum=z.infer<typeof AddendumSchema>;
export const EstimateLineSchema=z.object({
  id:IdSchema,item:text(80),description:text(500).min(1),category:z.enum(['labor','material','equipment','subcontract','other']),
  quantityMilli:z.number().int().min(0).max(1e9),unitCents:z.number().int().min(0).max(1e10),
  burdenBps:z.number().int().min(0).max(30000)
}).strict();
export type EstimateLine=z.infer<typeof EstimateLineSchema>;
export const WageSchema=z.object({
  required:z.enum(['unknown','yes','no']),reason:text(1000),county:text(80),craft:text(160),determination:text(160),
  sourceUrl:HttpsUrlSchema,issueDate:DateSchema,verifiedOn:DateSchema,baseCents:CentsSchema,fringeCents:CentsSchema,enteredRateCents:CentsSchema
}).strict();
export const EstimateSchema=z.object({
  lines:z.array(EstimateLineSchema).max(100),overheadBps:z.number().int().min(0).max(30000),
  contingencyBps:z.number().int().min(0).max(30000),marginBps:z.number().int().min(0).max(9000),wage:WageSchema
}).strict();
export type Estimate=z.infer<typeof EstimateSchema>;
export const BidDetailsSchema=z.object({
  title:text(300).min(1),agency:text(160).min(1),county:text(80),procurementType:z.enum(['IFB','RFP','RFQ']),
  noticeStatus:z.enum(['open','amended','planned','closed']),sourceId:text(160),requiredClass:text(80),
  dueLocal:text(16),dueTimezone:z.literal('America/Los_Angeles'),deadlineOriginalText:text(1000),
  deadlineVerified:z.boolean(),estimatedValueCents:CentsSchema,workType:z.enum(['construction','maintenance','unknown'])
}).strict();
export type BidDetails=z.infer<typeof BidDetailsSchema>;
export const BidInputSchema=BidDetailsSchema.extend({
  sourceText:text(100000),sourceUrl:HttpsUrlSchema,sourceKind:z.enum(['text','feed']).default('text'),
  synthetic:z.boolean().default(false)
}).strict();
export type BidInput=z.infer<typeof BidInputSchema>;
export const BidSchema=BidDetailsSchema.extend({
  id:IdSchema,synthetic:z.boolean(),sourceSnapshotId:IdSchema,sourceCheckedAt:OptionalInstantSchema,addendaCheckedAt:OptionalInstantSchema,
  dueAtUtc:OptionalInstantSchema,requirementsReviewedSnapshotId:text(100),itemsReviewed:z.boolean(),
  requirements:z.array(RequirementSchema).max(100),tasks:z.array(TaskSchema).max(100),addenda:z.array(AddendumSchema).max(50),
  estimate:EstimateSchema,narrative:text(30000),decision:z.enum(['undecided','bid','no_bid']),decisionReason:text(2000),
  approvalId:text(100),handoffAt:OptionalInstantSchema,receiptHeadId:text(100),outcomeHeadId:text(100),
  outcomeStatus:z.enum(['','won','lost','withdrawn']),createdAt:InstantSchema,updatedAt:InstantSchema,lastEditorId:text(100)
}).strict().refine(v=>new TextEncoder().encode(JSON.stringify(v)).length<=400000,'Bid exceeds 400KB; reduce requirement or task text');
export type Bid=z.infer<typeof BidSchema>;
export type Artifact={path:string;content:string;mime:string};
export type ManifestEntry={path:string;sha256:string;bytes:number};
export type ApprovalRecord={
  id:string;bidId:string;manifestHash:string;manifest:ManifestEntry[];artifacts:Artifact[];
  canonicalVersion:'v1';algorithm:'SHA-256';actorId:string;approvedAt:string;expiresAt:string;
  workspaceRevision:number;bidRevision:number;snapshotIds:string[];dueAtUtc:string;deadlineVerified:boolean;
};
export type SubmissionEvent={
  id:string;bidId:string;approvalId:string;supersedesId:string;correctionReason:string;
  receivedAt:string;loggedAt:string;method:string;confirmation:string;receiptUrl:string;notes:string;
  reportedLate:boolean;reportedLateAgainstCurrent:boolean;deadlineUnverified:boolean;approvalExpiredAtReceipt:boolean;actorId:string;
  fieldDiff:Record<string,{from:unknown;to:unknown}>;
};
export type Tabulation={bidder:string;amountCents:number;ours:boolean};
export type OutcomeEvent={
  id:string;bidId:string;submissionEventId:string;supersedesId:string;correctionReason:string;status:'won'|'lost'|'withdrawn';
  awardCents:number;tabulation:Tabulation[];notes:string;actorId:string;loggedAt:string;
};
const entityId=z.object({id:IdSchema}).strict();
export const WorkspaceCommandSchema=z.discriminatedUnion('type',[
  z.object({type:z.literal('profile'),profile:ProfileSchema}).strict(),
  z.object({type:z.literal('document'),document:DocumentEvidenceSchema}).strict(),
  z.object({type:z.literal('deleteDocument'),id:IdSchema}).strict(),
  z.object({type:z.literal('bidderList'),list:BidderListSchema}).strict(),
  z.object({type:z.literal('deleteBidderList'),id:IdSchema}).strict(),
  z.object({type:z.literal('settings'),settings:WorkspaceDataSchema.shape.settings}).strict(),
  z.object({type:z.literal('rename'),name:text(160).min(1)}).strict()
]);
export type WorkspaceCommand=z.infer<typeof WorkspaceCommandSchema>;
export const BidCommandSchema=z.discriminatedUnion('type',[
  z.object({type:z.literal('details'),details:BidDetailsSchema}).strict(),
  z.object({type:z.literal('source'),text:text(100000),url:HttpsUrlSchema,kind:z.enum(['text','feed']).default('text')}).strict(),
  z.object({type:z.literal('requirement'),requirement:RequirementSchema}).strict(),
  z.object({type:z.literal('deleteRequirement'),id:IdSchema}).strict(),
  z.object({type:z.literal('reviewRequirements')}).strict(),
  z.object({type:z.literal('reviewItems'),reviewed:z.boolean()}).strict(),
  z.object({type:z.literal('estimate'),estimate:EstimateSchema}).strict(),
  z.object({type:z.literal('narrative'),text:text(30000)}).strict(),
  z.object({type:z.literal('task'),task:TaskSchema}).strict(),
  z.object({type:z.literal('deleteTask'),id:IdSchema}).strict(),
  z.object({type:z.literal('addendum'),addendum:AddendumSchema.omit({acknowledgedAt:true})}).strict(),
  z.object({type:z.literal('ackAddendum'),id:IdSchema}).strict(),
  z.object({type:z.literal('checkSource')}).strict(),
  z.object({type:z.literal('decision'),decision:z.enum(['undecided','bid','no_bid']),reason:text(2000)}).strict(),
  z.object({type:z.literal('approve'),expectedManifestHash:text(64).regex(/^[a-f0-9]{64}$/)}).strict(),
  z.object({type:z.literal('handoff')}).strict(),
  z.object({type:z.literal('recordReceipt'),approvalId:IdSchema,receivedAt:InstantSchema,method:text(100).min(1),confirmation:text(300).min(1),receiptUrl:HttpsUrlSchema,notes:text(2000),supersedesId:text(100).default(''),correctionReason:text(1000).default('')}).strict(),
  z.object({type:z.literal('recordOutcome'),submissionEventId:IdSchema,status:z.enum(['won','lost','withdrawn']),awardCents:CentsSchema,tabulation:z.array(z.object({bidder:text(160).min(1),amountCents:CentsSchema,ours:z.boolean()}).strict()).max(30),notes:text(2000),supersedesId:text(100).default(''),correctionReason:text(1000).default('')}).strict()
]);
export type BidCommand=z.infer<typeof BidCommandSchema>;
export type CommandContext={
  now:string;actorId:string;role:Role;workspaceRevision?:number;bidRevision?:number;
  approvals?:ApprovalRecord[];submissions?:SubmissionEvent[];outcomes?:OutcomeEvent[];idFactory?:()=>string;editorIdsSinceApproval?:string[];
};
export type BidMutation={bid:Bid;snapshot?:Snapshot;approvalRecord?:ApprovalRecord;submissionEvent?:SubmissionEvent;outcomeEvent?:OutcomeEvent};
export type BidEnvelope={id:string;revision:number;data:Bid};
export type AuditEntry={id:string;at:string;actorId:string;action:string;bidId?:string;details:unknown};
export type KeyMetadata={id:string;label:string;role:Role;createdAt:string;revokedAt?:string};
export type WorkspaceEnvelope={
  workspaceId:string;role:Role;actorId:string;workspace:WorkspaceData;revision:number;bids:BidEnvelope[];
  snapshots:Snapshot[];approvalRecords:ApprovalRecord[];submissionEvents:SubmissionEvent[];outcomeEvents:OutcomeEvent[];
  audit:AuditEntry[];keys?:KeyMetadata[];key?:string;
};
export type Lead={
  id:string;provider:'la'|'sf';title:string;agency:string;county:string;status:string;category:string;procurementType:string;
  sourceUrl:string;deadlineOriginalText:string;deadlineAtUtc:string;deadlineTimezoneVerified:boolean;
  publishedAt:string;sourceUpdatedAt:string;raw:unknown;
};
export type SourceResult={provider:'la'|'sf';title:string;fetchedAt:string;datasetUpdatedAt:string;truncated:boolean;leads:Lead[];error?:string;stale?:boolean};
