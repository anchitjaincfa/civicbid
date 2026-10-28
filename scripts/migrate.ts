import pg from 'pg';
import {randomBytes,pbkdf2Sync,createHmac,createHash} from 'node:crypto';
import {readFile,readdir} from 'node:fs/promises';
const dsn=process.env.MIGRATION_DATABASE_URL;
const password=process.env.RUNTIME_DATABASE_PASSWORD;
if(!password||!/^[\x21-\x7e]{16,200}$/.test(password))throw new Error('RUNTIME_DATABASE_PASSWORD must be16-200printable ASCII characters');
if(!dsn)throw new Error('MIGRATION_DATABASE_URL is required');
function scramVerifier(secret:string){
 const salt=randomBytes(16),iterations=4096,salted=pbkdf2Sync(secret,salt,iterations,32,'sha256');
 const clientKey=createHmac('sha256',salted).update('Client Key').digest();
 const storedKey=createHash('sha256').update(clientKey).digest('base64');
 const serverKey=createHmac('sha256',salted).update('Server Key').digest('base64');
 return 'SCRAM-SHA-256$'+iterations+':'+salt.toString('base64')+'$'+storedKey+':'+serverKey;
}
const client=new pg.Client({connectionString:dsn});
try{
 await client.connect();
 await client.query("SELECT pg_advisory_lock(hashtext('civicbid-migrations'))");
 const ledger=await client.query("SELECT to_regclass('public.civicbid_schema_migrations') IS NOT NULL AS present");
 const existing=ledger.rows[0].present?await client.query('SELECT count(*)::int AS n FROM civicbid_schema_migrations'):{rows:[{n:0}]};
 console.log(JSON.stringify({existingMigrationLedgerRows:existing.rows[0].n}));
 await client.query('CREATE TABLE IF NOT EXISTS civicbid_schema_migrations(version text PRIMARY KEY,checksum text,applied_at timestamptz NOT NULL DEFAULT now())');
 await client.query('ALTER TABLE civicbid_schema_migrations ADD COLUMN IF NOT EXISTS checksum text');
 for(const name of (await readdir(new URL('../migrations/',import.meta.url))).filter(x=>/^\d+.*\.sql$/.test(x)).sort()){
  const contents=await readFile(new URL('../migrations/'+name,import.meta.url),'utf8'),checksum=createHash('sha256').update(contents).digest('hex');
  const applied=await client.query('SELECT checksum FROM civicbid_schema_migrations WHERE version=$1',[name]);
  if(applied.rowCount){if(applied.rows[0].checksum!==checksum){console.error(JSON.stringify({migrationChecksumMismatch:true,version:name}));throw new Error('Applied migration changed; add a forward migration');}continue;}
  await client.query('BEGIN');
  try{
   await client.query(contents);
   await client.query('INSERT INTO civicbid_schema_migrations(version,checksum) VALUES($1,$2)',[name,checksum]);
   await client.query('COMMIT');
  }catch(e){await client.query('ROLLBACK');throw e;}
  console.log('Applied',name);
 }
 await client.query('BEGIN');
 try{
  const unsafe=await client.query("SELECT pg_has_role('civicbid_app',current_user,'MEMBER') AS member,(SELECT rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolinherit FROM pg_roles WHERE rolname='civicbid_app') AS unsafe,(SELECT count(*) FROM pg_auth_members WHERE member='civicbid_app'::regrole) AS memberships");
  if(unsafe.rows[0].member||unsafe.rows[0].unsafe||Number(unsafe.rows[0].memberships)!==0)throw new Error('runtime role isolation assertion failed');
  const verifier=scramVerifier(password);
  const sql=await client.query("SELECT format('ALTER ROLE civicbid_app LOGIN PASSWORD %L',$1::text) AS sql",[verifier]);
  await client.query(sql.rows[0].sql);
  await client.query('COMMIT');
 }catch(e){await client.query('ROLLBACK');throw e;}
 const rotate=process.env.ROTATE_MIGRATION_OWNER_ON_SUCCESS==='1';
 if(rotate){
  const rotatedVerifier=scramVerifier(randomBytes(32).toString('base64url'));
  const rotateSql=await client.query("SELECT format('ALTER ROLE %I PASSWORD %L',current_user,$1::text) AS sql",[rotatedVerifier]);
  await client.query(rotateSql.rows[0].sql);
 }
 console.log(JSON.stringify({runtimeRoleIsolated:true,migrationComplete:true,migrationOwnerRotated:rotate}));
}catch(e){
 const code=(e as {code?:unknown}).code;console.error(JSON.stringify({migrationFailed:true,sqlState:typeof code==='string'&&/^[A-Z0-9]{5}$/.test(code)?code:'withheld'}));process.exitCode=1;
}finally{
 await client.query("SELECT pg_advisory_unlock(hashtext('civicbid-migrations'))").catch(()=>{});
 await client.end().catch(()=>{});
}
