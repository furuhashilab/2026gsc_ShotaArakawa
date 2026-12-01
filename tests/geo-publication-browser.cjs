const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(process.env.GYODA_ROOT || path.join(__dirname, '..'));
function mockServices() {
  const admin = { id: 'affc8719-3bac-49ce-b251-24106f2929f4', email: 'admin@example.test' };
  window.mock = { drafts: {}, published: {}, conflict: false, user: null };
  window.supabase = { createClient() { return {
    auth: {
      async signInWithPassword() { mock.user = admin; return {data:{user:admin}}; },
      async getUser() { return {data:{user:mock.user}}; },
      async signOut() { mock.user = null; return {}; }
    },
    from(table) {
      const rows = table === 'map_feature_drafts' ? mock.drafts : mock.published;
      let id;
      return {
        select() { return this; }, order() {return this;}, eq(key,value) { id=value; return this; },
        async range(start,end) { return {data:Object.values(rows).slice(start,end+1)}; },
        async single() { return {data:structuredClone(rows[id])}; },
        async maybeSingle() {return {data:structuredClone(rows[id] || null)};}
      };
    },
    async rpc(name,args) {
      const id = args.p_id || args.p_feature.id;
      const row = mock.drafts[id];
      if (!mock.user || mock.conflict || args.p_revision !== (row?.revision || 0)) return {error:{message:'Draft changed'}};
      if (name === 'save_map_feature') mock.drafts[id] = {id,feature:structuredClone(args.p_feature),revision:(row?.revision || 0)+1};
      else {
        if (args.p_publish) mock.published[id] = {id,feature:structuredClone(row.feature)};
        else delete mock.published[id];
        row.revision++;
      }
      return {data:structuredClone(mock.drafts[id])};
    }
  }; } };
  window.maplibregl = { NavigationControl: class {}, Map: class {
    addControl() {} on(event,fn) { if(event==='load') setTimeout(fn,20); }
    addSource() {} addLayer() {} getSource() { return {setData(){}}; }
    fitBounds() {} resize() {} queryRenderedFeatures() {return [];}
  } };
}
(async()=>{
  const browser = await chromium.launch({headless:true, executablePath:process.env.CHROME_PATH});
  try {
    for (const width of [1440,390]) {
      const page = await browser.newPage({viewport:{width,height:900}});
      const errors=[];page.on('pageerror',e=>errors.push(e.message));
      await page.addInitScript(mockServices);
      await page.route('**/*',async route=>{
        const url = new URL(route.request().url());
        if(url.hostname!=='localhost') return route.fulfill({status:200,body:'',contentType:'text/javascript'});
        const file = path.join(root,decodeURIComponent(url.pathname));
        if(!file.startsWith(root+path.sep)||!fs.existsSync(file))return route.fulfill({status:404,body:''});
        return route.fulfill({body:fs.readFileSync(file),contentType:{'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json'}[path.extname(file)]||'application/octet-stream'});
      });
      page.on('dialog',dialog=>dialog.accept());
      await page.goto('http://localhost/geojson.html');
      await page.locator('#geo-cloud-email').fill('admin@example.test');
      await page.locator('#geo-cloud-password').fill('test-only');
      await page.locator('#geo-cloud-signin').click();
      await page.locator('#geo-cloud-account').waitFor({state:'visible'});
      await page.locator('#geo-file').setInputFiles({name:'test.geojson',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({type:'Feature',properties:{name:'テストの場所',description:'公開する説明',privateName:'must not leak'},geometry:{type:'Polygon',coordinates:[[[139,36],[140,36],[140,37],[139,36]]]}}))});
      await page.locator('#geo-add').click();
      await page.locator('#geo-cloud-save').click();
      await page.waitForFunction(()=>document.querySelector('#geo-cloud-status').textContent.includes('オンライン保存しました'));
      assert.equal(await page.evaluate(()=>Object.keys(mock.published).length),0);
      assert.equal(await page.evaluate(()=>JSON.stringify(mock.drafts).includes('must not leak')),false);
      await page.locator('#geo-edit-desc').fill('未保存の変更');
      await page.locator('#geo-cloud-review').click();
      assert.equal(await page.locator('#geo-review').isVisible(),false);
      await page.locator('#geo-cloud-save').click();
      await page.waitForFunction(()=>document.querySelector('#geo-cloud-status').textContent.includes('オンライン保存しました'));
      await page.locator('#geo-cloud-review').click();
      await page.locator('#geo-review').waitFor({state:'visible'});
      const rect = await page.locator('#geo-review').boundingBox();
      assert.ok(rect.x>=0&&rect.x+rect.width<=width);
      await page.evaluate(()=>mock.conflict=true);
      await page.locator('#geo-review-confirm').click();
      await page.waitForFunction(()=>document.querySelector('#geo-review-status').textContent.includes('Draft changed'));
      assert.equal(await page.evaluate(()=>Object.keys(mock.published).length),0);
      await page.evaluate(()=>mock.conflict=false);
      await page.locator('#geo-review-confirm').click();
      await page.locator('#geo-review').waitFor({state:'hidden'});
      assert.equal(await page.evaluate(()=>Object.keys(mock.published).length),1);
      await page.locator('#geo-cloud-load').click();
      await page.waitForFunction(()=>document.querySelector('#geo-cloud-status').textContent.includes('読み込みました'));
      await page.locator('#geo-cloud-unpublish').click();
      await page.waitForFunction(()=>document.querySelector('#geo-cloud-status').textContent.includes('公開を取り消しました'));
      assert.equal(await page.evaluate(()=>Object.keys(mock.published).length),0);
      assert.equal(await page.evaluate(()=>Object.keys(mock.drafts).length),1);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
      if(process.env.ARTIFACT_DIR) await page.screenshot({path:path.join(process.env.ARTIFACT_DIR,`geo-publication-${width}.png`),fullPage:true});
      assert.deepEqual(errors,[]);
      console.log(`${width}: save, review, conflict, publish, reload, unpublish, no overflow PASS`);
      await page.close();
    }
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
