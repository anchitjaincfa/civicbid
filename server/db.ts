import pg from 'pg';
import {createHash} from 'node:crypto';
import type {Role} from '../shared/model.js';
export type Actor={id:string;workspaceId:string;role:Role;keyHash:string};
export type Db=pg.PoolClient;
export function createPool(connectionString=process.env.APP_DATABASE_URL){return connectionString?new pg.Pool({connectionString,max:3,idleTimeoutMillis:10000,connectionTimeoutMillis:8000}):null;}
export class ApiError extends Error{constructor(public status:number,public code:string,message:string,public field?:string){super(message);}}
export function hashKey(value:string){return createHash('sha256').update(value).digest('hex');}
export async function authenticate(db:Db,raw:string):Promise<Actor>{
 if(!/^[A-Za-z0-9_-]{43}$/.test(raw))throw new ApiError(401,'UNAUTHORIZED','Access key is invalid or expired');
 const keyHash=hashKey(raw);
 const result=await db.query("SELECT c.id,c.workspace_id,c.role FROM capabilities c JOIN workspaces w ON w.id=c.workspace_id WHERE c.key_hash=$1 AND c.revoked_at IS NULL AND w.expires_at>now()",[keyHash]);
 if(!result.rowCount)throw new ApiError(401,'UNAUTHORIZED','Access key is invalid or expired');
 return {id:result.rows[0].id,workspaceId:result.rows[0].workspace_id,role:result.rows[0].role,keyHash};
}
export async function lockWorkspace(db:Db,actor:Actor){
 const result=await db.query('SELECT id,data,revision,expires_at FROM workspaces WHERE id=$1 FOR UPDATE',[actor.workspaceId]);
 if(!result.rowCount||new Date(result.rows[0].expires_at).getTime()<=Date.now())throw new ApiError(401,'UNAUTHORIZED','Access key is invalid or expired');
 const current=await db.query('SELECT role FROM capabilities WHERE workspace_id=$1 AND id=$2 AND key_hash=$3 AND revoked_at IS NULL',[actor.workspaceId,actor.id,actor.keyHash]);
 if(!current.rowCount)throw new ApiError(409,'KEY_REVOKED','Access changed while the request was waiting; reconnect with a valid key');
 actor.role=current.rows[0].role;
 return result.rows[0] as {id:string;data:unknown;revision:number;expires_at:string};
}
export async function appendAudit(db:Db,actor:Actor,action:string,details:unknown,bidId?:string,at=new Date().toISOString()){
 if(action!=='key.revoked'&&action!=='workspace.deletionRequested'){
  const size=await db.query('SELECT count(*)::int AS n FROM audit WHERE workspace_id=$1',[actor.workspaceId]);
  if(size.rows[0].n>=10000)throw new ApiError(413,'AUDIT_LIMIT','This workspace reached10000immutable activity records. Use a new workspace; revocation and deletion remain available.');
 }
 await db.query('INSERT INTO audit(id,workspace_id,bid_id,actor_id,action,details,at) VALUES(gen_random_uuid(),$1,$2,$3,$4,$5,$6)',[actor.workspaceId,bidId??null,actor.id,action,JSON.stringify(details),at]);
}
export async function probeRuntime(db:Db):Promise<{restricted:boolean;attempted:number}>{
 let restricted=true,attempted=0;
 await db.query('BEGIN');
 try{
  const role=await db.query("SELECT session_user,current_user,rolsuper,rolcreaterole,rolcreatedb,rolinherit,rolbypassrls FROM pg_roles WHERE rolname=current_user");
  const r=role.rows[0];restricted=!!r&&r.session_user==='civicbid_app'&&r.current_user==='civicbid_app'&&!r.rolsuper&&!r.rolcreaterole&&!r.rolcreatedb&&!r.rolinherit&&!r.rolbypassrls;
  const owner=await db.query("SELECT pg_has_role(current_user,pg_get_userbyid(relowner),'MEMBER') AS member FROM pg_class WHERE oid='public.workspaces'::regclass");
  if(owner.rows[0]?.member)restricted=false;
  const memberships=await db.query("SELECT count(*)::int AS n FROM pg_auth_members WHERE member=current_user::regrole");
  if(memberships.rows[0]?.n!==0)restricted=false;
  for(const sql of ["DELETE FROM audit WHERE false","CREATE TABLE public.civicbid_runtime_probe_ddl(id integer)"]){
   await db.query('SAVEPOINT runtime_probe');attempted++;
   try{await db.query(sql);restricted=false;}catch(e){if((e as {code?:string}).code!=='42501')restricted=false;}
   await db.query('ROLLBACK TO SAVEPOINT runtime_probe');
  }
 }catch{restricted=false;}finally{await db.query('ROLLBACK');}
 return {restricted,attempted};
}
