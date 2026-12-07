/*
 * CFD Rig Map - hydrant converter
 * Turns an Active911 "locations" CSV export into the map's hydrants.json, and
 * compares two versions so updates can be checked before they go live.
 * Used by hydrant-update.html in the browser (and by Node for the first build).
 *
 * Hydrant record: { id, lat, lon, t, num, label, note, yr, flag }
 *   id    Active911 location id (the key used to compare versions)
 *   t     H = hydrant, Y = yard/private hydrant, D = dry hydrant, K = key box (Supra/Knox)
 *   num   (unused; the old GIS hydrant number meant nothing to crews and is dropped)
 *   label meaningful name (e.g. "Wind Point Hydrant", "GM Hydrant")
 *   note  meaningful description (e.g. "In the bushes", "Sienna Center")
 *   yr    install year, if present
 *   flag  'novalve' and/or 'nofdc' (comma separated)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.HydrantConvert = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---------- CSV (handles quoted fields, embedded commas, quotes and newlines) ----------
  function parseCSV(text) {
    text = String(text).replace(/^﻿/, '');
    const rows = []; let row = [], f = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; }
        else f += c;
      } else if (c === '"') q = true;
      else if (c === ',') { row.push(f); f = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(f); f = '';
        if (row.length > 1 || row[0] !== '') rows.push(row);
        row = [];
      } else f += c;
    }
    if (f !== '' || row.length) { row.push(f); if (row.length > 1 || row[0] !== '') rows.push(row); }
    return rows;
  }

  // ---------- text helpers ----------
  const decode = s => String(s || '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  const squash = s => decode(s).replace(/\s+/g, ' ').trim();
  const isNumber = s => /^-?\d+(\.\d+)?$/.test(s);
  const GENERIC = new Set(['hydrant', 'fire hydrant', 'yes', 'no', 'marker', 'yard hydrant', 'dry hydrant', 'yard hydrand', '']);

  // Old GIS export pasted into Active911 descriptions: "FID 212 Marker Yes Grid_ID 51-50 IDNUM 147A Type Active ..."
  const GIS_KEYS = ['FID', 'Marker', 'Grid_ID', 'IDNUM', 'Type', 'Yr_Install', 'Flushed_Ye', 'Source', 'GPS_Date', 'Notes', 'Year_Repla', 'GPS_Elev', 'GPS'];
  function parseGIS(desc) {
    const t = squash(desc);
    if (!/\bFID\b/.test(t) || !/\bIDNUM\b/.test(t)) return null;
    const re = new RegExp('\\b(' + GIS_KEYS.join('|') + ')(?=\\s|$)', 'g');
    const out = {}; let m, last = null, lastEnd = 0;
    while ((m = re.exec(t))) {
      if (last && !(last in out)) out[last] = t.slice(lastEnd, m.index).trim();
      last = m[1]; lastEnd = m.index + m[0].length;
    }
    if (last && !(last in out)) out[last] = t.slice(lastEnd).trim();
    return out;
  }

  function classify(text) {
    const s = text.toLowerCase();
    if (/supra|knox/.test(s)) return 'K';
    if (/dry\s*hydr/.test(s)) return 'D';
    if (/yard\s*hydr|private/.test(s)) return 'Y';
    return 'H';
  }

  // ---------- Active911 CSV -> hydrant records ----------
  function convert(csvText) {
    const rows = parseCSV(csvText);
    if (!rows.length) throw new Error('The file is empty.');
    const head = rows[0].map(h => h.trim().toLowerCase());
    const col = name => head.indexOf(name);
    const iId = col('location id'), iName = col('location name'), iDesc = col('description'),
      iLat = col('lat'), iLon = col('lon'), iIcon = col('icon name');
    if (iId < 0 || iLat < 0 || iLon < 0) {
      throw new Error('This does not look like an Active911 locations export (need "location id", "lat" and "lon" columns).');
    }
    const kept = [], skipped = [];
    for (let r = 1; r < rows.length; r++) {
      const row = rows[r];
      const id = String(row[iId] || '').trim();
      const lat = Number(row[iLat]), lon = Number(row[iLon]);
      const rawName = iName >= 0 ? squash(row[iName]) : '';
      const rawDesc = iDesc >= 0 ? row[iDesc] : '';
      const icon = iIcon >= 0 ? squash(row[iIcon]) : '';
      if (!id) { skipped.push({ row: r + 1, why: 'no location id' }); continue; }
      if (!(lat > 40 && lat < 46 && lon > -93 && lon < -86)) { skipped.push({ row: r + 1, id, why: 'coordinates missing or outside Wisconsin' }); continue; }
      if (icon && !/hydrant|supra|knox|key/i.test(icon) && !/hydrant|supra|knox/i.test(rawName)) {
        skipped.push({ row: r + 1, id, why: 'not a hydrant (icon: ' + icon + ')' }); continue;
      }
      const gis = parseGIS(rawDesc);
      const descText = gis ? '' : squash(rawDesc);
      const name = isNumber(rawName) || GENERIC.has(rawName.toLowerCase()) ? '' : rawName;
      let note = isNumber(descText) || GENERIC.has(descText.toLowerCase()) ? '' : descText;
      if (note && name && note.toLowerCase() === name.toLowerCase()) note = '';
      const gisNote = gis && gis.Notes && !/^Year_Re/.test(gis.Notes) ? gis.Notes : '';
      if (gisNote && !note) note = gisNote;
      const t = classify([rawName, descText, icon].join(' '));
      const flags = [];
      if ((gis && /no valve/i.test(gis.Type || '')) || /no valve/i.test(note)) flags.push('novalve');
      if (/don'?t use for fdc|do not use for fdc/i.test(rawName + ' ' + note)) flags.push('nofdc');
      const yr = gis && /^\d{4}$/.test(gis.Yr_Install || '') ? Number(gis.Yr_Install) : null;
      kept.push({
        id, lat: Math.round(lat * 1e6) / 1e6, lon: Math.round(lon * 1e6) / 1e6, t,
        num: '', label: name, note, yr, flag: flags.join(','),
      });
    }
    // Same spot entered twice (within ~1.5 m): keep the entry with the most information.
    const score = h => (h.num ? 4 : 0) + (h.note ? 2 : 0) + (h.label ? 1 : 0) + (h.flag ? 4 : 0);
    const groups = new Map();
    kept.forEach(h => {
      const k = Math.round(h.lat * 75000) + ':' + Math.round(h.lon * 55000);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(h);
    });
    const hydrants = [], dupes = [];
    groups.forEach(g => {
      g.sort((a, b) => score(b) - score(a) || String(a.id).localeCompare(String(b.id)));
      hydrants.push(g[0]);
      if (g.length > 1) dupes.push({ keep: g[0], extra: g.slice(1) });
    });
    hydrants.sort((a, b) => a.lat - b.lat || a.lon - b.lon);
    const byType = hydrants.reduce((o, h) => (o[h.t] = (o[h.t] || 0) + 1, o), {});
    return { hydrants, dupes, skipped, stats: { rows: rows.length - 1, kept: kept.length, shown: hydrants.length, byType } };
  }

  // ---------- compact file format ----------
  const FIELDS = ['id', 'lat', 'lon', 't', 'num', 'label', 'note', 'yr', 'flag'];
  function toFile(hydrants, meta) {
    const h = hydrants.map(x => {
      const a = FIELDS.map(k => x[k] === null || x[k] === undefined ? '' : x[k]);
      while (a.length > 4 && (a[a.length - 1] === '' || a[a.length - 1] === null)) a.pop();
      return a;
    });
    return JSON.stringify({ v: 1, generated: new Date().toISOString(), count: h.length, fields: FIELDS, ...(meta || {}), h })
      .replace(/\],\[/g, '],\n[');
  }
  function fromFile(json) {
    const d = typeof json === 'string' ? JSON.parse(json) : json;
    const f = d.fields || FIELDS;
    return (d.h || []).map(a => {
      const o = {}; f.forEach((k, i) => { o[k] = a[i] === undefined ? (k === 'yr' ? null : '') : a[i]; });
      o.id = String(o.id); o.lat = Number(o.lat); o.lon = Number(o.lon);
      return o;
    });
  }

  // ---------- compare: what changed between the live map and a new export ----------
  // Matched by POSITION only (lat/lon). A hydrant is "the same" if the new export has one
  // within MATCH_M meters of where it was. Active911 ids are not used for matching.
  const MATCH_M = 3;
  function meters(a, b) {
    const R = 6371000, r = Math.PI / 180;
    const dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
    const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(x));
  }
  function gridIndex(list) {
    const g = new Map(), key = (la, lo) => Math.floor(la * 2000) + ':' + Math.floor(lo * 1500); // ~55 m cells
    list.forEach(h => { const k = key(h.lat, h.lon); if (!g.has(k)) g.set(k, []); g.get(k).push(h); });
    return {
      near(p, maxM) {
        const la = Math.floor(p.lat * 2000), lo = Math.floor(p.lon * 1500); let best = null, bd = Infinity;
        for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) (g.get((la + i) + ':' + (lo + j)) || []).forEach(h => {
          const d = meters(p, h); if (d <= maxM && d < bd) { bd = d; best = h; }
        });
        return best;
      },
    };
  }
  function diff(oldList, newList) {
    const oldIdx = gridIndex(oldList), usedOld = new Set();
    const added = [], changed = [];
    let same = 0;
    newList.forEach(n => {
      const o = oldIdx.near(n, MATCH_M);
      if (!o || usedOld.has(o)) { added.push(n); return; }
      usedOld.add(o); same++;
      const fields = ['t', 'label', 'note', 'flag', 'yr'].filter(k => String(o[k] ?? '') !== String(n[k] ?? ''));
      if (fields.length) changed.push({ old: o, now: n, fields });
    });
    const removed = oldList.filter(o => !usedOld.has(o));
    return { added, removed, changed, same };
  }

  return { parseCSV, parseGIS, convert, toFile, fromFile, diff, meters };
});
