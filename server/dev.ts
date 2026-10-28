import {createServer} from 'node:http';
import {readFile,stat} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
import {defaultService} from './service.js';
const port=Number(process.env.PORT??3001),root=resolve('dist');
const mime:Record<string,string>={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.json':'application/json'};
const server=createServer(async(req,res)=>{
 const path=new URL(req.url??'/','http://localhost').pathname;
 if(path.startsWith('/api/')){await defaultService.handle(req,res);return;}
 try{
  let file=resolve(root,'.'+decodeURIComponent(path));
  if(file!==root&&!file.startsWith(root+sep)){res.writeHead(403);res.end();return;}
  if(path==='/'||!(await stat(file).catch(()=>null))?.isFile())file=resolve(root,'index.html');
  const data=await readFile(file);res.setHeader('Content-Type',mime[extname(file)]??'application/octet-stream');res.end(data);
 }catch{res.statusCode=404;res.end('Not found');}
});
server.listen(port,'0.0.0.0',()=>console.log('CivicBid verification server listening on '+port));
for(const signal of ['SIGTERM','SIGINT'] as const)process.on(signal,()=>{server.close();defaultService.pool?.end().finally(()=>process.exit(0));});
