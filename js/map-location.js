(function (root) {
  'use strict';
  function mount(map, beforeLocate = () => {}) {
    const status = document.createElement('p');
    status.className = 'map-location-status';
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    status.hidden = true;
    map.getContainer().appendChild(status);
    let timer;
    function announce(message) {
      clearTimeout(timer);
      status.textContent = message;
      status.hidden = false;
      timer = setTimeout(() => { status.hidden = true; }, 8000);
    }
    const control = new root.maplibregl.GeolocateControl({
      positionOptions: { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 },
      trackUserLocation: true,
      showUserLocation: true,
      showAccuracyCircle: true,
      fitBoundsOptions: { maxZoom: 16, duration: 700 }
    });
    map.addControl(control, 'top-right');
    control.on('trackuserlocationstart', () => { beforeLocate(); announce('現在地を表示しています。'); });
    control.on('geolocate', event => {
      if (event.coords.accuracy > 200) announce('現在地の精度が低くなっています。円の範囲を目安にしてください。');
    });
    control.on('error', error => {
      const messages = {
        1: '位置情報が許可されていません。ブラウザのサイト設定で許可してください。',
        2: '現在地を取得できません。端末の位置情報設定や通信状態をご確認ください。',
        3: '現在地の取得に時間がかかっています。場所を変えて、もう一度お試しください。'
      };
      announce(messages[error.code] || '現在地を取得できませんでした。もう一度お試しください。');
    });
    control.on('outofmaxbounds', () => announce('現在地は、この地図で表示できる範囲の外にあります。'));
    if (!root.isSecureContext) announce('現在地表示にはHTTPS接続が必要です。公開マップをご利用ください。');
    else if (!navigator.geolocation) announce('このブラウザは現在地表示に対応していません。');
    map.on('remove', () => { clearTimeout(timer); status.remove(); });
    return control;
  }
  root.GyodaMapLocation = { mount };
})(globalThis);
