'use strict';
// Muat turun jadual margin rujukan terus daripada folder Google Drive awam "Jadual Rujukan Margin":
//   "Median Margin 2024-2026.csv" + "Min Max Margin 2024-2026.csv" (fail Margin 2024/2025/2026 belum digunakan).
// ID fail dicari daripada senarai folder setiap kali dijalankan (fail yang dikemas kini dalam folder terus diguna).
// Tulis data/processed/margin-rujukan.json (versi 2) untuk /api/margin.
// ID folder: MARGIN_RUJUKAN_FOLDER_ID (.env) atau lalai di bawah. Guna: npm run margin:ambil
const fs = require('node:fs');
const path = require('node:path');
const M = require('../lib/services/margin-kira.js');
const pemetaanPo = require('../lib/services/pemetaan-po.js');
const DATA_DIR = require('../lib/services/laluan-data.js');
const ROOT = path.join(__dirname, '..');
try {
  process.loadEnvFile(path.join(ROOT, '.env'));
} catch (_) {}
const FOLDER_LALAI = '1xu-v9b-cmZw5zId-evm_8_zdaEY2JetD';
const FAIL = process.env.MARGIN_RUJUKAN_FILE || path.join(DATA_DIR, 'margin-rujukan.json');

async function ambilDenganCuba(url, label) {
  for (let cuba = 0; ; cuba++) {
    try {
      const r = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(30000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r;
    } catch (e) {
      if (cuba >= 2) throw new Error(`${label} gagal: ${e.message}`);
      await new Promise((s) => setTimeout(s, 1500 * (cuba + 1)));
    }
  }
}
async function senaraiFolder(folderId) {
  const r = await ambilDenganCuba(
    'https://drive.google.com/embeddedfolderview?id=' + encodeURIComponent(folderId),
    'Senarai folder Google Drive',
  );
  const fail = M.idFailFolder(await r.text());
  if (!Object.keys(fail).length)
    throw new Error('Folder Google Drive kosong atau bukan awam; semak tetapan kongsi folder');
  return fail;
}
async function muatTurun(id) {
  const r = await ambilDenganCuba(
    'https://drive.google.com/uc?export=download&id=' + encodeURIComponent(id),
    'Muat turun Google Drive',
  );
  const jenis = r.headers.get('content-type') || '';
  const teks = await r.text();
  if (/text\/html/i.test(jenis) || /^\s*</.test(teks))
    throw new Error(
      'Google Drive memulangkan halaman HTML (fail bukan awam atau perlu pengesahan); semak tetapan kongsi',
    );
  return teks;
}

async function utama() {
  const folderId = process.env.MARGIN_RUJUKAN_FOLDER_ID || FOLDER_LALAI;
  const fail = await senaraiFolder(folderId);
  const hilang = [M.FAIL_MEDIAN, M.FAIL_MINMAKS].filter((n) => !fail[n]);
  if (hilang.length)
    throw new Error(
      `Fail tiada dalam folder: ${hilang.join(', ')} (ada: ${Object.keys(fail).join(', ')})`,
    );
  const [tMed, tMm] = await Promise.all([
    muatTurun(fail[M.FAIL_MEDIAN]),
    muatTurun(fail[M.FAIL_MINMAKS]),
  ]);
  const pem = pemetaanPo.muat();
  const aliasDb = (pem.konfig.alias && pem.konfig.alias.daerahDb) || {};
  const med = M.parseCsv(tMed),
    mm = M.parseCsv(tMm);
  const { rekod, tidakLengkap } = M.gabungRujukan(med, mm, {
    normDaerah: (d) => pemetaanPo.normDaerahDb(d, aliasDb),
  });
  const bil = Object.fromEntries(
    Object.keys(M.MARGIN).map((k) => [k, rekod.filter((r) => r[k]).length]),
  );
  const data = {
    versi: 2,
    sumber: {
      folder: 'Jadual Rujukan Margin',
      folderId,
      fail: [
        { nama: M.FAIL_MEDIAN, id: fail[M.FAIL_MEDIAN], baris: med.baris.length },
        { nama: M.FAIL_MINMAKS, id: fail[M.FAIL_MINMAKS], baris: mm.baris.length },
      ],
      dimuatPada: new Date().toISOString(),
      unit: 'peratus (%)',
    },
    bilangan: { rekod: rekod.length, ...bil, tidakLengkap: tidakLengkap.length },
    tahun: [...new Set(rekod.map((r) => r.tahun))].sort(),
    tidakLengkap,
    rekod,
  };
  fs.mkdirSync(path.dirname(FAIL), { recursive: true });
  fs.writeFileSync(FAIL, JSON.stringify(data));
  console.log(
    `Folder "${data.sumber.folder}": ${M.FAIL_MEDIAN} (${med.baris.length} baris) + ${M.FAIL_MINMAKS} (${mm.baris.length} baris). ` +
      `Rekod ${rekod.length} (AB_FB ${bil.AB_FB}, FB_FL ${bil.FB_FL}, AB_AL ${bil.AB_AL}); margin tidak lengkap ${tidakLengkap.length}; ` +
      `Margin Jenis Komoditi ${new Set(rekod.map((r) => r.mjk)).size}.`,
  );
}
if (require.main === module)
  utama().catch((e) => {
    console.error('Gagal: ' + String((e && e.message) || e).slice(0, 300));
    process.exitCode = 1;
  });
module.exports = { muatTurun, senaraiFolder };
