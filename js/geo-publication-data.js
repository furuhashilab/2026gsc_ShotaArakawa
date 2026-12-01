(function (root) {
  'use strict';
  // Only these fields are public; imported source attributes never leave the browser.
  function clean(feature) {
    root.GyodaGeoJSON.validateDraft({ type: 'FeatureCollection', features: [feature] });
    const { name, description, category, color } = feature.gyoda;
    const result = { type: 'Feature', id: feature.id, properties: {},
      geometry: { type: feature.geometry.type, coordinates: structuredClone(feature.geometry.coordinates) },
      gyoda: { name, description, category, color } };
    if (new TextEncoder().encode(JSON.stringify(result)).length > 250000) throw new Error('1件250KB以内にしてください。形状を簡略化してください。');
    return result;
  }
  function same(a, b) { return JSON.stringify(clean(a)) === JSON.stringify(clean(b)); }
  async function load(fetcher = root.fetch.bind(root)) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const { url, key } = root.GyodaPublicationData;
      const features = [];
      for (let offset = 0; offset <= 1000; offset += 200) {
        const response = await fetcher(`${url}/rest/v1/map_features_published?select=feature&order=id&limit=200&offset=${offset}`, {
          headers: { apikey: key }, cache: 'no-store', signal: controller.signal
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const rows = await response.json();
        if (!Array.isArray(rows)) throw new Error('公開データの形式が不正です。');
        features.push(...rows.map(row => clean(row.feature)));
        if (rows.length < 200) break;
      }
      const collection = { type: 'FeatureCollection', features };
      root.GyodaGeoJSON.validateDraft(collection);
      if (new TextEncoder().encode(JSON.stringify(collection)).length > root.GyodaGeoJSON.MAX_BYTES) throw new Error('公開データの容量上限を超えました。');
      return collection;
    } catch (error) {
      console.warn('追加データを取得できませんでした。既存スポットは表示します。', error.message);
      return { type: 'FeatureCollection', features: [] };
    } finally { clearTimeout(timer); }
  }
  root.GyodaGeoPublicationData = { clean, same, load };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.GyodaGeoPublicationData;
})(globalThis);
