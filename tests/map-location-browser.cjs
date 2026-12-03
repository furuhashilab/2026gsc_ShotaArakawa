const {chromium}=require('playwright');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(process.env.GYODA_ROOT || path.join(__dirname,'..'));
const assets=process.env.MAPLIBRE_TEST_ASSETS_DIR;
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH || undefined,args:['--enable-webgl','--use-gl=angle','--use-angle=swiftshader']});
 try {
  for(const width of [1440,390]) {
   const page=await browser.newPage({viewport:{width,height:900}}), errors=[];
   page.on('pageerror',e=>errors.push(e.message));
   await page.addInitScript(()=>{
    window.geoTest={calls:0,cleared:0,code:0};
    Object.defineProperty(navigator,'permissions',{value:{query:async()=>({state:'granted',addEventListener(){}})}});
    Object.defineProperty(navigator,'geolocation',{value:{
      watchPosition(success,error){geoTest.calls++;setTimeout(()=>geoTest.code?error({code:geoTest.code}):success({coords:{longitude:139.48,latitude:36.13,accuracy:20},timestamp:Date.now()}),100);return 1;},
      getCurrentPosition(success,error){return this.watchPosition(success,error);},
      clearWatch(){geoTest.cleared++;}
    }});
   });
   await page.route('**/*',async route=>{
    const u=new URL(route.request().url());
    if(u.hostname==='unpkg.com') {
      if(!assets) return route.continue();
      return route.fulfill({body:fs.readFileSync(path.join(assets,u.pathname.endsWith('.css')?'maplibre-gl.css':'maplibre-gl.js')),contentType:u.pathname.endsWith('.css')?'text/css':'text/javascript'});
    }
    if(u.pathname.includes('/rest/v1/'))return route.fulfill({body:'[]',contentType:'application/json'});
    if(u.hostname!=='localhost')return route.fulfill({body:'',contentType:'text/css'});
    if(u.pathname.endsWith('gyoda-style.json'))return route.fulfill({contentType:'application/json',body:JSON.stringify({version:8,sources:{},layers:[{id:'background',type:'background',paint:{'background-color':'#dce4dc'}}]})});
    const file=path.join(root,decodeURIComponent(u.pathname));
    if(!file.startsWith(root+path.sep)||!fs.existsSync(file))return route.fulfill({status:404,body:''});
    let body=fs.readFileSync(file);
    if(u.pathname==='/main.js')body=body.toString().replace('GyodaMapLocation.mount(map,','window.testMap = map;\nGyodaMapLocation.mount(map,');
    return route.fulfill({body,contentType:{'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css','.json':'application/json','.geojson':'application/json','.svg':'image/svg+xml'}[path.extname(file)]||'application/octet-stream'});
   });
   await page.goto('http://localhost/index.html');
   await page.getByRole('button',{name:'マップを見る',exact:true}).click();
   await page.waitForFunction(()=>window.testMap?.loaded());
   assert.equal(await page.evaluate(()=>geoTest.calls),0);
   const button=page.locator('.maplibregl-ctrl-geolocate');
   await button.click();
   await page.locator('.maplibregl-user-location-dot').waitFor({state:'visible'});
   assert.ok(await page.evaluate(()=>geoTest.calls)>0);
   const box=await button.boundingBox();assert.ok(box.width>=44&&box.height>=44);
   assert.equal(await button.evaluate(el=>{const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));}),true);
   if(process.env.ARTIFACT_DIR) await page.screenshot({path:path.join(process.env.ARTIFACT_DIR,`gps-${width}.png`)});
   await button.click();
   assert.ok(await page.evaluate(()=>geoTest.cleared)>0);
   await page.evaluate(()=>geoTest.code=3);
   await button.click();
   await page.waitForFunction(()=>document.querySelector('.map-location-status').textContent.includes('時間がかかっています'));
   await button.click();
   await page.evaluate(()=>geoTest.code=1);
   await button.click();
   await page.waitForFunction(()=>document.querySelector('.map-location-status').textContent.includes('許可されていません'));
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
   assert.deepEqual(errors,[]);
   console.log(width+': no automatic request; locate/stop/timeout/denial; touch target PASS');
   await page.close();
  }
 } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
