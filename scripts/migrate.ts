import pg from 'pg';
import { readFile, readdir } from 'node:fs/promises';
const dsn=process.env.MIGRATION_DATABASE_URL;
if(!dsn) throw new Error('MIGRATION_DATABASE_URL is required');
const client=new pg.Client({connectionString:dsn});
await client.connect();
try {
 await client.query("SELECT pg_advisory_lock(hashtext('civicbid-migrations'))");
 await client.query('CREATE TABLE IF NOT EXISTS civicbid_schema_migrations(version text PRIMARY KEY,applied_at timestamptz NOT NULL DEFAULT now())');
 for(const name of (await readdir(new URL('../migrations/',import.meta.url))).filter(x=>/^\d+.*\.sql$/.test(x)).sort()) {
  if((await client.query('SELECT 1 FROM civicbid_schema_migrations WHERE version=$1',[name])).rowCount) continue;
  await client.query('BEGIN');
  try { await client.query(await readFile(new URL('../migrations/'+name,import.meta.url),'utf8')); await client.query('INSERT INTO civicbid_schema_migrations(version) VALUES($1)',[name]); await client.query('COMMIT'); }
  catch(e){await client.query('ROLLBACK');throw e;}
  console.log('Applied',name);
 }
 const password=process.env.RUNTIME_DATABASE_PASSWORD;
 if(password) {
  if(password.length<16) throw new Error('runtime password must be at least16characters');
  const sql=await client.query("SELECT format('ALTER ROLE civicbid_app LOGIN PASSWORD %L',$1::text) AS sql",[password]);
  await client.query(sql.rows[0].sql);
 }
 const unsafe=await client.query("SELECT pg_has_role('civicbid_app',current_user,'MEMBER') AS member,(SELECT rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolinherit FROM pg_roles WHERE rolname='civicbid_app') AS unsafe");
 if(unsafe.rows[0].member||unsafe.rows[0].unsafe)throw new Error('runtime role isolation assertion failed');
 console.log('Runtime role isolated; migration complete');
} finally {
 await client.query("SELECT pg_advisory_unlock(hashtext('civicbid-migrations'))").catch(()=>{});
 await client.end();
}
