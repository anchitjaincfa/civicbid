import {defineConfig,devices} from '@playwright/test';
const baseURL=process.env.PRODUCTION_BASE_URL;
if(!baseURL||!/^https:\/\/[a-z0-9-]+\.vercel\.app\/?$/.test(baseURL))throw new Error('Exact production HTTPS Vercel URL required');
export default defineConfig({testDir:'./e2e-production',workers:1,fullyParallel:false,timeout:60000,expect:{timeout:15000},reporter:[['list'],['html',{open:'never'}]],use:{baseURL,screenshot:'only-on-failure',trace:'off'},projects:[{name:'live-desktop',use:{...devices['Desktop Chrome'],viewport:{width:1440,height:1000}}},{name:'live-mobile',use:{...devices['iPhone 13'],viewport:{width:390,height:844}}}]});
