'use strict';
// Peta utama: gaya Lalai, pilihan peta asas lama diabaikan, lapisan Amaran Rasmi
// (/api/met-malaysia distub), pautan Google Maps, kad Amaran Rasmi (sumber data.gov.my) dan CSP.
// Iframe radar luar telah dibuang (digantikan lapisan cuaca natif; lihat tests/frontend/lapisan-cuaca.js).
// Tile distub (PNG 1x1). Tangkapan skrin: PETA_SHOTS=<folder> PETA_ASLI=1 (tile sebenar).
// Jalankan dari root: node tests/frontend/peta.js
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const server = require('../../lib/server.js');
const dg = require('../../lib/services/amaran-datagov.js');
const { buatFixture } = require('../helpers/cuaca-fixture.js');
const { buatFixtureBanjir, pasangSemuaCache } = require('../helpers/banjir-fixture.js');
const { stubApi } = require('../helpers/api-stub.js');
const puppeteer = require(
  path.resolve(__dirname, '../../.agents/tasks/bt/node_modules/puppeteer-core'),
);
const EDGE =
  process.env.BROWSER_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MENTAH = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'met-datagov-amaran.json'), 'utf8'),
);
const SHOTS = process.env.PETA_SHOTS || '';

// Amaran sampel sebenar: dua aktif (ribut petir, laut bergelora), satu tamat (hujan) dan satu ditanda pendua.
function fixtureDG() {
  const kini = Date.now();
  const iso = (ms) => new Date(ms + 8 * 36e5).toISOString().slice(0, 19) + '+08:00';
  const amaran = dg.normalisasi(MENTAH).map((a) => {
    const tamat = /HUJAN BERTERUSAN/.test(a.tajuk);
    return {
      ...a,
      dikeluarkan: iso(kini - 3 * 36e5),
      sah_dari: iso(kini - 2 * 36e5),
      sah_hingga: iso(kini + (tamat ? -36e5 : 20 * 36e5)),
      pendua: false,
    };
  });
  amaran.find((a) => /RIBUT PETIR/.test(a.tajuk)).pendua = true;
  return {
    versi: 1,
    fetchedAt: new Date().toISOString(),
    atribusi: dg.ATRIBUSI,
    sumber: { status: 'ok', mesej: '' },
    amaran,
  };
}

(async () => {
  pasangSemuaCache();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'new',
    userDataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'peta-')),
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });
  const gagal = [];
  const ok = (nama, cond, info) => {
    if (!cond) gagal.push(nama + (info !== undefined ? ' -> ' + JSON.stringify(info) : ''));
  };
  const asli = !!process.env.PETA_ASLI;
  async function buka({ lebar = 1440, tinggi = 1300, tema = null, stubDG = fixtureDG() } = {}) {
    const page = await browser.newPage();
    await page.setViewport({ width: lebar, height: tinggi });
    const masalah = [];
    page.on('pageerror', (e) => masalah.push('pageerror: ' + e.message));
    page.on('console', (m) => {
      // AbortError: MapLibre membatalkan tile yang sedang diminta apabila peta dimuat semula.
      if (/AbortError/.test(m.text())) return;
      if (['error', 'warning'].includes(m.type())) masalah.push(`console.${m.type()}: ${m.text()}`);
    });
    await page.evaluateOnNewDocument((t) => {
      window.__csp = [];
      document.addEventListener('securitypolicyviolation', (e) =>
        window.__csp.push(e.violatedDirective + ' ' + e.blockedURI),
      );
      if (t) {
        try {
          localStorage.setItem('fama_tema', t);
        } catch {
          /* abaikan */
        }
      }
    }, tema);
    await stubApi(page, {
      cuaca: buatFixture(),
      banjir: buatFixtureBanjir(),
      metmy: stubDG,
      tileAsli: asli,
    });
    await page.goto(base + '/', { waitUntil: 'load', timeout: 60000 });
    await page.waitForFunction(
      () =>
        window.DASHBOARD_TEST &&
        DASHBOARD_TEST.peta().lapisan.banjir &&
        DASHBOARD_TEST.peta().lapisan.amaran,
      { timeout: 30000 },
    );
    return { page, masalah };
  }
  const info = (page) => page.evaluate(() => DASHBOARD_TEST.peta());
  async function foto(page, nama) {
    if (!SHOTS) return;
    fs.mkdirSync(SHOTS, { recursive: true });
    await sleep(asli ? 5000 : 600);
    await page.evaluate(() =>
      document
        .querySelector('.map-svg-frame')
        .scrollIntoView({ block: 'center', behavior: 'instant' }),
    );
    await sleep(600);
    const sc = await page.evaluate(() => ({ x: scrollX, y: scrollY }));
    const b = await (await page.$('.map-svg-frame')).boundingBox();
    if (process.env.PETA_DEBUG)
      console.log(nama, JSON.stringify(b), JSON.stringify(page.viewport()));
    await page.screenshot({
      path: path.join(SHOTS, nama + '.png'),
      clip: {
        x: Math.max(0, b.x) + sc.x,
        y: Math.max(0, b.y) + sc.y,
        width: Math.min(b.width, 1500),
        height: Math.max(1, Math.min(b.height, 800, page.viewport().height - Math.max(0, b.y))),
      },
    });
  }

  try {
    // (i) keadaan awal: lalai, tindihan dipasang, tiada iframe radar luar
    const { page, masalah } = await buka();
    let i = await info(page);
    ok('(i) peta asas lalai', !i.sumber.includes('peta-asas'), i);
    ok('(i) lapisan banjir dan amaran dipasang', i.lapisan.banjir && i.lapisan.amaran, i.lapisan);
    ok('(i) 15 penanda PO', i.markerPO === 15, i.markerPO);
    ok('(i) tiada iframe radar luar', (await page.$$('iframe')).length === 0);
    ok(
      '(i) tiada #petaRadar / butang radar',
      !(await page.$('#petaRadar')) && !(await page.$('#petaRadarBtn')),
    );
    ok('(i) tiada butang peta asas', (await page.$$('#petaKawalan [data-asas]')).length === 0);
    await foto(page, '1440-gelap-lalai');

    // (ii) muat semula dengan pilihan Satelit tersimpan dari versi sebelumnya
    await page.evaluate(() => localStorage.setItem('fama_peta_asas', 'satelit'));
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(
      () =>
        window.DASHBOARD_TEST &&
        DASHBOARD_TEST.peta().lapisan.banjir &&
        DASHBOARD_TEST.peta().lapisan.amaran,
      { timeout: 30000 },
    );
    i = await info(page);
    ok('(ii) peta kekal Lalai', !i.sumber.includes('peta-asas'), i.sumber);
    ok('(ii) lapisan tambahan kekal', i.lapisan.banjir && i.lapisan.amaran, i.lapisan);

    // (iv) lapisan Amaran Rasmi (satu sumber dengan panel Rasmi; ujian terperinci: tests/frontend/amaran-peta.js)
    i = await info(page);
    const panelTag = await page.$eval('#metAlertTag', (e) => e.textContent.trim());
    const mt = /^(\d+) aktif · (\d+) terkini$/.exec(panelTag);
    ok('(iv) tag panel Rasmi berformat N aktif · M terkini', !!mt, panelTag);
    ok('(iv) ada titik amaran pada peta', i.fiturAmaran.length > 0, i.fiturAmaran.length);
    ok(
      '(iv) tiada butang Amaran Rasmi/Sentimen dalam kawalan peta',
      !(await page.$('#petaAmaranBtn')) && !(await page.$('#petaSentimenBtn')),
    );
    await page.evaluate(() => FamaAmaranPeta.tetapTunjuk(false));
    ok('(iv) togol (EWS) mematikan lapisan', (await info(page)).lapisan.amaranTunjuk === 'none');
    await page.evaluate(() => FamaAmaranPeta.tetapTunjuk(true));
    ok('(iv) togol menghidupkan semula', (await info(page)).lapisan.amaranTunjuk === 'visible');
    const pop = await page.evaluate(() => {
      const k = FamaAmaranPeta.ujian().kumpulan.find((g) => g.jenis !== 'laut');
      const p = FamaAmaranPeta.bukaPopup(k.kunci);
      const n = p && p.getElement();
      const a = n && n.querySelector('.gmaps-link');
      return (
        n && {
          k,
          teks: n.innerText,
          href: a && a.getAttribute('href'),
          target: a && a.target,
          rel: a && a.rel,
          lagi: !!n.querySelector('.alert-more'),
        }
      );
    });
    ok('(iv) pop-up amaran dibuka', !!pop && /Amaran Rasmi · /.test(pop.teks), pop);
    ok(
      '(iv) pop-up: tajuk, tempoh sah, sumber',
      pop && /Sah hingga/.test(pop.teks) && /Sumber: /.test(pop.teks),
      pop && pop.teks,
    );
    ok('(iv) pop-up: Lihat lagi', pop && pop.lagi);
    ok(
      '(iv) pop-up: tiada pautan Google Maps',
      pop && !pop.href && !/Google Maps/.test(pop.teks),
      pop && [pop.href, pop.k],
    );
    await foto(page, '1440-gelap-amaran');

    // (v) kad Amaran Rasmi: sumber data.gov.my tanpa pendua
    const kad = await page.evaluate(() =>
      DASHBOARD_TEST.senaraiAmaranRasmi()
        .filter((a) => a.sumber === 'MET Malaysia (data.gov.my)')
        .map((a) => a.tajuk),
    );
    ok('(v) kad: 3 amaran data.gov.my (pendua ribut petir disisih)', kad.length === 3, kad);
    ok('(v) kad: tiada ribut petir pendua', !kad.some((t) => /RIBUT PETIR/.test(t)), kad);
    ok(
      '(v) kad memaparkan label sumber',
      (await page.$eval('#metAlertBody', (e) => e.innerText)).includes(
        'MET Malaysia (data.gov.my)',
      ),
    );
    const susunan = await page.evaluate(() =>
      DASHBOARD_TEST.senaraiAmaranRasmi().map((a) => (a.aktif ? 1 : 0)),
    );
    ok(
      '(v) aktif dahulu, Tamat kemudian',
      susunan.join('') ===
        susunan
          .slice()
          .sort((x, y) => y - x)
          .join(''),
      susunan,
    );

    // (vi) tiada iframe radar luar dan CSP tidak membenarkan bingkai luar
    const cspPeta = await page.evaluate(
      () => document.querySelector('meta[http-equiv="Content-Security-Policy"]').content,
    );
    ok(
      '(vi) CSP meta tiada frame-src dan tiada hos radar luar',
      !/frame-src|windy/i.test(cspPeta),
      cspPeta,
    );
    ok(
      '(vi) kawalan peta tiada teks radar luar',
      !/windy/i.test(await page.$eval('#petaKawalan', (e) => e.innerText)),
    );

    // (vii) Pop-up PO (hover) dan stesen JPS: tiada pautan Google Maps (dibuang atas permintaan pengguna)
    // Pop-up amaran (klik) kini di atas penanda; tutup dahulu supaya hover mengena penanda PO.
    await page.evaluate(() =>
      document
        .querySelectorAll('.maplibregl-popup:not(.po-hover-popup)')
        .forEach((e) => e.remove()),
    );
    await page.hover('.po-marker');
    await page.waitForSelector('.po-hover-popup .ph-name');
    ok(
      '(vii) pop-up PO: tiada pautan Google Maps',
      await page.evaluate(
        () =>
          !document.querySelector('.po-hover-popup .gmaps-link') &&
          !/Google Maps/.test(document.querySelector('.po-hover-popup').innerText),
      ),
    );
    // kursor boleh bergerak ke pop-up tanpa ia hilang
    const kotak = await (await page.$('.po-hover-popup .ph-name')).boundingBox();
    await page.mouse.move(kotak.x + 3, kotak.y + 3, { steps: 8 });
    await sleep(500);
    ok('(vii) pop-up PO kekal bila kursor di atasnya', !!(await page.$('.po-hover-popup .ph-name')));
    const st = await page.evaluate(() => {
      const p = DASHBOARD_TEST.bukaPopupStesen(
        { nama: 'UJI', statusRasmi: 'Waspada', parasAir: 3, lat: 3.1234, lon: 101.5678 },
        [101.5, 3.1],
      );
      return !p.getElement().querySelector('.gmaps-link');
    });
    ok('(vii) pop-up stesen JPS: tiada pautan Google Maps', st);

    ok(
      'tiada pelanggaran CSP',
      (await page.evaluate(() => window.__csp)).length === 0,
      await page.evaluate(() => window.__csp),
    );
    ok('tiada ralat/amaran konsol', masalah.length === 0, masalah);
    await page.close();

    // (viii) tema cerah 1440: tangkapan skrin
    if (SHOTS) {
      const c = await buka({ tema: 'cerah' });
      await foto(c.page, '1440-cerah-lalai');
      await c.page.close();
    }

    // (ix) 390px: kawalan runtuh jadi satu butang 'Lapisan'
    for (const tema of SHOTS ? ['gelap', 'cerah'] : ['gelap']) {
      const m = await buka({ lebar: 390, tinggi: 844, tema });
      const lihat = (s) => m.page.$eval(s, (e) => getComputedStyle(e).display);
      ok('(ix) butang Lapisan kelihatan', (await lihat('#petaMenuBtn')) !== 'none');
      ok('(ix) menu tersembunyi sebelum dibuka', (await lihat('#petaMenu')) === 'none');
      await foto(m.page, `390-${tema}-lalai`);
      await m.page.click('#petaMenuBtn');
      ok('(ix) menu terbuka', (await lihat('#petaMenu')) !== 'none');
      ok(
        '(ix) aria-expanded',
        (await m.page.$eval('#petaMenuBtn', (b) => b.getAttribute('aria-expanded'))) === 'true',
      );
      await foto(m.page, `390-${tema}-menu`);
      ok('(ix) tiada butang peta asas', (await m.page.$$('#petaMenu [data-asas]')).length === 0);
      ok(
        '(ix) tiada limpahan mendatar',
        await m.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      );
      ok('(ix) tiada ralat konsol', m.masalah.length === 0, m.masalah);
      await m.page.close();
    }
  } finally {
    await browser.close();
    server.close();
  }
  console.log(
    gagal.length
      ? 'GAGAL:\n' + gagal.join('\n')
      : 'OK: peta (asas, amaran, Google Maps, tanpa iframe radar) lulus',
  );
  process.exitCode = gagal.length ? 1 : 0;
})().catch((e) => {
  console.error(e);
  process.exit(2);
});
