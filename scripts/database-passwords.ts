import {randomBytes,pbkdf2Sync,createHmac,createHash} from 'node:crypto';
import type pg from 'pg';

export type DatabaseProvider='postgres'|'neon';
export type MigrationConnection={provider:DatabaseProvider;config:pg.ClientConfig};
export function migrationConnection(dsn:string):MigrationConnection{
 let url:URL;
 try{url=new URL(dsn);}catch{throw new Error('Invalid migration database URL');}
 if(url.protocol!=='postgres:'&&url.protocol!=='postgresql:')throw new Error('Migration requires a PostgreSQL URL');
 const hostname=url.hostname.toLowerCase().replace(/\.$/,'');
 const provider:DatabaseProvider=hostname.length>'neon.tech'.length&&hostname.endsWith('.neon.tech')?'neon':'postgres';
 if(provider==='postgres')return {provider,config:{connectionString:dsn}};
 url.hostname=hostname;
 // Neon SQL password management accepts raw values, so verified TLS is mandatory.
 // Remove conflicting SSL options before selecting the driver's strict mode.
 for(const key of [...url.searchParams.keys()])if(key.toLowerCase().startsWith('ssl')||key.toLowerCase()==='uselibpqcompat')url.searchParams.delete(key);
 url.searchParams.set('sslmode','verify-full');
 return {provider,config:{connectionString:url.toString(),ssl:{rejectUnauthorized:true,servername:hostname}}};
}
export function assertProviderTransport(provider:DatabaseProvider,stream:unknown):void{
 if(provider!=='neon')return;
 const tls=stream as {encrypted?:boolean;authorized?:boolean}|undefined;
 if(tls?.encrypted!==true||tls.authorized!==true)throw new Error('Neon password provisioning requires verified TLS');
}
export function scramVerifier(secret:string):string{
 const salt=randomBytes(16),iterations=4096,salted=pbkdf2Sync(secret,salt,iterations,32,'sha256');
 const clientKey=createHmac('sha256',salted).update('Client Key').digest();
 const storedKey=createHash('sha256').update(clientKey).digest('base64');
 const serverKey=createHmac('sha256',salted).update('Server Key').digest('base64');
 return 'SCRAM-SHA-256$'+iterations+':'+salt.toString('base64')+'$'+storedKey+':'+serverKey;
}
export function databasePasswordValue(secret:string,provider:DatabaseProvider):string{
 // Official provider behavior: https://neon.com/docs/manage/roles#manage-roles-with-sql
 return provider==='neon'?secret:scramVerifier(secret);
}
export async function applyDatabasePassword(client:Pick<pg.Client,'query'>,password:string,provider:DatabaseProvider,role:string|null,login=false):Promise<void>{
 const value=databasePasswordValue(password,provider);
 const formatted=role===null
  ?await client.query("SELECT format('ALTER ROLE %I PASSWORD %L',current_user,$1::text) AS sql",[value])
  :await client.query(login
   ?"SELECT format('ALTER ROLE %I LOGIN PASSWORD %L',$1::text,$2::text) AS sql"
   :"SELECT format('ALTER ROLE %I PASSWORD %L',$1::text,$2::text) AS sql",[role,value]);
 // Neither the formatted statement nor the parameters are logged or returned.
 await client.query(formatted.rows[0].sql);
}
