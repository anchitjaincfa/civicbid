import pg from 'pg';
const dsn=process.env.APP_DATABASE_URL??process.env.RUNTIME_DATABASE_URL;
if(!dsn)throw new Error('Runtime database connection required');
const client=new pg.Client({connectionString:dsn});
try{
 await client.connect();
 const result=await client.query('SELECT public.purge_expired_workspaces() AS purged');
 console.log(JSON.stringify({purged:result.rows[0].purged}));
}catch{console.error('Cleanup failed; database details withheld');process.exitCode=1;}
finally{await client.end().catch(()=>{});}
