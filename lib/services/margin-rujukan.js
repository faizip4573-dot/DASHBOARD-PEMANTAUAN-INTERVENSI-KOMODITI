'use strict';
// /api/margin (versi 2): Harga Cadangan Belian PO (ladang) dan Jualan PO (borong).
//  - AMI Borong: data/processed/master-ami-borong.json (npm run master:ambil; jadual Master, FIS Version 2.1)
//  - Margin (%): data/processed/margin-rujukan.json (npm run margin:ambil; folder Drive "Jadual Rujukan Margin")
//  - Varieti -> Margin Jenis Komoditi: jadual 'mapping komoditi ami-fis' (disimpan dalam cache Master)
// Unjuran SISDA (kad berasingan) masih menggunakan bulan data DB Harga.
const fs = require('node:fs');
const path = require('node:path');
const util = require('./util-rangkaian.js');
const kira = require('./harga-db-kira.js');
const M = require('./margin-kira.js');
const MA = require('./master-ami.js');
const pemetaanPo = require('./pemetaan-po.js');
const DATA_DIR = require('./laluan-data.js');

const laluan = () => process.env.MARGIN_RUJUKAN_FILE || path.join(DATA_DIR, 'margin-rujukan.json');
const laluanMaster = () =>
  process.env.MASTER_AMI_FILE || path.join(DATA_DIR, 'master-ami-borong.json');
const laluanSisda = () => process.env.SISDA_FILE || path.join(DATA_DIR, 'sisda-unjuran.json');
// Baca JSON dengan memo mtime (fail dikemas kini oleh skrip luar talian tanpa mulakan semula pelayan).
function pembaca(laluanFn) {
  let memo = null;
  return () => {
    const f = laluanFn();
    let mtime = 0;
    try {
      mtime = fs.statSync(f).mtimeMs;
    } catch {
      return null;
    }
    if (memo && memo.f === f && memo.mtime === mtime) return memo.data;
    const data = util.bacaJson(f);
    memo = { f, mtime, data };
    return data;
  };
}
const bacaCache = pembaca(laluan);
const bacaMaster = pembaca(laluanMaster);
const bacaSisda = pembaca(laluanSisda);

const bulanSeterus = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
};
// Harga unjuran SISDA satu bulan selepas bulan data AMI terkini, aras negeri PO, bagi ladang/borong/runcit.
function unjuranSisda(negeri, variety, bulanAmi) {
  const sd = bacaSisda();
  if (!sd || !bulanAmi) return { bulan: bulanAmi ? bulanSeterus(bulanAmi) : null, ada: false };
  const bulan = bulanSeterus(bulanAmi);
  const ambil = (pr) => {
    const x = (sd.siri[pr + '|' + negeri + '|' + variety] || {})[bulan];
    return x ? { harga: x.h, mape: x.mape } : null;
  };
  const o = {
    bulan,
    negeri,
    ladang: ambil('LADANG'),
    borong: ambil('BORONG'),
    runcit: ambil('RUNCIT'),
  };
  o.ada = !!(o.ladang || o.borong || o.runcit);
  o.dijana = sd.sumber && sd.sumber.dijana;
  o.bulanAkhirData = sd.bulanAkhir;
  return o;
}
const RE_TEKS = /^[\p{L}\p{N} .,()&'/\-[\]]{1,100}$/u;
function sahkanParam(sp) {
  const kenal = new Set(['po', 'variety']);
  for (const k of sp.keys())
    if (!kenal.has(k)) return { ralat: 'Parameter tidak dikenali: ' + k.slice(0, 30) };
  const po = sp.get('po');
  const pem = pemetaanPo.muat();
  if (!po || !pem.ikutId[po]) return { ralat: 'Parameter po tidak sah' };
  const variety = sp.get('variety');
  if (!variety || !RE_TEKS.test(variety)) return { ralat: 'Parameter variety tidak sah' };
  return { nilai: { po, variety: kira.normNama(variety) } };
}

// c = cache margin rujukan (v2); mst = cache Master (lalai: bacaMaster()); hargaDb/hc untuk bulan unjuran SISDA.
function jawab(c, { po, variety }, { hargaDb, hc, mst = bacaMaster() } = {}) {
  const pem = pemetaanPo.muat();
  const p = pem.ikutId[po];
  // Bulan unjuran: bulan data DB Harga minggu terkini (seperti kad harga semasa)
  const bulanDb = (() => {
    if (!hargaDb || !hc || !hc.ringkas) return null;
    const aras = p.utama ? 'po' : 'po_tambahan';
    for (const peringkat of ['LADANG', 'BORONG']) {
      const r = hargaDb.jawabHarga(hc, { peringkat, aras, po, variety, arah: 'dua' });
      const b = (r.baris || []).find((x) => x.po === po && x.harga != null);
      if (b && b.minggu && b.minggu.akhir) return String(b.minggu.akhir).slice(0, 7);
    }
    return String((hc.meta && hc.meta.tarikhTerkini) || '').slice(0, 7) || null;
  })();
  const nota = [];
  const mjk = MA.mjkUntuk(mst, variety);
  const ami = mst
    ? MA.hargaAmi(mst, variety, {
        fisNama: [p.fisNama, ...(p.fisGabungan || [])],
        negeri: p.negeriSemua,
      })
    : null;
  if (!mst)
    nota.push('Data AMI Borong (jadual Master) belum tersedia; jalankan npm run master:ambil.');
  let cad = { jualan: null, belian: null, marginKasar: null, nota: [] };
  const margin = {};
  if (!mjk)
    nota.push('Varieti ini tiada dalam jadual mapping komoditi AMI-FIS (Margin Jenis Komoditi).');
  else {
    const opsi = { mjk, pasangan: p.pasangan, negeriPO: p.negeriSemua };
    for (const k of Object.keys(M.MARGIN)) margin[k] = M.pilihMargin(c.rekod || [], k, opsi);
    if (!Object.values(margin).some(Boolean))
      nota.push(`Tiada margin rujukan bagi "${mjk}" dalam jadual Median / Min Max Margin.`);
    cad = M.kiraCadanganMaster({ ami: ami && ami.harga, margin });
  }
  if (ami && ami.aras !== 'po')
    nota.push(
      `Harga AMI Borong PO ini tiada dalam Master; purata ${ami.aras === 'negeri' ? 'negeri PO' : 'kebangsaan'} digunakan.`,
    );
  return {
    versi: 2,
    po,
    poNama: p.nama,
    variety,
    mjk,
    harga: {
      amiBorong: ami
        ? {
            harga: M.rm2(ami.harga),
            bulan: ami.bulan,
            aras: ami.aras,
            n: ami.n,
            unit: ami.unit,
            bilPo: ami.bilPo,
          }
        : null,
    },
    jualan: cad.jualan,
    belian: cad.belian,
    marginKasar: cad.marginKasar,
    nota: [...nota, ...cad.nota],
    unjuran: unjuranSisda(p.negeri, variety, bulanDb),
    sumber: {
      master: mst ? mst.sumber : null,
      margin: c.sumber,
      tahunMargin: c.tahun,
    },
  };
}
module.exports = { bacaCache, bacaMaster, sahkanParam, jawab, laluan, laluanMaster };
