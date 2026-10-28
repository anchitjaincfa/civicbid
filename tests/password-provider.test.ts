import {describe,it,expect} from 'vitest';
import pg from 'pg';
import {randomUUID} from 'node:crypto';
import {migrationConnection,databasePasswordValue,applyDatabasePassword,assertProviderTransport} from '../scripts/database-passwords.js';

describe('database provider password policy',()=>{
 it('selects Neon only by the parsed hostname and forces strict verified TLS',()=>{
  const plan=migrationConnection('postgresql://fixture:fixture-only@ep-example.us-east-1.aws.neon.tech/db?sslmode=disable&sslaccept=accept_invalid_certs&uselibpqcompat=true');
  expect(plan.provider).toBe('neon');
  const url=new URL(plan.config.connectionString!);expect(url.searchParams.get('sslmode')).toBe('verify-full');expect(url.searchParams.has('sslaccept')).toBe(false);expect(url.searchParams.has('uselibpqcompat')).toBe(false);
  expect(plan.config.ssl).toMatchObject({rejectUnauthorized:true,servername:'ep-example.us-east-1.aws.neon.tech'});
  for(const host of ['db.neon.tech.evil.example','evilneon.tech','neon.tech','localhost']){
   expect(migrationConnection('postgresql://fixture:fixture-only@'+host+'/db').provider).toBe('postgres');
  }
  expect(()=>migrationConnection('not-a-database-url')).toThrow('Invalid migration database URL');
  expect(()=>migrationConnection('https://example.com/db')).toThrow('PostgreSQL URL');
 });
 it('fails closed when a Neon connection lacks encryption or certificate authorization',()=>{
  expect(()=>assertProviderTransport('neon',{encrypted:false,authorized:true})).toThrow('verified TLS');
  expect(()=>assertProviderTransport('neon',{encrypted:true,authorized:false})).toThrow('verified TLS');
  expect(()=>assertProviderTransport('neon',undefined)).toThrow('verified TLS');
  expect(()=>assertProviderTransport('neon',{encrypted:true,authorized:true})).not.toThrow();
  expect(()=>assertProviderTransport('postgres',undefined)).not.toThrow();
 });
 it('uses the documented provider value and retains SCRAM elsewhere',()=>{
  const fixture='CivicBid-test-fixture-only';
  expect(databasePasswordValue(fixture,'neon')===fixture).toBe(true);
  const verifier=databasePasswordValue(fixture,'postgres');
  expect(verifier.startsWith('SCRAM-SHA-256$4096:')).toBe(true);expect(verifier.includes(fixture)).toBe(false);
 });
});

const ownerDsn=process.env.MIGRATION_DATABASE_URL;
describe.skipIf(!ownerDsn&&!process.env.CI)('real PostgreSQL password management branches',()=>{
 for(const provider of ['postgres','neon'] as const)it('authenticates named runtime and current-user rotation using '+provider+' payloads',async()=>{
  if(!ownerDsn)throw new Error('CI must supply the non-superuser owner DSN');
  const owner=new pg.Client({connectionString:ownerDsn}),role='civicbid_pw_'+randomUUID().replace(/-/g,'').slice(0,16),fixture='CivicBid-CI-only-'+randomUUID(),rotated='CivicBid-CI-next-'+randomUUID();
  const roleUrl=new URL(ownerDsn);roleUrl.username=role;roleUrl.password=fixture;
  let roleCreated=false,roleClient:pg.Client|undefined;
  async function connects(password:string){const url=new URL(roleUrl);url.password=password;const c=new pg.Client({connectionString:url.toString()});try{await c.connect();await c.query('SELECT 1');return true;}catch{return false;}finally{await c.end().catch(()=>{});}}
  try{
   await owner.connect();
   const create=await owner.query("SELECT format('CREATE ROLE %I NOLOGIN NOINHERIT',$1::text) AS sql",[role]);await owner.query(create.rows[0].sql);roleCreated=true;
   // Explicit provider argument here tests Neon-compatible SQL on disposable PostgreSQL.
   // The production entrypoint has no override: its provider comes only from DSN hostname.
   await applyDatabasePassword(owner,fixture,provider,role,true);
   expect(await connects(fixture)).toBe(true);
   roleClient=new pg.Client({connectionString:roleUrl.toString()});await roleClient.connect();
   await applyDatabasePassword(roleClient,rotated,provider,null);
   await roleClient.end();roleClient=undefined;
   expect(await connects(fixture)).toBe(false);expect(await connects(rotated)).toBe(true);
  }finally{
   await roleClient?.end().catch(()=>{});
   if(roleCreated){const drop=await owner.query("SELECT format('DROP ROLE %I',$1::text) AS sql",[role]);await owner.query(drop.rows[0].sql);}
   await owner.end().catch(()=>{});
  }
 });
});
