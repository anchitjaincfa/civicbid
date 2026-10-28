import {test,expect,type Page} from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {createHash} from 'node:crypto';
import {canonicalJson} from '../shared/domain.js';
import type {Artifact} from '../shared/model.js';
async function nav(page:Page,name:string){const navName=new RegExp('^'+name+'(?:\\s+\\d+)?await expect(page.getByRole('button',{name:'New bid',exact:true})).toBeVisible();if(!await page.getByRole('button',{name:navName}).filter({visible:true}).count())await page.getByRole('button',{name:'Open navigation'}).click();await page.getByRole('button',{name:navName}).filter({visible:true}).first().click();}
test('deployed desk, CSP and mobile layout render correctly',async({page},info)=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error'&&/content.security.policy|refused to (load|execute|apply)/i.test(m.text()))errors.push(m.text());});
 const response=await page.goto('/');expect(response?.status()).toBe(200);expect(response?.headers()['content-security-policy']).toContain("script-src 'self'");
 await expect(page.getByRole('heading',{name:'Your bid desk, in order.'})).toBeVisible();
 await page.screenshot({path:info.outputPath('live-today.png'),fullPage:true});
 const axe=await new AxeBuilder({page}).analyze();expect(axe.violations.filter(v=>['serious','critical'].includes(v.impact||''))).toEqual([]);
 for(const name of ['Pipeline','Company & evidence','Informal lists','Activity','Settings','Discover']){await nav(page,name);await expect(page.getByRole('heading',{name,exact:true})).toBeVisible();}
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
 expect(errors).toEqual([]);
});
test('deployed sample packet is computed in-browser and remains sample',async({page},info)=>{
 await page.goto('/');await nav(page,'Pipeline');
 await page.getByRole('button',{name:/Community center restroom renewal/}).first().click();
 await page.getByRole('navigation',{name:'Bid workspace sections'}).getByRole('button',{name:'Package',exact:true}).click();
 await expect(page.getByRole('button',{name:'Approve exact packet',exact:true})).toBeDisabled();
 const pending=page.waitForEvent('download');await page.getByRole('button',{name:'Download packet',exact:true}).first().click();
 const stream=await(await pending).createReadStream();if(!stream)throw new Error('No packet stream');const chunks:Buffer[]=[];for await(const x of stream)chunks.push(Buffer.from(x));const packet=JSON.parse(Buffer.concat(chunks).toString('utf8'));
 const files=packet.artifacts.sort((a:Artifact,b:Artifact)=>a.path<b.path?-1:1).map((a:Artifact)=>({path:a.path,sha256:createHash('sha256').update(a.content).digest('hex'),bytes:Buffer.byteLength(a.content)}));
 expect(packet.manifest).toEqual(files);expect(packet.hash).toBe(createHash('sha256').update(canonicalJson({canonicalVersion:'v1',algorithm:'SHA-256',files})).digest('hex'));
 expect(packet.mode).toBe('draft');expect(packet.artifacts.find((a:Artifact)=>a.path==='packet.json').content).toContain('SAMPLE');
 await page.screenshot({path:info.outputPath('live-package.png'),fullPage:true});
});
);await expect(page.getByRole('button',{name:'New bid',exact:true})).toBeVisible();if(!await page.getByRole('button',{name:navName}).filter({visible:true}).count())await page.getByRole('button',{name:'Open navigation'}).click();await page.getByRole('button',{name:navName}).filter({visible:true}).first().click();}
test('deployed desk, CSP and mobile layout render correctly',async({page},info)=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error'&&/content.security.policy|refused to (load|execute|apply)/i.test(m.text()))errors.push(m.text());});
 const response=await page.goto('/');expect(response?.status()).toBe(200);expect(response?.headers()['content-security-policy']).toContain("script-src 'self'");
 await expect(page.getByRole('heading',{name:'Your bid desk, in order.'})).toBeVisible();
 await page.screenshot({path:info.outputPath('live-today.png'),fullPage:true});
 const axe=await new AxeBuilder({page}).analyze();expect(axe.violations.filter(v=>['serious','critical'].includes(v.impact||''))).toEqual([]);
 for(const name of ['Pipeline','Company & evidence','Informal lists','Activity','Settings','Discover']){await nav(page,name);await expect(page.getByRole('heading',{name,exact:true})).toBeVisible();}
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
 expect(errors).toEqual([]);
});
test('deployed sample packet is computed in-browser and remains sample',async({page},info)=>{
 await page.goto('/');await nav(page,'Pipeline');
 await page.getByRole('button',{name:/Community center restroom renewal/}).first().click();
 await page.getByRole('navigation',{name:'Bid workspace sections'}).getByRole('button',{name:'Package',exact:true}).click();
 await expect(page.getByRole('button',{name:'Approve exact packet',exact:true})).toBeDisabled();
 const pending=page.waitForEvent('download');await page.getByRole('button',{name:'Download packet',exact:true}).first().click();
 const stream=await(await pending).createReadStream();if(!stream)throw new Error('No packet stream');const chunks:Buffer[]=[];for await(const x of stream)chunks.push(Buffer.from(x));const packet=JSON.parse(Buffer.concat(chunks).toString('utf8'));
 const files=packet.artifacts.sort((a:Artifact,b:Artifact)=>a.path<b.path?-1:1).map((a:Artifact)=>({path:a.path,sha256:createHash('sha256').update(a.content).digest('hex'),bytes:Buffer.byteLength(a.content)}));
 expect(packet.manifest).toEqual(files);expect(packet.hash).toBe(createHash('sha256').update(canonicalJson({canonicalVersion:'v1',algorithm:'SHA-256',files})).digest('hex'));
 expect(packet.mode).toBe('draft');expect(packet.artifacts.find((a:Artifact)=>a.path==='packet.json').content).toContain('SAMPLE');
 await page.screenshot({path:info.outputPath('live-package.png'),fullPage:true});
});
