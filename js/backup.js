/* Backup / restore the whole library (songs, audio, covers, playlists, favorites,
   settings, EQ, stats, history, lyrics, radio favorites) as one .zip.
   Songs from the phone's own music (source 'phone') are stored as references only. */
(function () {
  'use strict';
  const DB = window.TempoDB, L = window.TempoLibrary, Zip = window.TempoZip;
  const EXT = { 'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/aac': 'aac', 'audio/flac': 'flac', 'audio/x-flac': 'flac', 'audio/ogg': 'ogg', 'audio/opus': 'opus', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/webm': 'webm', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
  const ext = (type, fallbackName) => EXT[type] || ((fallbackName || '').match(/\.([a-z0-9]{2,5})$/i) || [])[1] || 'bin';

  async function create(onProgress) {
    const cfg = window.TEMPO_CONFIG;
    const [songs, playlists, kv, history, lyrics, covers] = await Promise.all(['songs', 'playlists', 'kv', 'history', 'lyrics', 'covers'].map(s => DB.all(s)));
    const entries = [];
    const coverIndex = covers.map(c => {
      const rec = { id: c.id, src: c.src || '', url: c.url || '' };
      if (c.blob) { rec.file = 'covers/' + c.id + '.' + ext(c.blob.type); rec.type = c.blob.type; entries.push({ name: rec.file, data: c.blob }); }
      return rec;
    });
    const songIndex = [];
    for (const s of songs) {
      const rec = Object.assign({}, s);
      if (s.source === 'phone') { rec.phoneRef = true; songIndex.push(rec); continue; } /* a reference: the file stays on the phone */
      const a = await DB.get('audio', s.id);
      if (a && a.blob) { rec.file = 'audio/' + s.id + '.' + ext(a.blob.type || s.type, s.fileName); entries.push({ name: rec.file, data: a.blob }); }
      songIndex.push(rec);
    }
    const meta = {
      app: cfg.name, format: 'tempo-backup', formatVersion: 1, appVersion: cfg.version, exportedAt: new Date().toISOString(),
      counts: { songs: songs.length, phoneSongs: songs.filter(s => s.source === 'phone').length, playlists: playlists.length, history: history.length }
    };
    const data = { songs: songIndex, covers: coverIndex, playlists, kv: kv.filter(x => x.k !== 'session'), history, lyrics };
    entries.unshift({ name: 'backup.json', data: JSON.stringify(meta, null, 2) }, { name: 'library.json', data: JSON.stringify(data) });
    const blob = await Zip.create(entries, onProgress);
    const d = new Date(), pad = (n) => String(n).padStart(2, '0');
    const fileName = `${cfg.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-backup-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.zip`;
    return { blob, fileName, meta };
  }

  async function restore(file, onProgress) {
    const entries = await Zip.read(file);
    const byName = new Map(entries.map(e => [e.name, e]));
    const libE = byName.get('library.json');
    if (!libE) throw new Error('This zip is not a ' + window.TEMPO_CONFIG.name + ' backup (library.json missing).');
    const data = JSON.parse(await libE.getText());
    await DB.wipe();
    const total = (data.songs || []).length + (data.covers || []).length;
    let done = 0;
    for (const c of data.covers || []) {
      const rec = { id: c.id, src: c.src || '' };
      if (c.file && byName.has(c.file)) rec.blob = await byName.get(c.file).getBlob(c.type || 'image/jpeg');
      else if (c.url) rec.url = c.url;
      await DB.put('covers', rec);
      if (onProgress) onProgress(++done, total);
    }
    let missing = 0, phone = 0;
    for (const s of data.songs || []) {
      const file = s.file; delete s.file;
      if (s.source === 'phone') {
        /* phone song reference: kept with its stats and playlist places; the next phone scan re-links it */
        delete s.phoneRef; await DB.put('songs', s); phone++;
      } else if (file && byName.has(file)) {
        const b = await byName.get(file).getBlob(s.type || 'audio/mpeg');
        await DB.put('audio', { id: s.id, blob: b });
        await DB.put('songs', s);
      } else missing++;
      if (onProgress) onProgress(++done, total);
    }
    if (data.playlists) await DB.putMany('playlists', data.playlists);
    if (data.kv) await DB.putMany('kv', data.kv);
    if (data.history) await DB.putMany('history', data.history);
    if (data.lyrics) await DB.putMany('lyrics', data.lyrics);
    await L.load();
    return { songs: (data.songs || []).length - missing - phone, missing, phone, playlists: (data.playlists || []).length };
  }

  window.TempoBackup = { create, restore };
})();
