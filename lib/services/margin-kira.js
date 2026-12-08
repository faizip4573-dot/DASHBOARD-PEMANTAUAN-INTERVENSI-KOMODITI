'use strict';
// Enjin tulen Cadangan Harga Belian PO (ladang) dan Jualan PO (borong). Tiada rangkaian; diuji dalam
// tests/api/margin-unit.js.
//
// Sumber:
//  - Margin (%) daripada folder Google Drive "Jadual Rujukan Margin": "Median Margin 2024-2026.csv" dan
//    "Min Max Margin 2024-2026.csv" (aras daerah, ikut Margin Jenis Komoditi). Nilai dalam PERATUS.
//  - AMI = purata harga AMI Borong bulan terkini yang ada data, jadual Master (Power BI FIS Version 2.1).
//
// Formula (dipersetujui pengguna; setiap harga dibundarkan ke 2 tempat perpuluhan;
// Maks -> harga bawah, Min -> harga atas, Median -> harga cadangan):
//  1. JUALAN PO [AB_FB]: Cadangan = AMI / (1 + Median/100); Bawah = AMI / (1 + Maks/100); Atas = AMI / (1 + Min/100)
//  2. BELIAN PO utama [FB_FL]: Base = cadangan jualan (dibundarkan); Base / (1 + Median|Maks|Min / 100)
//  3. BELIAN PO sandaran [AB_AL]: AMI / (1 + Median|Maks|Min / 100). Digunakan jika margin FIS atau jualan
//     tiada, ATAU median FB_FL negatif (formula utama ditolak, amaran dipaparkan).
//  4. MARGIN KASAR (hanya formula utama): RM = jualan - belian; % = RM / belian x 100; amaran jika < 5%.

const MARGIN = {
  AB_FB: { label: 'Borong AMI_Borong FIS', teks: 'AMI Borong → FIS Borong' },
  FB_FL: { label: 'Borong FIS_Ladang FIS', teks: 'FIS Borong → FIS Ladang' },
  AB_AL: { label: 'Borong AMI_Ladang AMI', teks: 'AMI Borong → AMI Ladang' },
};
const FAIL_MEDIAN = 'Median Margin 2024-2026.csv';
const FAIL_MINMAKS = 'Min Max Margin 2024-2026.csv';
const AMBANG_MARGIN_KASAR = 5; // %

const norm = (s) =>
  String(s == null ? '' : s)
    .normalize('NFKC')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
const rm2 = (x) => Math.round((x + Number.EPSILON) * 100) / 100;
const fin = (x) => typeof x === 'number' && Number.isFinite(x);

// CSV ringkas; sokong medan berpetikan "a,b".
function parseCsv(teks) {
  const baris = String(teks || '')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter((l) => l.trim());
  const pecah = (l) => {
    const o = [];
    let cur = '',
      q = false;
    for (let i = 0; i < l.length; i++) {
      const ch = l[i];
      if (ch === '"') {
        if (q && l[i + 1] === '"') {
          cur += '"';
          i++;
        } else q = !q;
      } else if (ch === ',' && !q) {
        o.push(cur);
        cur = '';
      } else cur += ch;
    }
    o.push(cur);
    return o;
  };
  if (!baris.length) return { kepala: [], baris: [] };
  return { kepala: pecah(baris[0]).map((s) => s.trim()), baris: baris.slice(1).map(pecah) };
}

// Negeri fail/Master (cth. "Selangor & Wilayah Persekutuan Kuala Lumpur & Putrajaya") -> negeri DB Harga.
function normNegeri(negeri, daerah) {
  const n = norm(negeri).replace(/\./g, '');
  const d = norm(daerah);
  if (d === 'LABUAN') return 'LABUAN';
  if (n.includes('SELANGOR') && /KUALA LUMPUR|PUTRAJAYA/.test(n)) {
    if (d === 'KUALA LUMPUR' || d === 'TITIWANGSA') return 'KUALA LUMPUR';
    if (d === 'PUTRAJAYA') return 'PUTRAJAYA';
    return 'SELANGOR';
  }
  const t = n.replace(/^(WP|WILAYAH PERSEKUTUAN)\s+/, '');
  if (t === 'N SEMBILAN') return 'NEGERI SEMBILAN';
  if (t === 'P PINANG') return 'PULAU PINANG';
  return t;
}

const angka = (s) => {
  const t = String(s == null ? '' : s).trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};
const median = (a) => {
  const s = [...a].filter(fin).sort((x, y) => x - y);
  if (!s.length) return null;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// ID fail daripada HTML https://drive.google.com/embeddedfolderview?id=<folder> -> { nama: id }.
function idFailFolder(html) {
  const out = {};
  const re =
    /<a href="https:\/\/drive\.google\.com\/file\/d\/([\w-]+)\/[^"]*"[^>]*>[\s\S]*?<div class="flip-entry-title">([^<]+)<\/div>/g;
  let m;
  while ((m = re.exec(String(html || '')))) {
    const nama = m[2]
      .replace(/&amp;/g, '&')
      .replace(/&#39;/g, "'")
      .replace(/&quot;/g, '"')
      .trim();
    out[nama] = m[1];
  }
  return out;
}

const indeks = (kepala, nama) => kepala.findIndex((h) => norm(h) === norm(nama));
// Gabungkan fail Median dan Min Max kepada rekod setiap (tahun, Margin Jenis Komoditi, negeri, daerah).
// Satu margin hanya disimpan jika Median, Min dan Max ketiga-tiganya ada; selainnya dilaporkan dalam
// `tidakLengkap`. Nilai disimpan seperti dalam fail (peratus); `luarJulat` ditanda jika Median di luar Min-Max.
// normDaerah(nama) -> nama DB Harga (pemetaan-po.normDaerahDb).
function gabungRujukan(med, mm, { normDaerah = norm } = {}) {
  const kunciLajur = ['Tahun', 'Jenis Komoditi', 'Margin Jenis Komoditi', 'Negeri', 'Daerah'];
  for (const [p, nm] of [
    [med, FAIL_MEDIAN],
    [mm, FAIL_MINMAKS],
  ]) {
    const hilang = kunciLajur.filter((k) => indeks(p.kepala, k) < 0);
    if (hilang.length) throw new Error(`${nm}: lajur tiada (${hilang.join(', ')})`);
  }
  const kunci = (p, r) => {
    const v = kunciLajur.map((k) => String(r[indeks(p.kepala, k)] || '').trim());
    return { k: [v[0], norm(v[2]), norm(v[3]), norm(v[4])].join('|'), v };
  };
  const peta = new Map();
  const ambil = (p, r) => {
    const { k, v } = kunci(p, r);
    const tahun = Number(v[0]);
    if (!tahun || !v[2]) return null;
    if (!peta.has(k))
      peta.set(k, {
        tahun,
        jenis: norm(v[1]),
        mjk: norm(v[2]),
        negeri: normNegeri(v[3], v[4]),
        daerah: normDaerah(v[4]),
        negeriAsal: v[3],
        daerahAsal: v[4],
        _m: {},
      });
    return peta.get(k);
  };
  const iMed = Object.fromEntries(
    Object.entries(MARGIN).map(([k, c]) => [k, indeks(med.kepala, `Median Margin ${c.label} (%)`)]),
  );
  const iMin = Object.fromEntries(
    Object.entries(MARGIN).map(([k, c]) => [k, indeks(mm.kepala, `Min Margin ${c.label} (%)`)]),
  );
  const iMax = Object.fromEntries(
    Object.entries(MARGIN).map(([k, c]) => [k, indeks(mm.kepala, `Max Margin ${c.label} (%)`)]),
  );
  for (const k of Object.keys(MARGIN)) {
    if (iMed[k] < 0)
      throw new Error(`${FAIL_MEDIAN}: lajur Median Margin ${MARGIN[k].label} (%) tiada`);
    if (iMin[k] < 0 || iMax[k] < 0)
      throw new Error(`${FAIL_MINMAKS}: lajur Min/Max Margin ${MARGIN[k].label} (%) tiada`);
  }
  med.baris.forEach((r) => {
    const o = ambil(med, r);
    if (!o) return;
    for (const k of Object.keys(MARGIN)) {
      const v = angka(r[iMed[k]]);
      if (v != null) (o._m[k] = o._m[k] || {}).median = v;
    }
  });
  mm.baris.forEach((r) => {
    const o = ambil(mm, r);
    if (!o) return;
    for (const k of Object.keys(MARGIN)) {
      const a = angka(r[iMin[k]]),
        b = angka(r[iMax[k]]);
      if (a != null) (o._m[k] = o._m[k] || {}).min = a;
      if (b != null) (o._m[k] = o._m[k] || {}).maks = b;
    }
  });
  const rekod = [];
  const tidakLengkap = [];
  for (const o of peta.values()) {
    const { _m, ...asas } = o;
    let ada = false;
    for (const [k, x] of Object.entries(_m)) {
      if (fin(x.median) && fin(x.min) && fin(x.maks)) {
        asas[k] = {
          median: x.median,
          min: x.min,
          maks: x.maks,
          luarJulat: x.median < x.min || x.median > x.maks,
        };
        ada = true;
      } else
        tidakLengkap.push({
          tahun: o.tahun,
          mjk: o.mjk,
          negeri: o.negeriAsal,
          daerah: o.daerahAsal,
          margin: k,
          ada: ['median', 'min', 'maks'].filter((y) => fin(x[y])),
        });
    }
    if (ada) rekod.push(asas);
  }
  rekod.sort(
    (a, b) => b.tahun - a.tahun || a.mjk.localeCompare(b.mjk) || a.daerah.localeCompare(b.daerah),
  );
  return { rekod, tidakLengkap };
}

// Pilih margin k bagi satu Margin Jenis Komoditi: daerah seliaan PO -> negeri PO -> kebangsaan; pada setiap
// aras guna tahun terkini yang ada data; berbilang daerah -> median setiap nilai (Median, Min, Max).
function pilihMargin(rekod, k, { mjk, pasangan = [], negeriPO = [] }) {
  const calon = rekod.filter((r) => r.mjk === norm(mjk) && r[k]);
  const aras = [
    ['daerah', (r) => pasangan.some((p) => p.negeri === r.negeri && p.daerah === r.daerah)],
    ['negeri', (r) => negeriPO.includes(r.negeri)],
    ['kebangsaan', () => true],
  ];
  for (const [nama, f] of aras) {
    const rr = calon.filter(f);
    if (!rr.length) continue;
    const tahun = Math.max(...rr.map((r) => r.tahun));
    const t = rr.filter((r) => r.tahun === tahun);
    const o = {
      margin: k,
      label: MARGIN[k].label,
      teks: MARGIN[k].teks,
      median: median(t.map((r) => r[k].median)),
      min: median(t.map((r) => r[k].min)),
      maks: median(t.map((r) => r[k].maks)),
      aras: nama,
      tahun,
      bilDaerah: t.length,
      daerah: [...new Set(t.map((r) => r.daerahAsal))].sort(),
    };
    o.luarJulat = o.median < o.min || o.median > o.maks || t.some((r) => r[k].luarJulat);
    return o;
  }
  return null;
}

// Tiga harga (cadangan, bawah, atas) daripada asas / (1 + margin%/100). Null jika penyebut <= 0.
function tigaHarga(asas, m) {
  const bahagi = (p) => (1 + p / 100 > 0 ? rm2(asas / (1 + p / 100)) : null);
  const o = { cadangan: bahagi(m.median), bawah: bahagi(m.maks), atas: bahagi(m.min) };
  return fin(o.cadangan) && fin(o.bawah) && fin(o.atas) ? o : null;
}
const ringkasMargin = (m) =>
  m && {
    margin: m.margin,
    label: m.label,
    teks: m.teks,
    median: m.median,
    min: m.min,
    maks: m.maks,
    aras: m.aras,
    tahun: m.tahun,
    bilDaerah: m.bilDaerah,
    daerah: m.daerah,
    luarJulat: m.luarJulat,
  };

// ami = harga AMI Borong (RM); margin = { AB_FB, FB_FL, AB_AL } (hasil pilihMargin atau null).
function kiraCadanganMaster({ ami, margin = {} }) {
  const out = { jualan: null, belian: null, marginKasar: null, nota: [] };
  if (!fin(ami) || ami <= 0) {
    out.nota.push('Tiada harga AMI Borong bulan terkini (jadual Master) bagi varieti ini.');
    return out;
  }
  const AMI = rm2(ami);
  const { AB_FB, FB_FL, AB_AL } = margin;
  // 1. Jualan
  if (AB_FB) {
    const h = tigaHarga(AMI, AB_FB);
    if (h)
      out.jualan = {
        ...h,
        asas: AMI,
        asasLabel: 'AMI Borong',
        margin: ringkasMargin(AB_FB),
        formula: 'AMI Borong / (1 + margin AMI Borong → FIS Borong / 100)',
      };
    else out.nota.push('Jualan: margin AMI Borong → FIS Borong tidak sah (≤ −100%).');
  } else out.nota.push('Jualan: tiada margin AMI Borong → FIS Borong dalam jadual rujukan.');
  if (out.jualan && AB_FB.luarJulat)
    out.nota.push(
      'Amaran: Median margin AMI Borong → FIS Borong di luar julat Min–Max dalam fail rujukan.',
    );
  // 2. Belian utama
  let sebab = null;
  if (!FB_FL) sebab = 'tiada margin FIS Borong → FIS Ladang';
  else if (!out.jualan) sebab = 'harga cadangan jualan tiada';
  else if (FB_FL.median < 0)
    sebab = `median margin FIS Borong → FIS Ladang negatif (${FB_FL.median.toFixed(1)}%)`;
  if (!sebab) {
    const base = out.jualan.cadangan;
    const h = tigaHarga(base, FB_FL);
    if (h)
      out.belian = {
        ...h,
        asas: base,
        asasLabel: 'Cadangan Jualan PO',
        formulaJenis: 'utama',
        margin: ringkasMargin(FB_FL),
        formula: 'Cadangan Jualan PO / (1 + margin FIS Borong → FIS Ladang / 100)',
      };
    else sebab = 'margin FIS Borong → FIS Ladang tidak sah (≤ −100%)';
  }
  if (out.belian && FB_FL.luarJulat)
    out.nota.push(
      'Amaran: Median margin FIS Borong → FIS Ladang di luar julat Min–Max dalam fail rujukan.',
    );
  // 3. Belian sandaran
  if (!out.belian) {
    if (FB_FL && FB_FL.median < 0)
      out.nota.push(
        `Amaran: formula utama belian ditolak kerana median margin FIS Borong → FIS Ladang negatif (${FB_FL.median.toFixed(1)}%).`,
      );
    const h = AB_AL ? tigaHarga(AMI, AB_AL) : null;
    if (h) {
      out.belian = {
        ...h,
        asas: AMI,
        asasLabel: 'AMI Borong',
        formulaJenis: 'sandaran',
        sebabSandaran: sebab,
        margin: ringkasMargin(AB_AL),
        formula: 'AMI Borong / (1 + margin AMI Borong → AMI Ladang / 100)',
      };
      if (!(FB_FL && FB_FL.median < 0))
        out.nota.push(`Belian: formula sandaran digunakan (${sebab}).`);
      if (out.jualan && out.belian.cadangan > out.jualan.cadangan)
        out.nota.push(
          'Amaran: cadangan belian (formula sandaran) melebihi cadangan jualan; semak margin rujukan.',
        );
      if (AB_AL.luarJulat)
        out.nota.push(
          'Amaran: Median margin AMI Borong → AMI Ladang di luar julat Min–Max dalam fail rujukan.',
        );
    } else
      out.nota.push(
        `Belian: tiada cadangan (${sebab}; ${AB_AL ? 'margin AMI Borong → AMI Ladang tidak sah' : 'tiada margin AMI Borong → AMI Ladang'}).`,
      );
  }
  // 4. Margin kasar (formula utama sahaja)
  if (out.belian && out.belian.formulaJenis === 'utama' && out.jualan) {
    const rm = rm2(out.jualan.cadangan - out.belian.cadangan);
    const pct = out.belian.cadangan > 0 ? (rm / out.belian.cadangan) * 100 : null;
    const amaran = fin(pct) && Math.round(pct * 100) / 100 < AMBANG_MARGIN_KASAR;
    out.marginKasar = { rm, pct: fin(pct) ? rm2(pct) : null, amaran };
    if (amaran)
      out.nota.push(
        rm < 0
          ? 'Amaran: margin kasar negatif (cadangan jualan di bawah cadangan belian).'
          : `Amaran: margin kasar kurang daripada ${AMBANG_MARGIN_KASAR}%.`,
      );
  }
  return out;
}

module.exports = {
  MARGIN,
  FAIL_MEDIAN,
  FAIL_MINMAKS,
  AMBANG_MARGIN_KASAR,
  norm,
  rm2,
  parseCsv,
  normNegeri,
  median,
  idFailFolder,
  gabungRujukan,
  pilihMargin,
  tigaHarga,
  kiraCadanganMaster,
};
