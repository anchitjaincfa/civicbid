import {randomBytes,pbkdf2Sync,createHmac,createHash} from 'node:crypto';
import {checkServerIdentity,type PeerCertificate} from 'node:tls';
import type pg from 'pg';

export type DatabaseProvider='postgres'|'neon';
export type MigrationConnection={provider:DatabaseProvider;config:pg.ClientConfig;expectedHostname?:string};
export function migrationConnection(dsn:string):MigrationConnection{
 let url:URL;
 try{url=new URL(dsn);}catch{throw new Error('Invalid migration database URL');}
 if(url.protocol!=='postgres:'&&url.protocol!=='postgresql:')throw new Error('Migration requires a PostgreSQL URL');
 if(url.hostname.includes('%'))throw new Error('Encoded migration hostnames are not supported');
 const hostname=url.hostname.toLowerCase().replace(/\.$/,'');
 const provider:DatabaseProvider=hostname.length>'neon.tech'.length&&hostname.endsWith('.neon.tech')?'neon':'postgres';
 if(provider==='postgres')return {provider,config:{connectionString:dsn}};
 if(hostname.split('.')[0].endsWith('-pooler'))throw new Error('Migrations require a direct Neon endpoint');
 const allowed=new Set(['sslmode','channel_binding','application_name','connect_timeout','uselibpqcompat']);
 for(const key of url.searchParams.keys())if(!allowed.has(key))throw new Error('Unsupported Neon migration connection parameter');
 const port=url.port?Number(url.port):5432;
 if(!Number.isInteger(port)||port<1||port>65535)throw new Error('Invalid migration port');
 let user:string,password:string,database:string;
 try{user=decodeURIComponent(url.username);password=decodeURIComponent(url.password);database=decodeURIComponent(url.pathname.slice(1));}
 catch{throw new Error('Invalid migration URL encoding');}
 if([user,password,database].some(v=>v.includes('\u0000')))throw new Error('Invalid migration connection value');
 const seconds=url.searchParams.get('connect_timeout');
 if(seconds!==null&&(!/^\d+$/.test(seconds)||Number(seconds)<1||Number(seconds)>60))throw new Error('Invalid migration connection timeout');
 const binding=url.searchParams.get('channel_binding');
 if(binding!==null&&!['require','prefer','disable'].includes(binding))throw new Error('Invalid channel binding parameter');
 // No connectionString: pg cannot let URI query options override this pinned peer.
 return {provider,expectedHostname:hostname,config:{
  host:hostname,port,user,password,database,
  ssl:{rejectUnauthorized:true,servername:hostname},
  enableChannelBinding:binding!=='disable',
  connectionTimeoutMillis:seconds===null?15000:Number(seconds)*1000,
  ...(url.searchParams.has('application_name')?{application_name:url.searchParams.get('application_name')!}:{})
 }};
}
export function assertProviderTransport(provider:DatabaseProvider,stream:unknown,expectedHostname?:string):void{
 if(provider!=='neon')return;
 const tls=stream as {encrypted?:boolean;authorized?:boolean;getPeerCertificate?:()=>PeerCertificate}|undefined;
 try{
  if(!expectedHostname||tls?.encrypted!==true||tls.authorized!==true||typeof tls.getPeerCertificate!=='function')throw new Error();
  if(checkServerIdentity(expectedHostname,tls.getPeerCertificate())!==undefined)throw new Error();
 }catch{throw new Error('Neon password provisioning requires verified TLS for the classified hostname');}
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
 // Neither the formatted statement nor the parameters are application-logged or returned.
 await client.query(formatted.rows[0].sql);
}
