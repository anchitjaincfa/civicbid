import {defineConfig,devices} from '@playwright/test';
export default defineConfig({
 testDir:'./e2e',fullyParallel:false,workers:1,timeout:90000,expect:{timeout:12000},
 reporter:[['list'],['html',{open:'never'}]],use:{baseURL:'http://127.0.0.1:3001',trace:'retain-on-failure',screenshot:'only-on-failure'},
 webServer:{command:'npm run test:serve',url:'http://127.0.0.1:3001',reuseExistingServer:false,timeout:30000},
 projects:[{name:'desktop-chromium',use:{...devices['Desktop Chrome'],viewport:{width:1440,height:1000}}},
 {name:'mobile-webkit',use:{...devices['iPhone 13'],viewport:{width:390,height:844}}}]
});
