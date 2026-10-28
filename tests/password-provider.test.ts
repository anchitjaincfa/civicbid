import {describe,it,expect} from 'vitest';
import pg from 'pg';
import {randomUUID} from 'node:crypto';
import {migrationConnection,databasePasswordValue,applyDatabasePassword,assertProviderTransport} from '../scripts/database-passwords.js';

function localTestOwner(raw:string):string{
 let url:URL;try{url=new URL(raw);}catch{throw new Error('Invalid test owner URL');}
 if(!['postgres:','postgresql:'].includes(url.protocol)||!['127.0.0.1','localhost','postgres'].includes(url.hostname)||[...url.searchParams.keys()].length)throw new Error('Password tests require a local disposable PostgreSQL owner');
 return raw;
}
describe('database provider password policy',()=>{
 it('pins the effective Neon peer and forces certificate verification',()=>{
  const hostname='ep-example.us-east-1.aws.neon.tech';
  const plan=migrationConnection('postgresql://fixture:fixture-only@'+hostname+'/db?sslmode=disable&channel_binding=require');
  expect(plan.provider).toBe('neon');expect(plan.config.connectionString).toBeUndefined();
  const parsed=(new pg.Client(plan.config)) as unknown as {connectionParameters:{host:string;port:number;ssl:{rejectUnauthorized?:boolean;servername?:string}}};
  expect(parsed.connectionParameters.host).toBe(hostname);expect(parsed.connectionParameters.port).toBe(5432);
  expect(parsed.connectionParameters.ssl.rejectUnauthorized).toBe(true);expect(parsed.connectionParameters.ssl.servername).toBe(hostname);
  expect(plan.expectedHostname).toBe(hostname);
  for(const host of ['db.neon.tech.evil.example','evilneon.tech','neon.tech','localhost'])expect(migrationConnection('postgresql://fixture:fixture-only@'+host+'/db').provider).toBe('postgres');
 });
 it('rejects URI peer overrides, encoded hostnames, poolers and unsupported parameters',()=>{
  const base='postgresql://fixture:fixture-only@ep-example.us-east-1.aws.neon.tech/db';
  for(const query of ['host=evil.example','hostaddr=127.0.0.1','port=9999','user=other','password=other','dbname=other','options=other','sslrootcert=other'])expect(()=>migrationConnection(base+'?'+query)).toThrow();
  for(const host of ['ep-example%2eaws.neon.tech','ep-example%00.aws.neon.tech','ep-example-pooler.us-east-1.aws.neon.tech'])expect(()=>migrationConnection('postgresql://fixture:fixture-only@'+host+'/db')).toThrow();
  expect(()=>migrationConnection('not-a-database-url')).toThrow('Invalid migration database URL');
  expect(()=>migrationConnection('https://example.com/db')).toThrow('PostgreSQL URL');
 });
 it('checks the certificate against the classified peer even when TLS reports authorized',()=>{
  const hostname='ep-example.us-east-1.aws.neon.tech';
  const good={encrypted:true,authorized:true,getPeerCertificate:()=>({subjectaltname:'DNS:'+hostname})};
  const wrong={encrypted:true,authorized:true,getPeerCertificate:()=>({subjectaltname:'DNS:attacker.example'})};
  expect(()=>assertProviderTransport('neon',good,hostname)).not.toThrow();
  expect(()=>assertProviderTransport('neon',wrong,hostname)).toThrow('classified hostname');
  expect(()=>assertProviderTransport('neon',{...good,encrypted:false},hostname)).toThrow('verified TLS');
  expect(()=>assertProviderTransport('neon',{...good,authorized:false},hostname)).toThrow('verified TLS');
  expect(()=>assertProviderTransport('neon',undefined,hostname)).toThrow('verified TLS');
  expect(()=>assertProviderTransport('postgres',undefined)).not.toThrow();
 });
 it('uses the documented provider value and retains SCRAM elsewhere',()=>{
  const fixture='CivicBid-test-fixture-only';
  expect(databasePasswordValue(fixture,'neon')===fixture).toBe(true);
  const verifier=databasePasswordValue(fixture,'postgres');
  expect(verifier.startsWith('SCRAM-SHA-256$4096:')).toBe(true);expect(verifier.includes(fixture)).toBe(false);
 });
 it('never permits remote provider or query-routed test databases',()=>{
  expect(localTestOwner('postgresql://fixture:fixture-only@127.0.0.1/civicbid')).toBeTruthy();
  for(const dsn of ['postgresql://fixture:fixture-only@ep-example.aws.neon.tech/civicbid','postgresql://fixture:fixture-only@db.example/civicbid','postgresql://fixture:fixture-only@localhost/civicbid?host=ep-example.aws.neon.tech'])expect(()=>localTestOwner(dsn)).toThrow('local disposable');
 });
});

const ownerDsn=process.env.TEST_OWNER_DATABASE_URL;
describe.skipIf(!ownerDsn&&!process.env.CI)('real PostgreSQL password management branches',()=>{
 for(const provider of ['postgres','neon'] as const)it('authenticates named runtime and current-user rotation using '+provider+' payloads',async()=>{
  if(!ownerDsn)throw new Error('CI must supply TEST_OWNER_DATABASE_URL for a local disposable owner');
  const dsn=localTestOwner(ownerDsn);
  const owner=new pg.Client({connectionString:dsn}),role='civicbid_pw_'+randomUUID().replace(/-/g,'').slice(0,16),fixture='CivicBid-CI-only-'+randomUUID(),rotated='CivicBid-CI-next-'+randomUUID();
  const roleUrl=new URL(dsn);roleUrl.username=role;roleUrl.password=fixture;
  let roleCreated=false,roleClient:pg.Client|undefined;
  async function connects(password:string){const url=new URL(roleUrl);url.password=password;const c=new pg.Client({connectionString:url.toString()});try{await c.connect();await c.query('SELECT 1');return true;}catch{return false;}finally{await c.end().catch(()=>{});}}
  try{
   await owner.connect();
   const create=await owner.query("SELECT format('CREATE ROLE %I NOLOGIN NOINHERIT',$1::text) AS sql",[role]);await owner.query(create.rows[0].sql);roleCreated=true;
   // Explicit helper provider argument simulates Neon SQL using disposable PostgreSQL.
   // The production entrypoint has no override: its provider comes only from DSN hostname.
   await applyDatabasePassword(owner,fixture,provider,role,true);expect(await connects(fixture)).toBe(true);
   roleClient=new pg.Client({connectionString:roleUrl.toString()});await roleClient.connect();
   await applyDatabasePassword(roleClient,rotated,provider,null);await roleClient.end();roleClient=undefined;
   expect(await connects(fixture)).toBe(false);expect(await connects(rotated)).toBe(true);
  }finally{
   await roleClient?.end().catch(()=>{});
   if(roleCreated){const drop=await owner.query("SELECT format('DROP ROLE %I',$1::text) AS sql",[role]);await owner.query(drop.rows[0].sql);}
   await owner.end().catch(()=>{});
  }
 });
});
