'use strict';
// Harga AMI Borong daripada jadual Master (Power BI FIS Version 2.1), diringkaskan luar talian oleh
// npm run master:ambil ke data/processed/master-ami-borong.json. Penapis: Sumber = Harga, Peringkat = BORONG,
// status Disemak atau Disahkan. Disimpan sebagai jumlah harga + bilangan rekod setiap
// (pusat operasi, negeri, varieti, unit, bulan) supaya purata PO / negeri / kebangsaan boleh dikira tepat.
// Juga menyimpan jadual 'mapping komoditi ami-fis' (Varieti -> Margin Jenis Komoditi).
const { norm, normNegeri } = require('./margin-kira.js');

// Kunci baris executeQueries: "Jadual[Lajur]" (SUMMARIZECOLUMNS) atau "[Lajur]" (SELECTCOLUMNS / ukuran).
// Dipadankan tanpa mengira huruf besar/kecil; "[Lajur]" juga dipadankan dengan "Lajur".
const ambilKunci = (x, k) => {
  const sama = (a, b) => a.toLowerCase() === b.toLowerCase();
  const kosong = (s) => s.replace(/^[^[]*\[|\]$/g, '');
  const c =
    Object.keys(x).find((y) => sama(y, k)) ||
    (!k.includes('[') ? Object.keys(x).find((y) => sama(kosong(y), k)) : undefined);
  return c === undefined ? undefined : x[c];
};
// Baris DAX (bentuk executeQueries) -> cache padat. barisDax: [{ 'Master[Pusat Operasi]', 'Master[Negeri]',
// 'Master[Varieti]', 'Master[Unit]', 'Master[Tahun]', 'Master[Bulan No]', '[jumlah]', '[n]' }]
// mappingDax: [{ '...[Varieti]', '...[Margin Jenis Komoditi]' }]
function bangunCache(barisDax, mappingDax, meta = {}) {
  const senarai = { po: [], negeri: [], varieti: [], unit: [] };
  const idx = { po: new Map(), negeri: new Map(), varieti: new Map(), unit: new Map() };
  const id = (jenis, v) => {
    if (!idx[jenis].has(v)) {
      idx[jenis].set(v, senarai[jenis].length);
      senarai[jenis].push(v);
    }
    return idx[jenis].get(v);
  };
  const baris = [];
  let bulanTerkini = 0;
  for (const x of barisDax) {
    const po = String(ambilKunci(x, 'Master[Pusat Operasi]') || '').trim();
    const varieti = norm(ambilKunci(x, 'Master[Varieti]'));
    const tahun = Number(ambilKunci(x, 'Master[Tahun]'));
    const bulan = Number(ambilKunci(x, 'Master[Bulan No]'));
    const jumlah = Number(ambilKunci(x, '[jumlah]'));
    const n = Number(ambilKunci(x, '[n]'));
    if (
      !po ||
      !varieti ||
      !tahun ||
      !(bulan >= 1 && bulan <= 12) ||
      !(n > 0) ||
      !Number.isFinite(jumlah)
    )
      continue;
    const ym = tahun * 100 + bulan;
    if (ym > bulanTerkini) bulanTerkini = ym;
    baris.push([
      id('po', po),
      id('negeri', String(ambilKunci(x, 'Master[Negeri]') || '').trim()),
      id('varieti', varieti),
      id('unit', norm(ambilKunci(x, 'Master[Unit]')) || 'KILOGRAM'),
      ym,
      Math.round(jumlah * 10000) / 10000,
      n,
    ]);
  }
  const mapping = {};
  for (const x of mappingDax || []) {
    const v = norm(ambilKunci(x, 'Varieti'));
    const m = norm(ambilKunci(x, 'Margin Jenis Komoditi'));
    if (v && m && !mapping[v]) mapping[v] = m;
  }
  return {
    versi: 1,
    sumber: {
      dataset: meta.dataset || 'FIS Version 2.1',
      jadual: 'Master',
      penapis: 'Sumber = Harga, Peringkat = BORONG, status Disemak atau Disahkan',
      mapping: 'mapping komoditi ami-fis (lajur Margin Jenis Komoditi)',
      dimuatPada: meta.dimuatPada || new Date().toISOString(),
      bulanTerkini: bulanTerkini ? fmtYm(bulanTerkini) : null,
    },
    ...senarai,
    lajur: ['po', 'negeri', 'varieti', 'unit', 'ym', 'jumlah', 'n'],
    baris,
    mapping,
  };
}
const fmtYm = (ym) => `${Math.floor(ym / 100)}-${String(ym % 100).padStart(2, '0')}`;

// Margin Jenis Komoditi bagi varieti dashboard (jadual mapping); null jika tiada.
const mjkUntuk = (cache, varieti) =>
  (cache && cache.mapping && cache.mapping[norm(varieti)]) || null;

// Purata AMI Borong bulan terkini yang ada data bagi varieti, ikut aras PO -> negeri PO -> kebangsaan.
// po = { fisNama: [nama FIS...], negeri: [negeri DB Harga...] }. Unit: unit paling banyak rekod pada bulan itu.
function hargaAmi(cache, varieti, po) {
  if (!cache || !Array.isArray(cache.baris)) return null;
  const iv = cache.varieti.indexOf(norm(varieti));
  if (iv < 0) return null;
  const namaPo = new Set(po.fisNama || []);
  const poIdx = new Set(cache.po.map((n, i) => (namaPo.has(n) ? i : -1)).filter((i) => i >= 0));
  const negeriSet = new Set(po.negeri || []);
  const negeriIdx = new Set(
    cache.negeri.map((n, i) => (negeriSet.has(normNegeri(n, '')) ? i : -1)).filter((i) => i >= 0),
  );
  const milik = cache.baris.filter((b) => b[2] === iv);
  const aras = [
    ['po', (b) => poIdx.has(b[0])],
    ['negeri', (b) => negeriIdx.has(b[1])],
    ['kebangsaan', () => true],
  ];
  for (const [nama, f] of aras) {
    const rr = milik.filter(f);
    if (!rr.length) continue;
    const ym = Math.max(...rr.map((b) => b[4]));
    const bulan = rr.filter((b) => b[4] === ym);
    const ikutUnit = new Map();
    for (const b of bulan) {
      const u = ikutUnit.get(b[3]) || { j: 0, n: 0 };
      u.j += b[5];
      u.n += b[6];
      ikutUnit.set(b[3], u);
    }
    const [iu, u] = [...ikutUnit.entries()].sort((a, b) => b[1].n - a[1].n)[0];
    return {
      harga: u.j / u.n,
      bulan: fmtYm(ym),
      aras: nama,
      n: u.n,
      unit: cache.unit[iu],
      bilPo: new Set(bulan.filter((b) => b[3] === iu).map((b) => b[0])).size,
    };
  }
  return null;
}

module.exports = { bangunCache, mjkUntuk, hargaAmi, fmtYm };
