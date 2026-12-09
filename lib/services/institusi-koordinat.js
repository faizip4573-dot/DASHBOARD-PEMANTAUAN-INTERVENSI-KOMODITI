'use strict';
// Koordinat institusi (lokasi kutipan harga: pasar awam, pasar borong, dll.) daripada config/institusi-koordinat.json.
// Fail dijana oleh scripts/geokod-institusi.js (OpenStreetMap Nominatim, atau titik tengah daerah jika tidak dijumpai)
// dan boleh disunting tangan (status "disahkan"). Dibaca semula bila fail berubah (mtime).
const fs = require('node:fs');
const path = require('node:path');

const FAIL_LALAI = path.join(__dirname, '..', '..', 'config', 'institusi-koordinat.json');
const fail = () => process.env.INSTITUSI_KOORDINAT_FILE || FAIL_LALAI;
const norm = (s) =>
  String(s == null ? '' : s)
    .normalize('NFKC')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
// Kunci: NEGERI|DAERAH|INSTITUSI (nama DB yang dinormalkan; sama dengan harga-db-kira normNegeri/normDaerah/normNama)
const kunci = (negeri, daerah, institusi) =>
  [norm(negeri), norm(daerah), norm(institusi)].join('|');

let memo = null;
function muat() {
  const f = fail();
  let mtime = 0;
  try {
    mtime = fs.statSync(f).mtimeMs;
  } catch {
    return { peta: new Map(), konfig: null };
  }
  if (memo && memo.f === f && memo.mtime === mtime) return memo.data;
  let konfig = null;
  try {
    konfig = JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    konfig = null;
  }
  const peta = new Map();
  for (const x of (konfig && konfig.institusi) || [])
    if (Number.isFinite(x.lat) && Number.isFinite(x.lon))
      peta.set(kunci(x.negeri, x.daerah, x.nama), x);
  memo = { f, mtime, data: { peta, konfig } };
  return memo.data;
}
// Tambah lat/lon/lokasiStatus pada baris /api/harga aras institusi (tanpa koordinat: lat/lon null).
function lampir(baris) {
  const { peta } = muat();
  return baris.map((b) => {
    const k = peta.get(kunci(b.negeri, b.daerah, b.institusi));
    return {
      ...b,
      lat: k ? k.lat : null,
      lon: k ? k.lon : null,
      lokasiStatus: k ? k.status : 'tiada koordinat',
    };
  });
}
module.exports = { FAIL_LALAI, fail, muat, kunci, lampir, norm };
