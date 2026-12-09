'use strict';
// Unjuran harga SISDA (Supabase jadual v3_harga_forecast_2026, aras NEGERI, peringkat LADANG/BORONG/RUNCIT) untuk
// kad "Harga Unjuran Bulan Depan" (tab Intervensi > Simulasi Margin & Harga). Tulis data/processed/sisda-unjuran.json.
// Rahsia (DB_HARGA_*) dibaca daripada .env dan tidak dicetak. Guna: npm run sisda:ambil
const fs = require('node:fs');
const path = require('node:path');
const util = require('../lib/services/util-rangkaian.js');
const kira = require('../lib/services/harga-db-kira.js');
const hargaDb = require('../lib/services/harga-db.js');
const DATA_DIR = require('../lib/services/laluan-data.js');
const ROOT = path.join(__dirname, '..');
try {
  process.loadEnvFile(path.join(ROOT, '.env'));
} catch (_) {}
const env = process.env;
const FAIL = env.SISDA_FILE || path.join(DATA_DIR, 'sisda-unjuran.json');
const tapisRahsia = (s) =>
  [env.DB_HARGA_URL, env.DB_HARGA_PUBLISHABLE_KEY]
    .filter(Boolean)
    .reduce((a, r) => a.split(r).join('***'), String(s));

async function utama() {
  const url = String(env.DB_HARGA_URL || '').replace(/\/+$/, '');
  const kunci = String(env.DB_HARGA_PUBLISHABLE_KEY || '');
  if (!url || !kunci) throw new Error('DB_HARGA_URL / DB_HARGA_PUBLISHABLE_KEY tiada dalam .env');
  const c = {
    url,
    kunci,
    fetchJson: util.fetchJson,
    timeoutMs: 30000,
    retries: 3,
    backoffMs: 1500,
  };
  const rows = await hargaDb.ambilHalaman(
    'v3_harga_forecast_2026',
    {
      select:
        'geo_name,negeri,commodity_variety_name,peringkat,forecast_year,forecast_month,forecast_price,mape,created_at',
      tapis: [
        ['analysis_level', 'eq.NEGERI'],
        ['peringkat', 'in.(LADANG,BORONG,RUNCIT)'],
      ],
      order: 'id.asc',
    },
    c,
  );
  const siri = {}; // "PERINGKAT|NEGERI|VARIETY" -> {YYYY-MM: {h, mape}}
  let dijana = null,
    bulanAwal = null,
    bulanAkhir = null;
  for (const r of rows) {
    const p = Number(r.forecast_price);
    if (!Number.isFinite(p) || p <= 0 || !r.forecast_year || !r.forecast_month) continue;
    const n = kira.normNegeri(r.geo_name || r.negeri);
    const k =
      String(r.peringkat).toUpperCase() + '|' + n + '|' + kira.normNama(r.commodity_variety_name);
    const b = r.forecast_year + '-' + String(r.forecast_month).padStart(2, '0');
    const mape = Number(r.mape);
    (siri[k] || (siri[k] = {}))[b] = {
      h: +p.toFixed(4),
      mape: Number.isFinite(mape) ? +mape.toFixed(4) : null,
    };
    if (r.created_at && (!dijana || r.created_at > dijana)) dijana = r.created_at;
    if (!bulanAkhir || b > bulanAkhir) bulanAkhir = b;
    if (!bulanAwal || b < bulanAwal) bulanAwal = b;
  }
  const data = {
    versi: 1,
    sumber: {
      jadual: 'v3_harga_forecast_2026',
      aras: 'NEGERI',
      dijana,
      dimuatPada: new Date().toISOString(),
    },
    bulanAwal,
    bulanAkhir,
    siri,
  };
  fs.mkdirSync(path.dirname(FAIL), { recursive: true });
  fs.writeFileSync(FAIL, JSON.stringify(data));
  console.log(
    `SISDA: ${rows.length} baris (NEGERI), ${Object.keys(siri).length} kunci, bulan ${bulanAwal} hingga ${bulanAkhir}.`,
  );
}
utama().catch((e) => {
  console.error('Gagal: ' + tapisRahsia((e && e.message) || e).slice(0, 300));
  process.exitCode = 1;
});
