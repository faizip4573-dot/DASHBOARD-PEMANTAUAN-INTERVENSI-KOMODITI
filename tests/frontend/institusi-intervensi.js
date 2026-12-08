'use strict';
// Lapisan harga institusi pada peta Intervensi (fixture tests/fixtures/harga-db/harga-institusi.json dan
// institusi-koordinat.json, dijana oleh jana-institusi.js): penanda hanya selepas PO dipilih, Bekalan = pasar
// borong (BORONG, arah turun), Pasaran = pasar runcit (RUNCIT), warna = status terburuk, pop-up, lokasi anggaran,
// institusi tanpa koordinat disenaraikan, suis lapisan dan kiraan daerah.
// Jalankan dari root: node --no-warnings tests/frontend/institusi-intervensi.js
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const server = require('../../lib/server.js');
const { pasangSemuaCache } = require('../helpers/banjir-fixture.js');
pasangSemuaCache();
const puppeteer = require(
  path.resolve(__dirname, '../../.agents/tasks/bt/node_modules/puppeteer-core'),
);
const EDGE =
  process.env.BROWSER_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const gagal = [];
const ok = (nama, cond, info) => {
  if (!cond)
    gagal.push(nama + (info !== undefined ? ' :: ' + JSON.stringify(info).slice(0, 500) : ''));
};

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const api = async (q) => (await fetch(base + '/api/harga?' + q)).json();
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'new',
    userDataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'inst-iv-')),
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });
  const konsol = [];
  try {
    // API
    const run = await api('peringkat=RUNCIT&aras=institusi');
    const bor = await api('peringkat=BORONG&arah=turun&aras=institusi');
    const namaRun = [...new Set(run.baris.map((r) => r.institusi))].sort();
    ok(
      'API RUNCIT: dua institusi',
      namaRun.join() === 'PASAR AWAM UJI,PASAR BESAR KUANTAN',
      namaRun,
    );
    ok(
      'API: koordinat dilampir, tanpa koordinat = null',
      run.baris.some(
        (r) =>
          r.institusi === 'PASAR BESAR KUANTAN' && r.lat === 3.81 && r.lokasiStatus === 'anggaran',
      ) && run.baris.filter((r) => r.institusi === 'PASAR AWAM UJI').every((r) => r.lat == null),
    );
    ok(
      'API BORONG: pasar borong',
      bor.baris.length > 0 && bor.baris.every((r) => r.institusi === 'PASAR BORONG KUANTAN'),
    );
    const po = run.baris[0] && run.baris[0].po;
    ok('API: PO dipetakan', !!po, po);

    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 900 });
    page.on('pageerror', (e) => konsol.push('pageerror: ' + e.message));
    await page.goto(base + '/', { waitUntil: 'networkidle2', timeout: 60000 });
    await page.click('#ivTabIv');
    await page.waitForFunction(
      () => IV_TEST.ivHarga().sedia && document.querySelectorAll('#ivMap .po-marker').length > 0,
      { timeout: 30000 },
    );
    const ev = (f, ...a) => page.evaluate(f, ...a);
    const keadaan = () =>
      ev(() => ({
        n: [...document.querySelectorAll('#ivMap .iv-inst')].map((e) => ({
          id: e.dataset.ivInstitusi,
          cls: e.className,
        })),
        chip: document.getElementById('ivOutletChips').innerText,
        dist: document.getElementById('ivDistChips').innerText,
        tanpa: document.getElementById('ivUnmappedList').textContent,
        tanpaHidden: document.getElementById('ivUnmapped').hidden,
        legenda: document.getElementById('ivLegend').innerText,
      }));

    let k = await keadaan();
    ok('sebelum PO dipilih: tiada penanda institusi', k.n.length === 0, k);
    ok(
      'sebelum PO dipilih: chip arahan',
      /Pilih PO untuk melihat harga institusi/.test(k.chip),
      k.chip,
    );
    ok('legenda tiada kategori outlet dummy', !/PTK|RAKR|Agrobazaar/.test(k.legenda), k.legenda);

    // Pasaran: pasar runcit
    await ev(() => IV_TEST.dispatch('setMode', 'pengguna'));
    await ev((p) => IV_TEST.dispatch('selectPO', p), po);
    await page.waitForFunction(() => document.querySelectorAll('#ivMap .iv-inst').length > 0, {
      timeout: 15000,
    });
    k = await keadaan();
    const jangka = await ev(() => IV_TEST.institusi());
    ok(
      'Pasaran: satu penanda (institusi berkoordinat sahaja)',
      k.n.length === 1 && k.n[0].id === 'KUANTAN|PASAR BESAR KUANTAN',
      k.n,
    );
    ok(
      'Pasaran: jenis runcit, lokasi anggaran, warna = status terburuk',
      /jenis-runcit/.test(k.n[0].cls) &&
        /iv-anggaran/.test(k.n[0].cls) &&
        k.n[0].cls.includes('status-' + jangka.senarai[0].status),
      [k.n[0], jangka.senarai[0].status],
    );
    ok('Pasaran: chip Pasar Runcit (2)', /^Pasar Runcit \(2/.test(k.chip), k.chip);
    ok('Pasaran: kiraan daerah Kuantan', /Kuantan · 2 institusi/.test(k.dist), k.dist);
    ok(
      'Pasaran: institusi tanpa koordinat disenaraikan',
      !k.tanpaHidden && /PASAR AWAM UJI/.test(k.tanpa),
      k,
    );
    await ev(() => document.querySelector('#ivMap .iv-inst').click());
    await sleep(500);
    const pop = await ev(() => {
      const e = document.querySelector('.iv-inst-popup');
      return e ? e.innerText : '';
    });
    ok(
      'pop-up: nama, jenis, lokasi anggaran, ambang negeri',
      /PASAR BESAR KUANTAN/.test(pop) &&
        /Pasar Runcit · KUANTAN, PAHANG/.test(pop) &&
        /Lokasi anggaran/.test(pop) &&
        /ambang negeri/.test(pop),
      pop,
    );
    ok(
      'pop-up: senarai harga atau mesej tiada data',
      /RM \d+\.\d{2}/.test(pop) || /Tiada data harga/.test(pop),
      pop,
    );

    // Suis lapisan
    await page.click('#ivOutletChips button[data-iv-arg="institusi"]');
    await sleep(300);
    ok('suis OFF menyembunyikan penanda', (await keadaan()).n.length === 0);
    await page.click('#ivOutletChips button[data-iv-arg="institusi"]');
    await sleep(300);
    ok('suis ON memaparkan semula', (await keadaan()).n.length === 1);

    // Bekalan: pasar borong
    await ev(() => IV_TEST.dispatch('setMode', 'pengeluar'));
    await ev((p) => IV_TEST.dispatch('selectPO', p), po);
    await page.waitForFunction(() => !!document.querySelector('#ivMap .iv-inst.jenis-borong'), {
      timeout: 15000,
    });
    k = await keadaan();
    ok(
      'Bekalan: pasar borong sahaja, lokasi geokod',
      k.n.length === 1 &&
        k.n[0].id === 'KUANTAN|PASAR BORONG KUANTAN' &&
        !/iv-anggaran/.test(k.n[0].cls),
      k.n,
    );
    ok('Bekalan: chip Pasar Borong (1)', /^Pasar Borong \(1/.test(k.chip), k.chip);
    ok('Bekalan: senarai tanpa koordinat disembunyikan', k.tanpaHidden, k);

    // Kembali ke Malaysia
    await ev(() => IV_TEST.dispatch('setFilter', ['po', 'all']));
    await sleep(400);
    ok('PO dinyahpilih: penanda institusi hilang', (await keadaan()).n.length === 0);
    ok('tiada pageerror', konsol.length === 0, konsol);
  } catch (e) {
    gagal.push('ralat ujian: ' + (e && e.stack ? e.stack : e));
  } finally {
    await browser.close();
    server.close();
  }
  if (gagal.length) {
    console.error('GAGAL institusi-intervensi:\n - ' + gagal.join('\n - '));
    process.exit(1);
  }
  console.log('OK institusi-intervensi');
  process.exit(0);
})();
