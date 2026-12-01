(function () {
  'use strict';
  const adminId = 'affc8719-3bac-49ce-b251-24106f2929f4';
  function mount({ getSelected, applyFeature, setLocked }) {
    const $ = id => document.getElementById(id);
    const api = GyodaGeoPublicationData;
    let client, user, busy = false, review = null;
    const loaded = new Map();
    const message = text => {
      $('geo-cloud-status').textContent = text;
      if ($('geo-review').open) $('geo-review-status').textContent = text;
    };
    function render() {
      $('geo-cloud-login').hidden = Boolean(user);
      $('geo-cloud-account').hidden = !user;
      $('geo-cloud-email-label').textContent = user?.email || '';
      for (const button of document.querySelectorAll('[data-geo-cloud-action]')) button.disabled = busy || !user;
      $('geo-cloud-signin').disabled = busy;
    }
    async function run(action) {
      if (busy) return;
      busy = true; setLocked(true); render();
      try { await action(); }
      catch (error) { message(`操作できませんでした。${error.message || '接続を確認してください。'}（初回は設定SQL 10の実行が必要です）`); }
      finally { busy = false; setLocked(false); render(); }
    }
    async function requireAdmin() {
      if (!client) throw new Error('管理者ログインが必要です。');
      const result = await client.auth.getUser();
      if (result.error || result.data.user?.id !== adminId) {
        user = null;
        throw new Error('管理者として再ログインしてください。');
      }
    }
    async function list() {
      const rows = [];
      for (let offset = 0; offset <= 1000; offset += 200) {
        const result = await client.from('map_feature_drafts').select('id,feature,revision').order('id').range(offset, offset + 199);
        if (result.error) throw result.error;
        rows.push(...result.data);
        if (result.data.length < 200) break;
      }
      $('geo-cloud-list').replaceChildren(...rows.map(row => {
        const option = document.createElement('option'); option.value = row.id;
        option.textContent = api.clean(row.feature).gyoda.name; return option;
      }));
    }
    $('geo-cloud-login').addEventListener('submit', event => {
      event.preventDefault();
      run(async () => {
        try {
          if (!window.supabase) {
            await new Promise((resolve, reject) => {
              const script = document.createElement('script');
              const timer = setTimeout(() => { script.remove(); reject(new Error('ログイン用ライブラリの取得がタイムアウトしました。')); }, 15000);
              script.src = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.57.4/dist/umd/supabase.js';
              script.onload = () => { clearTimeout(timer); resolve(); };
              script.onerror = () => { clearTimeout(timer); script.remove(); reject(new Error('ログイン用ライブラリを取得できません。')); };
              document.head.appendChild(script);
            });
          }
          client ??= window.supabase.createClient(GyodaPublicationData.url, GyodaPublicationData.key, {
            auth: { persistSession: false, detectSessionInUrl: false, autoRefreshToken: true }
          });
          const result = await client.auth.signInWithPassword({ email: $('geo-cloud-email').value.trim(), password: $('geo-cloud-password').value });
          if (result.error) throw new Error('メールアドレスとパスワードを確認してください。');
          if (result.data.user?.id !== adminId) {
            await client.auth.signOut({ scope: 'local' });
            throw new Error('管理者権限がありません。');
          }
          user = result.data.user; loaded.clear();
          await list(); message('ログインしました。新規データを保存するか、オンライン下書きを選んで読み込んでください。');
        } finally { $('geo-cloud-password').value = ''; }
      });
    });
    $('geo-cloud-signout').addEventListener('click', () => run(async () => {
      const result = await client.auth.signOut({ scope: 'local' });
      if (result.error) throw result.error;
      user = null; loaded.clear(); message('ログアウトしました。');
    }));
    $('geo-cloud-refresh').addEventListener('click', () => run(async () => { await requireAdmin(); await list(); message('一覧を更新しました。'); }));
    $('geo-cloud-load').addEventListener('click', () => run(async () => {
      await requireAdmin();
      const id = $('geo-cloud-list').value;
      if (!id) throw new Error('オンライン下書きを選んでください。');
      const result = await client.from('map_feature_drafts').select('id,feature,revision').eq('id', id).single();
      if (result.error) throw result.error;
      const feature = api.clean(result.data.feature);
      if (!confirm(`「${feature.gyoda.name}」を読み込みます。同じIDの編集中データがある場合は置き換えますか？`)) return;
      applyFeature(feature);
      loaded.set(id, result.data);
      message('オンライン下書きを読み込みました。公開内容は変更していません。');
    }));
    $('geo-cloud-save').addEventListener('click', () => run(async () => {
      await requireAdmin();
      const feature = api.clean(getSelected());
      const revision = loaded.get(feature.id)?.revision || 0;
      const result = await client.rpc('save_map_feature', { p_feature: feature, p_revision: revision });
      if (result.error) throw new Error('保存できません。既存データはオンライン下書きを読み込み直してください。' + result.error.message);
      loaded.set(feature.id, result.data);
      await list(); message(`「${feature.gyoda.name}」をオンライン保存しました。まだ公開されていません。`);
    }));
    $('geo-cloud-review').addEventListener('click', () => run(async () => {
      await requireAdmin();
      const feature = api.clean(getSelected());
      const saved = loaded.get(feature.id);
      if (!saved || !api.same(feature, saved.feature)) throw new Error('選択中の最新内容をオンライン保存してから確認してください。');
      const result = await client.from('map_features_published').select('feature').eq('id', feature.id).maybeSingle();
      if (result.error) throw result.error;
      review = { feature, revision: saved.revision };
      $('geo-review-status').textContent = '';
      $('geo-review-title').textContent = result.data ? '公開内容を更新' : '新しいデータを公開';
      $('geo-review-name').textContent = feature.gyoda.name;
      $('geo-review-description').textContent = feature.gyoda.description || '（説明なし）';
      $('geo-review-meta').textContent = `${GyodaGeoJSON.categories[feature.gyoda.category]}・${feature.gyoda.color}・座標 ${GyodaGeoJSON.normalize(feature).positionCount}点`;
      $('geo-review-before').textContent = result.data ? `現在の公開内容：${result.data.feature.gyoda.name}\n${result.data.feature.gyoda.description}` : '現在は未公開です。';
      $('geo-review').showModal();
    }));
    $('geo-review-cancel').addEventListener('click', () => $('geo-review').close());
    $('geo-review').addEventListener('close', () => { review = null; });
    $('geo-review-confirm').addEventListener('click', () => run(async () => {
      if (!review) return;
      const snapshot = structuredClone(review);
      await requireAdmin();
      if (!api.same(getSelected(), snapshot.feature)) throw new Error('編集内容が変わりました。保存してから確認し直してください。');
      const result = await client.rpc('publish_map_feature', { p_id: snapshot.feature.id, p_revision: snapshot.revision, p_publish: true });
      if (result.error) throw result.error;
      loaded.set(snapshot.feature.id, result.data);
      $('geo-review').close(); message(`「${snapshot.feature.gyoda.name}」を公開しました。マップを再読み込みすると表示されます。`);
    }));
    $('geo-cloud-unpublish').addEventListener('click', () => run(async () => {
      await requireAdmin();
      const feature = api.clean(getSelected()), saved = loaded.get(feature.id);
      if (!saved) throw new Error('オンライン下書きを読み込んでください。');
      if (!confirm(`「${feature.gyoda.name}」を公開マップから取り下げますか？オンライン下書きは残ります。`)) return;
      const result = await client.rpc('publish_map_feature', { p_id: feature.id, p_revision: saved.revision, p_publish: false });
      if (result.error) throw result.error;
      loaded.set(feature.id, result.data); message('公開を取り消しました。下書きは残っています。');
    }));
    render();
  }
  window.GyodaGeoPublication = { mount };
})();
