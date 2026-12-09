'use strict';
// Ujian Cadangan Harga Belian/Jualan PO (versi 2):
//  - lib/services/margin-kira.js: parse CSV, ID fail folder Drive, gabung Median + Min Max, pilih margin
//    (daerah > negeri > kebangsaan, tahun terkini, median merentas daerah), formula pengguna.
//  - lib/services/master-ami.js: baris DAX -> cache, purata AMI Borong (PO > negeri > kebangsaan).
//  - lib/services/margin-rujukan.js: jawab() dengan fixture sebenar.
// Tiada rangkaian. Jalankan: node --no-warnings tests/api/margin-unit.js
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const M = require('../../lib/services/margin-kira.js');
const MA = require('../../lib/services/master-ami.js');

const FX = path.join(__dirname, '..', 'fixtures');
const senarai = [];
const ok = (n, f) => senarai.push([n, f]);

ok('parseCsv: kepala, baris dan medan berpetikan', () => {
  const p = M.parseCsv('\uFEFFa,b,c\n1,"x, y",3\n');
  assert.deepStrictEqual(p.kepala, ['a', 'b', 'c']);
  assert.deepStrictEqual(p.baris[0], ['1', 'x, y', '3']);
});
ok('normNegeri: Selangor/WP dipecah ikut daerah', () => {
  const g = 'Selangor & Wilayah Persekutuan Kuala Lumpur & Putrajaya';
  assert.strictEqual(M.normNegeri(g, 'Kuala Lumpur'), 'KUALA LUMPUR');
  assert.strictEqual(M.normNegeri(g, 'Petaling'), 'SELANGOR');
  assert.strictEqual(M.normNegeri(g, ''), 'SELANGOR');
  assert.strictEqual(M.normNegeri('W.P. Labuan', ''), 'LABUAN');
});
ok('idFailFolder: nama fail -> ID daripada HTML embeddedfolderview', () => {
  const html =
    '<div class="flip-entry"><a href="https://drive.google.com/file/d/AbC_1-x/view?usp=drive_web" target="_blank">' +
    '<div class="flip-entry-info"><div class="flip-entry-title">Median Margin 2024-2026.csv</div></div></a></div>' +
    '<div class="flip-entry"><a href="https://drive.google.com/file/d/ZZ9/view?usp=drive_web" target="_blank">' +
    '<div class="flip-entry-info"><div class="flip-entry-title">Min Max Margin 2024-2026.csv</div></div></a></div>';
  assert.deepStrictEqual(M.idFailFolder(html), {
    'Median Margin 2024-2026.csv': 'AbC_1-x',
    'Min Max Margin 2024-2026.csv': 'ZZ9',
  });
  assert.deepStrictEqual(M.idFailFolder('<html></html>'), {});
});

const KM =
  'Tahun,Jenis Komoditi,Margin Jenis Komoditi,Negeri,Daerah,Median Margin Borong AMI_Borong FIS (%),Median Margin Borong AMI_Ladang AMI (%),Median Margin Borong FIS_Ladang FIS (%)';
const KX =
  'Tahun,Jenis Komoditi,Margin Jenis Komoditi,Negeri,Daerah,Min Margin Borong AMI_Borong FIS (%),Max Margin Borong AMI_Borong FIS (%),Min Margin Borong AMI_Ladang AMI (%),Max Margin Borong AMI_Ladang AMI (%),Min Margin Borong FIS_Ladang FIS (%),Max Margin Borong FIS_Ladang FIS (%)';
const gabung = (med, mm) =>
  M.gabungRujukan(M.parseCsv([KM, ...med].join('\n')), M.parseCsv([KX, ...mm].join('\n')));
ok('gabungRujukan: Median + Min/Max digabung; tidak lengkap dilaporkan; luar julat ditanda', () => {
  const { rekod, tidakLengkap } = gabung(
    ['2026,CILI,CILI MERAH,Pahang,Kuantan,20,30,', '2026,CILI,CILI MERAH,Perak,Kinta,,50,'],
    [
      '2026,CILI,CILI MERAH,Pahang,Kuantan,5,40,10,20,1,2',
      '2026,CILI,CILI MERAH,Perak,Kinta,,,,,,',
    ],
  );
  assert.strictEqual(rekod.length, 1);
  const r = rekod[0];
  assert.strictEqual(r.mjk, 'CILI MERAH');
  assert.strictEqual(r.negeri, 'PAHANG');
  assert.deepStrictEqual(r.AB_FB, { median: 20, min: 5, maks: 40, luarJulat: false });
  assert.strictEqual(r.AB_AL.luarJulat, true); // 30 di luar 10..20
  assert.ok(!r.FB_FL); // min/max tanpa median
  assert.ok(tidakLengkap.some((x) => x.margin === 'FB_FL' && x.daerah === 'Kuantan'));
  assert.ok(tidakLengkap.some((x) => x.margin === 'AB_AL' && x.daerah === 'Kinta'));
});
ok('gabungRujukan: lajur tiada -> ralat jelas', () => {
  assert.throws(
    () => M.gabungRujukan(M.parseCsv('Tahun,Daerah\n2026,X'), M.parseCsv(KX)),
    /Median Margin 2024-2026\.csv: lajur tiada/,
  );
});
ok('fixture CSV sebenar (sampel folder Drive): digabung, nilai dalam peratus', () => {
  const med = M.parseCsv(fs.readFileSync(path.join(FX, 'margin-median-sampel.csv'), 'utf8'));
  const mm = M.parseCsv(fs.readFileSync(path.join(FX, 'margin-minmaks-sampel.csv'), 'utf8'));
  const { rekod } = M.gabungRujukan(med, mm);
  assert.ok(rekod.length > 50);
  const bayam = rekod.find(
    (r) => r.mjk === 'BAYAM' && r.daerah === 'SEBERANG PERAI TENGAH' && r.tahun === 2026,
  );
  assert.ok(bayam && bayam.AB_FB && bayam.AB_FB.median > 50, 'BAYAM SPT 2026 AB_FB (peratus)');
});

const PAS = [
  { negeri: 'PAHANG', daerah: 'KUANTAN' },
  { negeri: 'PAHANG', daerah: 'PEKAN' },
];
ok('pilihMargin: daerah PO > negeri > kebangsaan; tahun terkini; median merentas daerah', () => {
  const { rekod } = gabung(
    [
      '2026,CILI,CILI MERAH,Kedah,Kota Setar,10,,',
      '2026,CILI,CILI MERAH,Perak,Kinta,30,,',
      '2025,CILI,CILI MERAH,Pahang,Maran,50,,',
      '2024,CILI,CILI MERAH,Pahang,Kuantan,70,,',
      '2025,CILI,CILI MERAH,Pahang,Pekan,90,,',
    ],
    [
      '2026,CILI,CILI MERAH,Kedah,Kota Setar,0,20,,,,',
      '2026,CILI,CILI MERAH,Perak,Kinta,20,40,,,,',
      '2025,CILI,CILI MERAH,Pahang,Maran,40,60,,,,',
      '2024,CILI,CILI MERAH,Pahang,Kuantan,60,80,,,,',
      '2025,CILI,CILI MERAH,Pahang,Pekan,80,100,,,,',
    ],
  );
  const o = { mjk: 'CILI MERAH', pasangan: PAS, negeriPO: ['PAHANG'] };
  let m = M.pilihMargin(rekod, 'AB_FB', o);
  assert.strictEqual(m.aras, 'daerah');
  assert.strictEqual(m.tahun, 2025); // Pekan 2025 lebih baharu daripada Kuantan 2024
  assert.strictEqual(m.median, 90);
  m = M.pilihMargin(rekod, 'AB_FB', { ...o, pasangan: [] });
  assert.strictEqual(m.aras, 'negeri');
  assert.strictEqual(m.tahun, 2025);
  assert.strictEqual(m.median, 70); // median(50, 90)
  assert.strictEqual(m.bilDaerah, 2);
  m = M.pilihMargin(rekod, 'AB_FB', { ...o, pasangan: [], negeriPO: ['JOHOR'] });
  assert.strictEqual(m.aras, 'kebangsaan');
  assert.strictEqual(m.tahun, 2026);
  assert.deepStrictEqual([m.median, m.min, m.maks], [20, 10, 30]);
  assert.strictEqual(M.pilihMargin(rekod, 'FB_FL', o), null);
  assert.strictEqual(M.pilihMargin(rekod, 'AB_FB', { ...o, mjk: 'TIADA' }), null);
});

const mg = (median, min, maks, k = 'AB_FB') => ({
  margin: k,
  label: M.MARGIN[k].label,
  teks: M.MARGIN[k].teks,
  median,
  min,
  maks,
  aras: 'daerah',
  tahun: 2026,
  bilDaerah: 1,
  daerah: ['X'],
  luarJulat: median < min || median > maks,
});
ok(
  'kiraCadanganMaster: contoh kerja AMI 3.50, Median 20, Maks 40, Min 5 -> 2.92 / 2.50 / 3.33',
  () => {
    const r = M.kiraCadanganMaster({ ami: 3.5, margin: { AB_FB: mg(20, 5, 40) } });
    assert.deepStrictEqual([r.jualan.cadangan, r.jualan.bawah, r.jualan.atas], [2.92, 2.5, 3.33]);
    assert.strictEqual(r.jualan.asas, 3.5);
  },
);
ok('kiraCadanganMaster: belian utama guna Base = cadangan jualan dibundarkan; margin kasar', () => {
  const r = M.kiraCadanganMaster({
    ami: 3.5,
    margin: { AB_FB: mg(20, 5, 40), FB_FL: mg(10, 5, 20, 'FB_FL'), AB_AL: mg(50, 40, 60, 'AB_AL') },
  });
  assert.strictEqual(r.belian.formulaJenis, 'utama');
  assert.strictEqual(r.belian.asas, 2.92);
  // 2.92/1.10 = 2.6545 -> 2.65; 2.92/1.20 = 2.4333 -> 2.43; 2.92/1.05 = 2.7809 -> 2.78
  assert.deepStrictEqual([r.belian.cadangan, r.belian.bawah, r.belian.atas], [2.65, 2.43, 2.78]);
  assert.deepStrictEqual(r.marginKasar, { rm: 0.27, pct: 10.19, amaran: false });
});
ok(
  'kiraCadanganMaster: tiga syarat sandaran (FIS tiada, jualan tiada, median FB_FL negatif)',
  () => {
    const AB_AL = mg(50, 40, 60, 'AB_AL');
    // (a) margin FIS tiada
    let r = M.kiraCadanganMaster({ ami: 3, margin: { AB_FB: mg(20, 5, 40), AB_AL } });
    assert.strictEqual(r.belian.formulaJenis, 'sandaran');
    assert.deepStrictEqual([r.belian.cadangan, r.belian.bawah, r.belian.atas], [2, 1.88, 2.14]);
    assert.strictEqual(r.belian.asas, 3);
    assert.strictEqual(r.marginKasar, null);
    // (b) jualan tiada
    r = M.kiraCadanganMaster({ ami: 3, margin: { FB_FL: mg(10, 5, 20, 'FB_FL'), AB_AL } });
    assert.strictEqual(r.jualan, null);
    assert.strictEqual(r.belian.formulaJenis, 'sandaran');
    assert.match(r.belian.sebabSandaran, /jualan tiada/);
    // (c) median FB_FL negatif -> utama ditolak dengan amaran
    r = M.kiraCadanganMaster({
      ami: 3,
      margin: { AB_FB: mg(20, 5, 40), FB_FL: mg(-5, -10, 5, 'FB_FL'), AB_AL },
    });
    assert.strictEqual(r.belian.formulaJenis, 'sandaran');
    assert.ok(r.nota.some((n) => /formula utama belian ditolak.*negatif/.test(n)));
    // sandaran tiada margin AB_AL -> tiada belian
    r = M.kiraCadanganMaster({ ami: 3, margin: { AB_FB: mg(20, 5, 40) } });
    assert.strictEqual(r.belian, null);
    assert.ok(r.nota.some((n) => /Belian: tiada cadangan/.test(n)));
  },
);
ok(
  'kiraCadanganMaster: amaran margin kasar pada 4.9%, tiada pada 5.0%, amaran jika negatif',
  () => {
    const kes = (fb) =>
      M.kiraCadanganMaster({
        ami: 12,
        margin: { AB_FB: mg(20, 20, 20), FB_FL: mg(fb, fb, fb, 'FB_FL') },
      });
    // jualan 10.00; FB_FL 5.0 -> belian 9.52, RM 0.48, 5.04% (tiada amaran)
    let r = kes(5);
    assert.strictEqual(r.jualan.cadangan, 10);
    assert.deepStrictEqual(r.marginKasar, { rm: 0.48, pct: 5.04, amaran: false });
    // FB_FL 4.9 -> belian 9.53, RM 0.47, 4.93% (amaran)
    r = kes(4.9);
    assert.strictEqual(r.marginKasar.amaran, true);
    assert.ok(r.nota.some((n) => /kurang daripada 5%/.test(n)));
    // belian tepat 5.0%: jualan 10.50, FB_FL 5 -> belian 10.00, RM 0.50, 5.00% (tiada amaran)
    r = M.kiraCadanganMaster({
      ami: 12.6,
      margin: { AB_FB: mg(20, 20, 20), FB_FL: mg(5, 5, 5, 'FB_FL') },
    });
    assert.deepStrictEqual(r.marginKasar, { rm: 0.5, pct: 5, amaran: false });
    // FB_FL 0 -> margin 0% (amaran); negatif tidak sampai ke sini (sandaran) - uji melalui fungsi RM negatif
    r = kes(0);
    assert.strictEqual(r.marginKasar.amaran, true);
  },
);
ok('kiraCadanganMaster: AMI tiada -> tiada cadangan; margin <= -100% ditolak', () => {
  let r = M.kiraCadanganMaster({ ami: null, margin: { AB_FB: mg(20, 5, 40) } });
  assert.strictEqual(r.jualan, null);
  assert.strictEqual(r.belian, null);
  assert.match(r.nota[0], /Tiada harga AMI Borong/);
  r = M.kiraCadanganMaster({ ami: 3, margin: { AB_FB: mg(20, 5, -100) } });
  assert.strictEqual(r.jualan, null);
  assert.ok(r.nota.some((n) => /tidak sah/.test(n)));
});

// ---- master-ami ----
const D = (po, negeri, v, unit, t, b, j, n) => ({
  'Master[Pusat Operasi]': po,
  'Master[Negeri]': negeri,
  'Master[Varieti]': v,
  'Master[Unit]': unit,
  'Master[Tahun]': t,
  'Master[Bulan No]': b,
  '[jumlah]': j,
  '[n]': n,
});
const CACHE = MA.bangunCache(
  [
    D('PO A', 'Pahang', 'CILI MERAH', 'KILOGRAM', 2026, 10, 60, 6),
    D('PO A', 'Pahang', 'CILI MERAH', 'KILOGRAM', 2026, 9, 40, 4),
    D('PO B', 'Pahang', 'CILI MERAH', 'KILOGRAM', 2026, 11, 30, 3),
    D('PO B', 'Pahang', 'CILI MERAH', 'KILOGRAM', 2026, 11, 0, 0), // n 0 diabaikan
    D(
      'PO C',
      'Selangor & Wilayah Persekutuan Kuala Lumpur & Putrajaya',
      'CILI MERAH',
      'KILOGRAM',
      2026,
      12,
      50,
      5,
    ),
    D(
      'PO C',
      'Selangor & Wilayah Persekutuan Kuala Lumpur & Putrajaya',
      'CILI MERAH',
      'GRAM',
      2026,
      12,
      1,
      1,
    ),
  ],
  [{ '[Varieti]': 'Cili Merah (Import)', '[Margin Jenis Komoditi]': 'CILI MERAH' }],
  { dataset: 'FIS Version 2.1', dimuatPada: '2026-12-06T00:00:00Z' },
);
ok('bangunCache: baris padat, bulan terkini, mapping varieti -> Margin Jenis Komoditi', () => {
  assert.strictEqual(CACHE.baris.length, 5);
  assert.strictEqual(CACHE.sumber.bulanTerkini, '2026-12');
  assert.deepStrictEqual(CACHE.po, ['PO A', 'PO B', 'PO C']);
  assert.strictEqual(MA.mjkUntuk(CACHE, 'CILI MERAH (IMPORT)'), 'CILI MERAH');
  assert.strictEqual(MA.mjkUntuk(CACHE, 'TIADA'), null);
});
ok('hargaAmi: bulan terkini PO; sandaran negeri dan kebangsaan; unit dominan', () => {
  let h = MA.hargaAmi(CACHE, 'cili merah', { fisNama: ['PO A'], negeri: ['PAHANG'] });
  assert.deepStrictEqual([h.aras, h.bulan, h.harga, h.n], ['po', '2026-10', 10, 6]);
  // gabungan nama FIS (cth. Kota Samarahan): PO A + PO B -> bulan terkini 2026-11 (PO B)
  h = MA.hargaAmi(CACHE, 'CILI MERAH', { fisNama: ['PO A', 'PO B'], negeri: ['PAHANG'] });
  assert.deepStrictEqual([h.aras, h.bulan, h.harga], ['po', '2026-11', 10]);
  h = MA.hargaAmi(CACHE, 'CILI MERAH', { fisNama: ['PO X'], negeri: ['PAHANG'] });
  assert.deepStrictEqual([h.aras, h.bulan, h.harga, h.bilPo], ['negeri', '2026-11', 10, 1]);
  h = MA.hargaAmi(CACHE, 'CILI MERAH', { fisNama: ['PO X'], negeri: ['SELANGOR'] });
  assert.deepStrictEqual(
    [h.aras, h.bulan, h.harga, h.unit, h.n],
    ['negeri', '2026-12', 10, 'KILOGRAM', 5],
  );
  h = MA.hargaAmi(CACHE, 'CILI MERAH', { fisNama: [], negeri: ['JOHOR'] });
  assert.strictEqual(h.aras, 'kebangsaan');
  assert.strictEqual(h.bulan, '2026-12');
  assert.strictEqual(MA.hargaAmi(CACHE, 'TIMUN', { fisNama: ['PO A'], negeri: [] }), null);
});

// ---- margin-rujukan.jawab dengan fixture sebenar ----
process.env.MASTER_AMI_FILE = path.join(FX, 'master-ami-borong.json');
process.env.MARGIN_RUJUKAN_FILE = path.join(FX, 'margin-rujukan.json');
process.env.SISDA_FILE = path.join(FX, 'tiada-sisda.json');
const R = require('../../lib/services/margin-rujukan.js');
const C = R.bacaCache();
ok('jawab: PO dengan data (Perai, Bayam) -> versi 2, AMI aras PO, jualan + belian', () => {
  const j = R.jawab(C, { po: 'penang', variety: 'BAYAM' });
  assert.strictEqual(j.versi, 2);
  assert.strictEqual(j.mjk, 'BAYAM');
  assert.strictEqual(j.harga.amiBorong.aras, 'po');
  assert.ok(j.jualan && j.jualan.margin.aras === 'daerah');
  assert.ok(j.belian);
  assert.strictEqual(j.sumber.master.dataset, 'FIS Version 2.1');
  assert.ok(j.sumber.margin.fail.some((f) => f.nama === 'Median Margin 2024-2026.csv'));
});
ok('jawab: PO tanpa data Master (Dengkil) -> sandaran negeri dengan nota', () => {
  const j = R.jawab(C, { po: 'selangor', variety: 'SAWI HIJAU (TANAH RENDAH)' });
  assert.strictEqual(j.mjk, 'SAWI HIJAU');
  assert.strictEqual(j.harga.amiBorong.aras, 'negeri');
  assert.ok(j.nota.some((n) => /purata negeri PO digunakan/.test(n)));
});
ok('jawab: varieti tiada mapping / tiada margin -> tiada cadangan dengan sebab', () => {
  let j = R.jawab(C, { po: 'penang', variety: 'TIMUN SUSU' });
  assert.strictEqual(j.mjk, null);
  assert.strictEqual(j.jualan, null);
  assert.ok(j.nota.some((n) => /tiada dalam jadual mapping/.test(n)));
  j = R.jawab(C, { po: 'kelantan', variety: 'DAGING LEMBU PEJAL' });
  assert.strictEqual(j.mjk, 'DAGING LEMBU');
  assert.strictEqual(j.belian, null);
  assert.ok(j.nota.some((n) => /Tiada margin rujukan bagi "DAGING LEMBU"/.test(n)));
});
ok('jawab: harga AMI kebangsaan bila negeri PO tiada data', () => {
  const MAc = JSON.parse(fs.readFileSync(process.env.MASTER_AMI_FILE, 'utf8'));
  const j = R.jawab(
    C,
    { po: 'penang', variety: 'BAYAM' },
    { mst: { ...MAc, negeri: MAc.negeri.map(() => 'LAIN'), po: MAc.po.map(() => 'LAIN') } },
  );
  assert.strictEqual(j.harga.amiBorong.aras, 'kebangsaan');
  assert.ok(j.nota.some((n) => /purata kebangsaan digunakan/.test(n)));
});

let gagal = 0;
for (const [n, f] of senarai) {
  try {
    f();
    console.log('ok   ' + n);
  } catch (e) {
    gagal++;
    console.log(
      'GAGAL ' +
        n +
        '\n     ' +
        String(e.stack || e)
          .split('\n')
          .slice(0, 3)
          .join('\n     '),
    );
  }
}
console.log(`\n${senarai.length - gagal}/${senarai.length} ujian margin-unit lulus`);
process.exitCode = gagal ? 1 : 0;
