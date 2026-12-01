const test = require('node:test');
const assert = require('node:assert/strict');
require('../js/geojson-data.js');
require('../js/publication-data.js');
const api = require('../js/geo-publication-data.js');
const feature = (id = 'geo-test') => ({ type: 'Feature', id, properties: { privateName: 'DO NOT SEND' },
  geometry: { type: 'Point', coordinates: [139.47, 36.13] },
  gyoda: { name: 'テスト', description: '説明', category: 'other', color: '#54917f', sourceGyoda: { secret: true } } });
test('only explicitly public fields leave the browser', () => {
  const source = feature(), clean = api.clean(source);
  assert.deepEqual(clean.properties, {});
  assert.equal(clean.gyoda.sourceGyoda, undefined);
  assert.equal(source.properties.privateName, 'DO NOT SEND');
  assert.deepEqual(clean.geometry, source.geometry);
});
test('invalid shape, empty name and oversized data fail before saving', () => {
  const f = feature(); f.geometry.coordinates = [999, 36]; assert.throws(() => api.clean(f));
  const g = feature(); g.gyoda.name = ''; assert.throws(() => api.clean(g));
  const h = feature(); h.geometry = { type: 'MultiPoint', coordinates: Array(20000).fill([139.123456789,36.123456789]) }; assert.throws(() => api.clean(h), /250KB/);
});
test('point line polygon and their multi forms survive cleaning', () => {
  const p = [139,36], q = [140,36], r = [140,37], ring = [p,q,r,p];
  for (const [type,coordinates] of Object.entries({ Point:p, MultiPoint:[p,q], LineString:[p,q], MultiLineString:[[p,q]], Polygon:[ring], MultiPolygon:[[ring]] })) {
    const f = feature(); f.geometry = { type,coordinates }; assert.deepEqual(api.clean(f).geometry,f.geometry);
  }
});
test('published loader paginates and validates IDs', async () => {
  let calls = 0;
  const collection = await api.load(async url => {
    calls++; const offset = Number(new URL(url).searchParams.get('offset'));
    return { ok: true, json: async () => Array.from({length:offset===0?200:1},(_,i)=>({feature:api.clean(feature(`geo-${offset+i}`))})) };
  });
  assert.equal(calls,2); assert.equal(collection.features.length,201);
});
test('missing migration and duplicate public IDs fall back without breaking map', async () => {
  assert.equal((await api.load(async()=>({ok:false,status:404}))).features.length,0);
  assert.equal((await api.load(async()=>({ok:true,json:async()=>[{feature:feature()},{feature:feature()}]}))).features.length,0);
});
test('comparison detects changes but ignores private source attributes', () => {
  const a = feature(), b = feature(); b.properties.privateName = 'different'; assert.equal(api.same(a,b),true);
  b.gyoda.description = 'changed'; assert.equal(api.same(a,b),false);
});
