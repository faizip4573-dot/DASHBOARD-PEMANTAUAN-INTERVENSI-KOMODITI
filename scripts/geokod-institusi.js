'use strict';
// Cari koordinat institusi (lokasi kutipan harga BORONG dan RUNCIT) dan tulis config/institusi-koordinat.json.
// Sumber nama: cache data/processed/harga-institusi.json (jalankan npm run harga:ambil dahulu).
// Geokod: OpenStreetMap Nominatim (percuma, had 1 permintaan/saat). Hanya nama institusi + daerah + negeri dihantar.
// Keputusan disemak: titik mesti dalam 50 km dari titik tengah daerah (GeoJSON src/data/geo). Jika tidak dijumpai,
// titik tengah daerah + anjakan kecil (status "anggaran").
// Entri sedia ada dikekalkan (suntingan tangan selamat); status "disahkan" tidak pernah ditimpa.
// Guna: npm run institusi:geokod   (--semula: geokod semula entri bukan "disahkan")
const fs = require('node:fs');
const path = require('node:path');
const hargaDb = require('../lib/services/harga-db.js');
const IK = require('../lib/services/institusi-koordinat.js');

const ROOT = path.join(__dirname, '..');
const FAIL_GEO = path.join(ROOT, 'src', 'data', 'geo', 'malaysia_district.geojson');
const SEMULA = process.argv.includes('--semula');
const UA = 'FAMA-Dashboard-Intervensi/1.0 (geokod institusi harga; sekali jalan)';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const normGeo = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/baharu/g, 'bharu')
    .replace(/^w\.?p\.?\s*/, '')
    .replace(/[^a-z0-9]/g, '');
const ALIAS_GEO = {
  kualalumpur: 'kualalumpur',
  putrajaya: 'putrajaya',
  labuan: 'labuan',
  larutmatangdanselama: 'larutmatangselama',
};

function jarakKm(a, b) {
  const R = 6371,
    r = Math.PI / 180;
  const dl = (b.lat - a.lat) * r,
    dn = (b.lon - a.lon) * r;
  const x =
    Math.sin(dl / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dn / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}
// Titik tengah daerah daripada GeoJSON (properties lat/lon), dipadankan ikut nama + negeri
function binaPusat() {
  const g = JSON.parse(fs.readFileSync(FAIL_GEO, 'utf8'));
  const peta = new Map();
  for (const f of g.features) {
    const n = normGeo(f.properties.name);
    const k = (ALIAS_GEO[n] || n) + '|' + normGeo(f.properties.negeri);
    peta.set(k, { lat: f.properties.lat, lon: f.properties.lon, nama: f.properties.name });
    if (!peta.has(n))
      peta.set(n, { lat: f.properties.lat, lon: f.properties.lon, nama: f.properties.name });
  }
  return (negeri, daerah) => {
    const d = normGeo(daerah);
    return (
      peta.get((ALIAS_GEO[d] || d) + '|' + normGeo(negeri)) || peta.get(ALIAS_GEO[d] || d) || null
    );
  };
}
// "[PASAR AWAM] BUKIT PAYONG" -> "Pasar Awam Bukit Payong"; "... - BAHAGIAN BORONG" dibuang; label kutipan generik
// ("[PUSAT KUTIPAN HARGA BORONG] SKUDAI") menjadi nama kawasan sahaja.
function bersihNama(nama) {
  let s = String(nama);
  const generik = /^\[(LOKASI KUTIPAN|PUSAT KUTIPAN)[^\]]*\]\s*/i.test(s);
  s = s.replace(/^\[(LOKASI KUTIPAN|PUSAT KUTIPAN)[^\]]*\]\s*/i, '');
  s = s.replace(/^\[([^\]]+)\]\s*/, '$1 ');
  s = s.replace(/\s*-\s*BAHAGIAN\s+\w+$/i, '').replace(/\s*\(.*?\)\s*/g, ' ');
  s = s.replace(/\s+/g, ' ').trim();
  const tajuk = s.toLowerCase().replace(/\b\w/g, (m) => m.toUpperCase());
  return { nama: tajuk, generik };
}
async function nominatim(q) {
  const u = new URL('https://nominatim.openstreetmap.org/search');
  u.searchParams.set('q', q);
  u.searchParams.set('format', 'jsonv2');
  u.searchParams.set('countrycodes', 'my');
  u.searchParams.set('limit', '5');
  const r = await fetch(u, { headers: { 'User-Agent': UA, 'Accept-Language': 'ms,en' } });
  if (!r.ok) throw new Error('Nominatim HTTP ' + r.status);
  return r.json();
}
// Anjakan tetap (bukan rawak) ~1-3 km supaya institusi berbeza dalam daerah yang sama tidak bertindih
function anjak(p, kunci) {
  let h = 0;
  for (const ch of kunci) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const sudut = (h % 360) * (Math.PI / 180),
    km = 1 + (h % 3);
  return {
    lat: +(p.lat + (km / 111) * Math.sin(sudut)).toFixed(5),
    lon: +(p.lon + (km / (111 * Math.cos((p.lat * Math.PI) / 180))) * Math.cos(sudut)).toFixed(5),
  };
}

async function utama() {
  const c = hargaDb.bacaCache();
  if (!c || !c.institusi)
    throw new Error('Cache harga-institusi.json tiada; jalankan npm run harga:ambil dahulu');
  const senarai = new Map(); // kunci -> {nama, negeri, daerah, peringkat:Set}
  for (const [p, hari] of Object.entries(c.institusi.hari))
    for (const arr of Object.values(hari))
      for (const a of arr) {
        const k = IK.kunci(a[2], a[3], a[7]);
        if (!senarai.has(k))
          senarai.set(k, { nama: a[7], negeri: a[2], daerah: a[3], peringkat: new Set() });
        senarai.get(k).peringkat.add(p);
      }
  const lama = IK.muat().konfig;
  const sedia = new Map(
    ((lama && lama.institusi) || []).map((x) => [IK.kunci(x.negeri, x.daerah, x.nama), x]),
  );
  const pusat = binaPusat();
  const hasil = [];
  const kiraan = { geokod: 0, kawasan: 0, anggaran: 0, kekal: 0, tiadaDaerah: 0 };
  let i = 0;
  for (const [k, x] of senarai) {
    i++;
    const ada = sedia.get(k);
    const asas = {
      nama: x.nama,
      negeri: x.negeri,
      daerah: x.daerah,
      peringkat: [...x.peringkat].sort(),
    };
    if (ada && (ada.status === 'disahkan' || !SEMULA)) {
      hasil.push({ ...ada, ...asas, status: ada.status });
      kiraan.kekal++;
      continue;
    }
    const pd = pusat(x.negeri, x.daerah);
    const { nama, generik } = bersihNama(x.nama);
    const tajuk = (s) => s.toLowerCase().replace(/\b\w/g, (m) => m.toUpperCase());
    const cubaan = [
      `${nama}, ${tajuk(x.daerah)}, ${tajuk(x.negeri)}`,
      `${nama}, ${tajuk(x.negeri)}`,
    ];
    let pilih = null;
    for (const q of cubaan) {
      let r = [];
      try {
        r = await nominatim(q);
      } catch (e) {
        console.warn('  ' + e.message);
      }
      await sleep(1100);
      const sah = r
        .map((z) => ({ ...z, lat: +z.lat, lon: +z.lon }))
        .filter((z) => !pd || jarakKm(pd, z) <= 50);
      // utamakan pasar/marketplace, kemudian keputusan pertama yang sah
      pilih =
        sah.find((z) => /marketplace|market/i.test(z.type + ' ' + (z.category || ''))) ||
        sah[0] ||
        null;
      if (pilih) break;
    }
    let e;
    if (pilih) {
      const jenisKawasan =
        generik ||
        /^(village|hamlet|town|suburb|city|neighbourhood|administrative|residential)$/.test(
          pilih.type,
        );
      e = {
        ...asas,
        lat: +pilih.lat.toFixed(5),
        lon: +pilih.lon.toFixed(5),
        status: jenisKawasan ? 'kawasan' : 'geokod',
        sumber: 'OpenStreetMap Nominatim',
        osm: { nama: pilih.display_name, jenis: pilih.category + '/' + pilih.type },
      };
      kiraan[e.status]++;
    } else if (pd) {
      e = {
        ...asas,
        ...anjak(pd, k),
        status: 'anggaran',
        sumber: 'titik tengah daerah (GeoJSON) + anjakan',
      };
      kiraan.anggaran++;
    } else {
      e = {
        ...asas,
        lat: null,
        lon: null,
        status: 'tiada koordinat',
        sumber: 'daerah tiada dalam GeoJSON',
      };
      kiraan.tiadaDaerah++;
    }
    hasil.push(e);
    console.log(`${i}/${senarai.size} ${e.status.padEnd(9)} ${x.nama} (${x.daerah}, ${x.negeri})`);
  }
  hasil.sort((a, b) =>
    (a.negeri + a.daerah + a.nama).localeCompare(b.negeri + b.daerah + b.nama, 'ms'),
  );
  const out = {
    versi: 1,
    _nota:
      'Koordinat institusi (lokasi kutipan harga DB Harga). Dijana oleh npm run institusi:geokod. status: geokod (OSM, padanan nama premis), kawasan (OSM, padanan kawasan/kampung sahaja), anggaran (titik tengah daerah + anjakan), disahkan (disemak pegawai; tidak ditimpa). Sunting lat/lon dan tukar status kepada disahkan untuk membetulkan.',
    dijana: new Date().toISOString(),
    sumber: 'OpenStreetMap Nominatim (© OpenStreetMap contributors, ODbL)',
    kiraan,
    institusi: hasil,
  };
  fs.writeFileSync(IK.fail(), JSON.stringify(out, null, 2) + '\n');
  console.log('Ditulis: ' + path.relative(ROOT, IK.fail()), JSON.stringify(kiraan));
}
if (require.main === module)
  utama().catch((e) => {
    console.error('Gagal: ' + (e && e.message));
    process.exitCode = 1;
  });
module.exports = { bersihNama, jarakKm, anjak };
