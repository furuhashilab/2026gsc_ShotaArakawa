(() => {
  const dialog = document.getElementById('map-welcome');
  if (!dialog || typeof dialog.showModal !== 'function') return;
  dialog.showModal();
  dialog.addEventListener('close', () => {
    document.getElementById('feedback-open')?.focus({ preventScroll: true });
  });
})();
