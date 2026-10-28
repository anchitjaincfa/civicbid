import pg from 'pg';
import { createHash } from 'node:crypto';
if(!process.env.MIGRATION_DATABASE_URL) throw new Error('owner maintenance DSN required');
const client=new pg.Client({connectionString:process.env.MIGRATION_DATABASE_URL});
await client.connect();
try {
 const who=await client.query('SELECT session_user');
 if(who.rows[0].session_user==='civicbid_app')throw new Error('runtime cannot purge');
 await client.query('BEGIN');
 await client.query("SELECT pg_advisory_xact_lock(hashtext('civicbid-purge'))");
 const expired=await client.query('SELECT id FROM workspaces WHERE expires_at <= now() FOR UPDATE');
 for(const {id} of expired.rows){
  await client.query('INSERT INTO purge_tombstones(workspace_hash,purged_at) VALUES($1,now()) ON CONFLICT DO NOTHING',[createHash('sha256').update(id).digest('hex')]);
  await client.query('DELETE FROM workspaces WHERE id=$1',[id]);
 }
 await client.query("DELETE FROM request_buckets WHERE window_start < now()-interval '48 hours'");
 await client.query('COMMIT');
 console.log(JSON.stringify({purged:expired.rowCount}));
} catch(e){await client.query('ROLLBACK');throw e;} finally {await client.end();}
