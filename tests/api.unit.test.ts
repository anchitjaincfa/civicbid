import {it,expect} from 'vitest';
import {createServer} from 'node:http';
import type {AddressInfo} from 'node:net';
import type pg from 'pg';
import {ApiService} from '../server/service.js';
import {probeRuntime} from '../server/db.js';
it('fails the active authority tripwire when forbidden operations succeed and caches health probes',async()=>{
 let queries=0;
 const db={query:async(sql:string)=>{queries++;if(sql.startsWith('SELECT session_user'))return {rows:[{session_user:'civicbid_app',current_user:'civicbid_app',rolsuper:false,rolcreaterole:false,rolcreatedb:false,rolinherit:false,rolbypassrls:false}]};if(sql.includes('AS member'))return {rows:[{member:false}]};if(sql.includes('pg_auth_members'))return {rows:[{n:0}]};return {rows:[]};},release:()=>{}};
 const probe=await probeRuntime(db as unknown as pg.PoolClient);expect(probe.attempted).toBe(2);expect(probe.restricted).toBe(false);
 const pool={connect:async()=>db} as unknown as pg.Pool;
 const service=new ApiService(pool,{}),server=createServer((req,res)=>{void service.handle(req,res);});
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{
  const base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
  const r=await fetch(base+'/api/index?action=health');expect(r.status).toBe(503);expect((await r.json()).runtimeRestricted).toBe(false);
  const previous=queries;await fetch(base+'/api/index?action=health');expect(queries).toBe(previous);
 }finally{await new Promise<void>(resolve=>server.close(()=>resolve()));}
});
