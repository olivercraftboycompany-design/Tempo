/* The one place to rename the app. tools/rename.py also updates the
   PWA manifest and the Android app label to match this value. */
window.TEMPO_CONFIG = {
  name: 'Tempo',
  version: '1.2.0',
  dbName: 'tempo-db'
};
document.title = window.TEMPO_CONFIG.name;
