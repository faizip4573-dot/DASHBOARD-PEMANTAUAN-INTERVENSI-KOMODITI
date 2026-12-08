'use strict';
// Ringkaskan harga AMI Borong daripada jadual Master (Power BI dataset FIS Version 2.1, PBI_DATASET_ID) dan
// jadual 'mapping komoditi ami-fis', tulis data/processed/master-ami-borong.json untuk /api/margin.
// Penapis: Sumber = Harga, Peringkat = BORONG, status Disemak atau Disahkan. Satu pertanyaan DAX setiap tahun
// (had baris executeQueries). Rahsia PBI_* dibaca daripada env/.env dan tidak dicetak. Guna: npm run master:ambil
const fs = require('node:fs');
const path = require('node:path');
const MA = require('../lib/services/master-ami.js');
const DATA_DIR = require('../lib/services/laluan-data.js');
const ROOT = path.join(__dirname, '..');
const FAIL = process.env.MASTER_AMI_FILE || path.join(DATA_DIR, 'master-ami-borong.json');
const TAHUN_MULA = 2024;

function bacaEnv() {
  const env = { ...process.env };
  try {
    for (const line of fs.readFileSync(path.join(ROOT, '.env'), 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && env[m[1]] === undefined) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  } catch (_) {}
  return env;
}
const daxTahun = (tahun) => `EVALUATE SUMMARIZECOLUMNS(
 'Master'[pusat operasi], 'Master'[negeri], 'Master'[Varieti], 'Master'[Unit], 'Master'[Tahun], 'Master'[Bulan No],
 TREATAS({"Harga"}, 'Master'[Sumber]),
 TREATAS({"BORONG"}, 'Master'[Peringkat]),
 TREATAS({"Disemak", "Disahkan"}, 'Master'[status]),
 TREATAS({${Number(tahun)}}, 'Master'[Tahun]),
 "jumlah", SUM('Master'[Harga]),
 "n", COUNTROWS('Master'))`;
const DAX_MAPPING =
  "EVALUATE SELECTCOLUMNS('mapping komoditi ami-fis 🔵', \"Varieti\", 'mapping komoditi ami-fis 🔵'[Varieti], \"Margin Jenis Komoditi\", 'mapping komoditi ami-fis 🔵'[Margin Jenis Komoditi])";

async function sambung(env) {
  const perlu = [
    'PBI_TENANT_ID',
    'PBI_CLIENT_ID',
    'PBI_CLIENT_SECRET',
    'PBI_WORKSPACE_ID',
    'PBI_DATASET_ID',
  ];
  const tiada = perlu.filter((k) => !env[k]);
  if (tiada.length) throw new Error('Tiada pembolehubah env: ' + tiada.join(', '));
  const tok = await fetch(
    `https://login.microsoftonline.com/${env.PBI_TENANT_ID}/oauth2/v2.0/token`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: env.PBI_CLIENT_ID,
        client_secret: env.PBI_CLIENT_SECRET,
        scope: 'https://analysis.windows.net/powerbi/api/.default',
      }),
      signal: AbortSignal.timeout(30000),
    },
  );
  const tj = await tok.json().catch(() => ({}));
  if (!tok.ok) throw new Error('Token gagal: HTTP ' + tok.status + ' ' + (tj.error || ''));
  const H = { Authorization: 'Bearer ' + tj.access_token, 'Content-Type': 'application/json' };
  const base = `https://api.powerbi.com/v1.0/myorg/groups/${env.PBI_WORKSPACE_ID}/datasets/${env.PBI_DATASET_ID}`;
  const ds = await fetch(base, { headers: H })
    .then((r) => r.json())
    .catch(() => ({}));
  const tanya = async (dax, label) => {
    const r = await fetch(base + '/executeQueries', {
      method: 'POST',
      headers: H,
      body: JSON.stringify({
        queries: [{ query: dax }],
        serializerSettings: { includeNulls: true },
      }),
      signal: AbortSignal.timeout(120000),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.error) throw new Error(`executeQueries (${label}) gagal: HTTP ${r.status}`);
    const t = j.results && j.results[0] && j.results[0].tables && j.results[0].tables[0];
    if (!t || t.error) throw new Error(`DAX (${label}) gagal`);
    return t.rows || [];
  };
  return { tanya, dataset: ds.name || 'FIS Version 2.1' };
}

async function utama() {
  const { tanya, dataset } = await sambung(bacaEnv());
  const tahunKini = new Date().getFullYear();
  const semua = [];
  for (let t = TAHUN_MULA; t <= tahunKini; t++) {
    const rows = await tanya(daxTahun(t), 'Master ' + t);
    if (rows.length >= 99000)
      throw new Error(
        `Tahun ${t}: ${rows.length} baris, hampir had executeQueries; pecahkan pertanyaan`,
      );
    semua.push(...rows);
  }
  const mapping = await tanya(DAX_MAPPING, 'mapping komoditi ami-fis');
  const cache = MA.bangunCache(semua, mapping, { dataset });
  if (!cache.baris.length) throw new Error('Tiada baris AMI Borong daripada Master');
  fs.mkdirSync(path.dirname(FAIL), { recursive: true });
  fs.writeFileSync(FAIL, JSON.stringify(cache));
  console.log(
    `Dataset: ${dataset}, jadual Master (AMI Borong, Disemak + Disahkan). Baris ringkasan ${cache.baris.length}, ` +
      `PO ${cache.po.length}, varieti ${cache.varieti.length}, bulan terkini ${cache.sumber.bulanTerkini}. ` +
      `Mapping varieti -> Margin Jenis Komoditi: ${Object.keys(cache.mapping).length}.`,
  );
}
if (require.main === module)
  utama().catch((e) => {
    console.error('Gagal: ' + String((e && e.message) || e).slice(0, 300));
    process.exitCode = 1;
  });
module.exports = { daxTahun, DAX_MAPPING };
