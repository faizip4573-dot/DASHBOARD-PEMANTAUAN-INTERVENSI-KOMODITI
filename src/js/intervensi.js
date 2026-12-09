(function () {
  'use strict';
  /* ===== Dashboard Intervensi Komoditi: modul data dan logik tulen (ruang nama iv*) ===== */
  const $i = (id) => document.getElementById(id);
  const slug = (s) =>
    String(s)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const fin = (x) => typeof x === 'number' && Number.isFinite(x);
  const f2 = (x) => (fin(x) ? x.toFixed(2) : '—');
  const sgn = (x, d = 2) => (fin(x) ? (x > 0 ? '+' : '') + x.toFixed(d) : '—');
  const rmPos = (x) => (fin(x) && x > 0 ? 'RM ' + x.toFixed(2) : '—');
  const rmAny = (x) => (fin(x) ? 'RM ' + x.toFixed(2) : '—');
  const E = (s) => esc(s);
  const MY_MONTHS = [
    'Januari',
    'Februari',
    'Mac',
    'April',
    'Mei',
    'Jun',
    'Julai',
    'Ogos',
    'September',
    'Oktober',
    'November',
    'Disember',
  ];

  const IV_CONFIG = {
    thresholds: {
      pengeluar: { direction: 'turun', warnPct: -8, critPct: -15, stage: 'Borong' },
      pengguna: { direction: 'naik', warnPct: 8, critPct: 15, stage: 'Runcit' },
    },
    detour: 1.3,
    crossZoneRules: [],
    minHistory: 8,
    labelShift: {
      perlis: ['l'],
      kedah: ['l', 0, 6],
      penang: ['l'],
      perak: ['r'],
      selayang: ['l', 0, -8],
      selangor: ['l', 0, -2],
      negerisembilan: ['r', 0, -6],
      melaka: ['l', 0, 6],
      kelantan: ['r'],
      terengganu: ['r'],
      pahang: ['r'],
      johor: ['r', 0, 6],
      simpangrenggam: ['r', 0, -6],
      sabah: ['l'],
      sarawak: ['r'],
    },
  };
  const IV_THR_DEFAULT = JSON.parse(JSON.stringify(IV_CONFIG.thresholds));
  // Masa rujukan = masa sebenar; hanya ujian boleh menimpanya melalui IV_TEST.setRefNow.
  let refNow = null;
  const nowMs = () => (refNow ? Date.parse(refNow) : Date.now());
  const myDate = (iso) => new Date(Date.parse(iso) + 8 * 3600e3).toISOString().slice(0, 10);
  function addDays(ds, n) {
    const [y, m, d] = ds.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
  }
  function weekStart(ds) {
    const [y, m, d] = ds.split('-').map(Number);
    const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    return addDays(ds, -((dow + 6) % 7));
  }
  function weekRange(ws) {
    return [ws, addDays(ws, 6)];
  }
  function fmtDate(ds) {
    const [y, m, d] = ds.split('-').map(Number);
    return d + ' ' + MY_MONTHS[m - 1] + ' ' + y;
  }
  function fmtWeek(ws) {
    const [a, b] = weekRange(ws);
    const [y1, m1, d1] = a.split('-').map(Number),
      [y2, m2, d2] = b.split('-').map(Number);
    return m1 === m2
      ? `${d1} – ${d2} ${MY_MONTHS[m2 - 1]} ${y2}`
      : `${d1} ${MY_MONTHS[m1 - 1]} – ${d2} ${MY_MONTHS[m2 - 1]} ${y2}`;
  }

  /* ===== MODUL DATA: PO (paparan terbitan DATA.po, tiada salinan nilai) ===== */
  const IV_PO = DATA.po.map((p) => ({
    id: p.id,
    name: p.name,
    label: p.label,
    negeri: p.negeri,
    stateId: slug(p.negeri),
    zone: p.negeri === 'Sabah' ? 'Sabah' : p.negeri === 'Sarawak' ? 'Sarawak' : 'Semenanjung',
    lat: p.lat,
    lon: p.lon,
    coordApprox: true,
    group: p.logistikGroup,
    districts: p.districts,
    logistik: p.logistik,
    source: 'sebenar',
    origin: 'DATA.po',
  }));
  const IV_POBY = Object.fromEntries(IV_PO.map((p) => [p.id, p]));
  // PO tambahan (FIS 2.1): calon dan PO terpilih mobilisasi sahaja. Lokasi = titik tengah daerah seliaan (anggaran),
  // tiada data logistik, cuaca atau banjir.
  const IV_TBH = ((typeof DATA !== 'undefined' && DATA.poTambahan) || []).map((p) => ({
    id: p.id,
    name: p.label + ' (PO tambahan)',
    label: p.label,
    negeri: p.negeri,
    stateId: slug(p.negeri),
    lat: p.lat,
    lon: p.lon,
    districts: p.districts,
    tambahan: true,
  }));
  const IV_TBHBY = Object.fromEntries(IV_TBH.map((p) => [p.id, p]));
  const poObj = (id) => IV_POBY[id] || IV_TBHBY[id] || null;
  // Daerah liputan PO (nama dinormalkan) untuk mengecualikan calon yang berkongsi liputan.
  const liputan = (p) => new Set((p.districts || []).map((d) => HARGADB.normDaerah(d[0])));
  const IV_STATES = [...new Map(IV_PO.map((p) => [p.stateId, p.negeri])).entries()].map(
    ([id, name]) => ({ id, name }),
  );
  /* Komoditi Intervensi = pasangan (jenis, varieti) senarai putih config/komoditi-diliputi.json, diterima daripada
     /api/harga/meta (komoditiSenarai) dan diisi oleh ivPasangKomoditi(); tiada salinan senarai di klien.
     Komoditi lalai panel (IV_LALAI_ID) ialah pemegang tempat varieti Cili Merah Kulai sehingga senarai dimuat. */
  const IV_COMM = [];
  const IV_COMMBY = {};
  const IV_JENIS = [];
  const IV_LALAI_ID = slug('CILI MERAH KULAI / KULAI HIBRID'); // komoditi panel lalai (mobilisasi, margin) bila penapis Semua
  IV_COMMBY[IV_LALAI_ID] = {
    id: IV_LALAI_ID,
    name: '\u2014',
    unit: 'RM/kg',
    jenis: '',
    variety: '',
  };
  function ivPasangKomoditi(m) {
    const s = m && m.penapis && m.penapis.komoditiSenarai;
    if (!Array.isArray(s)) return;
    IV_COMM.length = 0;
    IV_JENIS.length = 0;
    Object.keys(IV_COMMBY).forEach((k) => delete IV_COMMBY[k]);
    s.forEach((k) => {
      IV_JENIS.push({ kod: k.kod, label: k.label });
      k.varieti.forEach((v) => {
        const c = {
          id: slug(v.kod),
          name: v.label,
          jenis: k.kod,
          jenisLabel: k.label,
          variety: v.kod,
          tiadaData: !!v.tiadaData,
          unit: 'RM/kg',
          source: 'senarai',
          origin: 'config/komoditi-diliputi.json',
        };
        IV_COMM.push(c);
        IV_COMMBY[c.id] = c;
      });
    });
    if (!IV_COMMBY[IV_LALAI_ID])
      IV_COMMBY[IV_LALAI_ID] = {
        id: IV_LALAI_ID,
        name: '\u2014',
        unit: 'RM/kg',
        jenis: '',
        variety: '',
      };
  }
  const isKg = (cid) => IV_COMMBY[cid] && IV_COMMBY[cid].unit === 'RM/kg';
  // RM dengan unit bukan kg (cth. 'RM 0.45 /biji'); RM/kg dipapar seperti biasa.
  const rmUnit = (x, cid) =>
    rmAny(x) +
    (fin(x) && cid && !isKg(cid) && IV_COMMBY[cid]
      ? ' /' + IV_COMMBY[cid].unit.replace(/^RM\//, '')
      : '');
  const ivEffCid = () => effCommodity().id;

  /* Pemetaan daerah ke PO (FIS 2.1, config/pemetaan-po-fis.json) */
  const IV_DISTRICTS = [];
  IV_PO.forEach((p) =>
    p.districts.forEach((d) =>
      IV_DISTRICTS.push({
        districtId: p.stateId + '/' + slug(d[0]),
        name: d[0],
        stateId: p.stateId,
        negeri: p.negeri,
        poId: p.id,
        lat: d[1],
        lon: d[2],
        coordApprox: true,
        mappingStatus: 'fis-2.1',
        source: 'fis-2.1',
        origin: 'config/pemetaan-po-fis.json',
      }),
    ),
  );
  const IV_DISTBY = Object.fromEntries(IV_DISTRICTS.map((d) => [d.districtId, d]));
  let ivWithheld = {};

  /* ===== Harga sebenar (DB Harga) melalui HARGADB =====
     Pelayan (/api/harga) ialah satu-satunya pengira status dan sebab; klien hanya membaca baris.
     Lima pertanyaan dikongsi dengan tab Pemantauan (URL sama, cache HARGADB sama): LADANG (mod pengeluar,
     kunci tanpa ladang diganti borong berlabel) dan RUNCIT pada aras PO dan daerah, serta BORONG aras PO. */
  const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
  const IVH_Q = [
    // Semua peringkat dinilai dua arah (arah=dua, sama dengan Pemantauan): harga naik melepasi siling atau
    // turun di bawah lantai. Bekalan = harga Borong, Pasaran = harga Runcit; LADANG untuk margin dan ganti.
    ['po', 'LADANG', { mod: 'pengeluar', aras: 'po', arah: 'dua' }],
    ['daerah', 'LADANG', { mod: 'pengeluar', aras: 'daerah', arah: 'dua' }],
    ['po', 'RUNCIT', { peringkat: 'RUNCIT', aras: 'po', arah: 'dua' }],
    ['daerah', 'RUNCIT', { peringkat: 'RUNCIT', aras: 'daerah', arah: 'dua' }],
    ['po', 'BORONG', { peringkat: 'BORONG', aras: 'po', arah: 'dua' }],
    ['daerah', 'BORONG', { peringkat: 'BORONG', aras: 'daerah', arah: 'dua' }],
    ['po_tambahan', 'BORONG', { peringkat: 'BORONG', aras: 'po_tambahan', arah: 'dua' }],
    ['po_tambahan', 'LADANG', { mod: 'pengeluar', aras: 'po_tambahan', arah: 'dua' }],
    ['po_tambahan', 'RUNCIT', { peringkat: 'RUNCIT', aras: 'po_tambahan', arah: 'dua' }],
  ];
  const IVH = {
    sedia: false,
    memuat: false,
    ralat: null,
    ver: 0,
    meta: null,
    idxPO: {},
    idxDaerah: {},
    pasang: {},
    siriGagal: new Set(),
  };
  const STAGE_KEY = { Ladang: 'LADANG', Runcit: 'RUNCIT', Borong: 'BORONG' };
  const STAGE_LABEL = { LADANG: 'Ladang', RUNCIT: 'Runcit', BORONG: 'Borong' };
  const STATUS_W = { kelabu: -1, hijau: 0, kuning: 1, merah: 2 };
  const ivNorm = HARGADB.normDaerah;
  const ivNama = (s) =>
    String(s || '')
      .toUpperCase()
      .replace(/\s*\(.*?\)/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  function ivTerapHarga() {
    IVH.idxPO = {};
    IVH.idxDaerah = {};
    IVH.pasang = {};
    IVH.meta = HARGADB.segerak('meta') || null;
    ivPasangKomoditi(IVH.meta);
    const s0 = ivState;
    if (s0.selectedCommodityId && !IV_COMMBY[s0.selectedCommodityId]) s0.selectedCommodityId = null;
    if (s0.selectedJenis && !IV_JENIS.some((j) => j.kod === s0.selectedJenis))
      s0.selectedJenis = null;
    IVH_Q.forEach(([aras, pr, params]) => {
      const rows = (HARGADB.segerak('ringkasan', params) || {}).baris || [];
      const idx = new Map();
      rows.forEach((r) => {
        const kc = IV_COMMBY[slug(r.variety)];
        if (kc && r.unit)
          kc.unit = /^(KG|KILOGRAM)$/i.test(r.unit)
            ? 'RM/kg'
            : 'RM/' + String(r.unit).toLowerCase();
        if (!r.po) return;
        const k =
          aras === 'po' || aras === 'po_tambahan'
            ? [r.po, r.commodity, r.variety].join('|')
            : [r.po, ivNorm(r.daerah), r.commodity, r.variety].join('|');
        idx.set(k, r);
      });
      if (aras === 'po_tambahan') {
        // Digabung ke indeks PO (id PO tambahan unik, awalan tbh-)
        const t = IVH.idxPO[pr] || (IVH.idxPO[pr] = new Map());
        idx.forEach((v, k) => t.set(k, v));
      } else (aras === 'po' ? IVH.idxPO : IVH.idxDaerah)[pr] = idx;
    });
    IVH.sedia = true;
    IVH.memuat = false;
    IVH.ralat = null;
    IVH.ver++;
    if (!ivState.margin.touched) {
      ivState.margin.ctx = null;
      const mc = $i('ivMarCtl');
      if (mc) mc.dataset.sig = '';
    }
  }
  // Muat data harga sekali; ralat disimpan (tiada percubaan semula senyap) sehingga "Cuba semula".
  function ivMuatHarga() {
    if (IVH.sedia || IVH.memuat || IVH.ralat) return;
    if (HARGADB.segerak('meta') && IVH_Q.every((q) => HARGADB.segerak('ringkasan', q[2]))) {
      ivTerapHarga();
      return;
    }
    IVH.memuat = true;
    Promise.all([HARGADB.meta(), ...IVH_Q.map((q) => HARGADB.ringkasan(q[2]))]).then(
      () => {
        ivTerapHarga();
        ivRender(ALL_PANELS);
      },
      (e) => {
        IVH.memuat = false;
        IVH.ralat = e && e.kind === 'file' ? 'file' : (e && e.message) || 'ralat';
        ivRender(ALL_PANELS);
      },
    );
  }
  function ivCubaSemulaHarga() {
    HARGADB.cubaSemula();
    IVH.sedia = false;
    IVH.memuat = false;
    IVH.ralat = null;
    IVH.siriGagal = new Set();
    ivMuatHarga();
    ivRender(ALL_PANELS);
  }
  // Pasangan (jenis, varieti DB) bagi komoditi Intervensi (satu pasangan senarai putih).
  function ivDbPairs(cid) {
    if (IVH.pasang[cid]) return IVH.pasang[cid];
    const c = IV_COMMBY[cid];
    if (!c || !c.variety || !IVH.meta) return [];
    const out = [[c.jenis, c.variety]];
    IVH.pasang[cid] = out;
    return out;
  }
  // Baris paling teruk (merah > kuning > hijau > kelabu); sama taraf: ada harga, kemudian |z| terbesar.
  function ivPickRow(rows) {
    let best = null;
    const key = (r) => [
      STATUS_W[r.amaranPo ? r.amaranPo.status : r.status] ?? -1,
      fin(r.harga) ? 1 : 0,
      Math.abs(r.z || 0),
    ];
    rows.forEach((r) => {
      if (!best) return (best = r);
      const a = key(r),
        b = key(best);
      for (let i = 0; i < 3; i++) {
        if (a[i] > b[i]) return (best = r);
        if (a[i] < b[i]) return;
      }
    });
    return best;
  }
  function ivPoRow(poId, cid, stage) {
    const idx = IVH.idxPO[STAGE_KEY[stage]];
    if (!idx) return null;
    return ivPickRow(
      ivDbPairs(cid)
        .map(([k, v]) => idx.get([poId, k, v].join('|')))
        .filter(Boolean),
    );
  }
  function ivDistrictRow(poId, districtName, cid, stage) {
    const idx = IVH.idxDaerah[STAGE_KEY[stage]];
    if (!idx) return null;
    const dn = ivNorm(districtName);
    return ivPickRow(
      ivDbPairs(cid)
        .map(([k, v]) => idx.get([poId, dn, k, v].join('|')))
        .filter(Boolean),
    );
  }
  // Semua nombor harga datang daripada baris /api/harga (sama seperti Pemantauan); tiada ramalan.
  function ivPriceFromRow(r) {
    if (!r) return null;
    const mg = r.minggu || {};
    return {
      actual: fin(r.harga) ? r.harga : null,
      previous: fin(r.hargaSebelum) ? r.hargaSebelum : null,
      weeklyPct: fin(r.pctMinggu) ? r.pctMinggu : null,
      weeklyRm: fin(r.rmMinggu) ? r.rmMinggu : null,
      floor: fin(r.lantai) ? r.lantai : null,
      ceiling: fin(r.siling) ? r.siling : null,
      mean: fin(r.mean) ? r.mean : null,
      sigma: fin(r.sd) ? r.sd : null,
      z: fin(r.z) ? r.z : null,
      asas: r.asas || null,
      forecast: null,
      unit: r.unit,
      priceLevel: STAGE_LABEL[r.peringkat] || r.peringkat,
      grade: null,
      gradeNote: 'gred tidak tersedia dalam data sedia ada',
      statusKongsi: (r.amaranPo ? r.amaranPo.status : r.status) || null,
      sebabKongsi: (r.amaranPo ? r.amaranPo.sebab : r.sebab) || '',
      ganti: r.ganti || null,
      perubahan: r.perubahan || null,
      peringkat: r.peringkat,
      negeri: r.negeri,
      // arah amaran (naik/turun) daripada pelayan; null bila hijau/kelabu
      arah: HARGADB.arah(r),
      variety: r.variety,
      dbCommodity: r.commodity,
      minggu: mg,
      priceAsOf: HARGADB.terkini,
      windowLabel: mg.iso
        ? 'Minggu ISO ' + mg.iso + ' (' + mg.mula + ' hingga ' + mg.akhir + ')'
        : '',
      source: 'db-harga',
      origin: '/api/harga',
    };
  }
  function recPrice(poId, districtName, cid, stage) {
    return ivPriceFromRow(ivDistrictRow(poId, districtName, cid, stage));
  }
  // Harga aras PO (purata daerah dalam PO, dikira pelayan). `days` dikekalkan untuk keserasian tandatangan.
  function ivPrice(poId, commodityId, stage) {
    if (!IVH.sedia || !poObj(poId)) return null;
    return ivPriceFromRow(ivPoRow(poId, commodityId, stage));
  }

  /* ===== Logistik ===== */
  function logisticsOf(poId) {
    const p = IV_POBY[poId];
    if (!p) return null;
    const l = p.logistik;
    const members = IV_PO.filter((x) => x.group === p.group).map((x) => x.id);
    return {
      poId,
      logisticsCapacityGroupId: p.group,
      kenderaanMax: l.kenderaan,
      muatanMaxMT: l.muatanMT,
      bilikSejukMax: l.bilikSejuk,
      simpananMaxMT: l.kapasitiSimpananMT,
      groupShared: members.length > 1,
      groupMemberPOIds: members,
      source: 'sebenar',
    };
  }
  /* ===== Pengiraan tahap dan skor ===== */
  // Tahap harga = status kongsi pelayan: merah = Kritikal, kuning = Perlu Perhatian,
  // hijau = Stabil, kelabu = Tiada ambang. Tiada data bekalan sebenar, maka tahap hanya bergantung pada harga.
  function ivClassify(mode, price) {
    const st = price.statusKongsi || null;
    const noThreshold = !st || st === 'kelabu';
    const pl = st === 'merah' ? 'kritikal' : st === 'kuning' ? 'waspada' : 'normal';
    // Skor: |z| dalam arah amaran (naik = z positif, turun = z negatif); tanpa arah, ikut arah utama mod.
    const ar = price.arah || (mode === 'pengeluar' ? 'turun' : 'naik');
    const harm = fin(price.z) ? (ar === 'turun' ? -price.z : price.z) : 0;
    const level = pl,
      flag = null,
      early = false;
    return {
      priceLevel: pl,
      level,
      flag,
      earlySignal: early,
      harm,
      harmF: 0,
      noThreshold,
      amaranHarga: false,
      sharedStatus: st,
    };
  }
  // Skor keutamaan = indeks harga sahaja (jurang harga merugikan, z-score), 0 hingga 100.
  function priorityScore(mode, price, cls) {
    const P = clamp(cls.harm / 4, 0, 1);
    return { score: Math.round(100 * P), P };
  }
  const LV_W = { normal: 0, waspada: 1, kritikal: 2 };
  const LV_LABEL = {
    normal: labels.hijau,
    waspada: labels.kuning,
    kritikal: labels.merah,
    tiada: labels.kelabu,
  };
  // Penunjuk harga setiap mod: Bekalan = harga Borong (turun), Pasaran = harga Runcit (naik)
  const MODE_STAGE = { pengeluar: 'Borong', pengguna: 'Runcit' };
  const _recCache = {};
  function computeRecs(mode) {
    if (!IVH.sedia) return [];
    const key = mode + '|' + IVH.ver + '|' + refNow;
    if (_recCache[key]) return _recCache[key];
    const stage = MODE_STAGE[mode];
    const out = [];
    IV_DISTRICTS.forEach((d) =>
      IV_COMM.forEach((c) => {
        const rw = ivDistrictRow(d.poId, d.name, c.id, stage);
        if (!rw) return;
        const price = ivPriceFromRow(rw);
        const cls = ivClassify(mode, price);
        const sc = priorityScore(mode, price, cls);
        const po = IV_POBY[d.poId];
        out.push({
          id: `${mode}:${d.poId}:${d.districtId}:${c.id}`,
          mode,
          poId: d.poId,
          poName: po.name,
          stateId: po.stateId,
          negeri: po.negeri,
          district: d.name,
          districtId: d.districtId,
          commodityId: c.id,
          commodity: c.name,
          price,
          cls,
          score: sc.score,
          comp: sc,
        });
      }),
    );
    // Baris aras PO: komoditi yang beramaran pada status PO (amaranPo, sama dengan penanda/pop-up peta) tetapi
    // tiada daerah beramaran (cth. "status purata PO kuning"), supaya senarai keutamaan selari dengan peta.
    const adaDaerah = new Set(
      out.filter((r) => r.cls.level !== 'normal').map((r) => r.poId + '|' + r.commodityId),
    );
    IV_PO.forEach((po) =>
      IV_COMM.forEach((c) => {
        if (adaDaerah.has(po.id + '|' + c.id)) return;
        const rw = ivPoRow(po.id, c.id, stage);
        const st = rw && (rw.amaranPo ? rw.amaranPo.status : rw.status);
        if (st !== 'merah' && st !== 'kuning') return;
        const price = ivPriceFromRow(rw);
        const cls = ivClassify(mode, price);
        const sc = priorityScore(mode, price, cls);
        out.push({
          id: `${mode}:${po.id}:_po:${c.id}`,
          mode,
          poId: po.id,
          poName: po.name,
          stateId: po.stateId,
          negeri: po.negeri,
          district: 'Purata PO',
          districtId: null,
          arasPo: true,
          commodityId: c.id,
          commodity: c.name,
          price,
          cls,
          score: sc.score,
          comp: sc,
        });
      }),
    );
    Object.keys(_recCache).forEach((k) => delete _recCache[k]);
    _recCache[key] = out;
    return out;
  }
  const worst = (a, b) => (LV_W[a] >= LV_W[b] ? a : b);

  /* ===== Cuaca/banjir ===== */
  function ivScenarios() {
    return typeof SCEN_LIST !== 'undefined' && Array.isArray(SCEN_LIST) ? SCEN_LIST : [];
  }
  function hav(lat1, lon1, lat2, lon2) {
    const R = 6371,
      r = Math.PI / 180;
    const dl = (lat2 - lat1) * r,
      dn = (lon2 - lon1) * r;
    const a =
      Math.sin(dl / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(dn / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(a));
  }
  function disruptionLevel(poId, now) {
    now = now == null ? nowMs() : now;
    const p = IV_POBY[poId];
    let best = null;
    // Hanya cuaca sebenar (Open-Meteo/MET): risiko hujan lebat Tinggi menjadi penanda Waspada. Tiada data banjir JPS.
    ivScenarios().forEach((s) => {
      if (s.warningType !== 'hujan_lebat' || s.riskLevel !== 'tinggi' || best) return;
      if (!(s.affectedPOIds || []).includes(poId)) return;
      // Senario cuaca sebenar dinilai pada masa sebenar; masa rujukan ujian (refNow) hanya untuk senario bukan sebenar.
      const t = s.dataStatus === 'sebenar' ? Date.now() : now;
      if (!(Date.parse(s.validFrom) <= t && t <= Date.parse(s.validUntil))) return;
      best = { level: 'Waspada', source: `Cuaca (Open-Meteo/MET) ${s.scenarioId}` };
    });
    return best;
  }
  // Banjir sebenar (JPS): risiko PO 'Tinggi' daripada /api/banjir menjadi penanda Waspada (anggaran sistem, bukan amaran rasmi).
  function banjirDisruption(poId) {
    if (typeof banjirState === 'undefined' || banjirState.status !== 'ready') return null;
    if (banjirLapuk(banjirState.data)) return null;
    const p = (banjirState.data.po || []).find((x) => x.poId === poId);
    return p && p.risikoBanjir === 'Tinggi' ? { level: 'Waspada', source: 'Banjir (JPS)' } : null;
  }
  const disruptionLabel = (d) =>
    d
      ? 'Cuaca tinggi (Open-Meteo/MET)' +
        (d.source.split(') ')[1] ? ' ' + d.source.split(') ')[1] : '')
      : '';
  /* ===== Enjin mobilisasi (tulen) ===== */
  function mobilisationEngine(inp) {
    const { mode, anchorPOId, commodityId } = inp;
    const out = {
      dalam: [],
      luar: [],
      excluded: [],
      trigger: { ok: false, reason: null },
      inputsEcho: { ...inp },
    };
    const anchor = poObj(anchorPOId);
    if (!anchor) {
      out.trigger.reason = 'tiada';
      return out;
    }
    // Calon PO dinilai pada jarak dan harga sahaja (tiada data bekalan sebenar).
    out.trigger = { ok: true };
    const wP = clamp(inp.wPrice, 0, 100) / 100,
      wD = 1 - wP;
    const refPrice = inp.refPrice;
    const el = [];
    const lipA = liputan(anchor);
    [...IV_PO, ...IV_TBH].forEach((c) => {
      const ex = (r) => out.excluded.push({ poId: c.id, name: c.name, reason: r });
      if (c.id === anchorPOId) return ex('PO terpilih sendiri');
      // PO tambahan (atau PO terpilih tambahan) yang berkongsi daerah liputan dikecualikan
      if ((c.tambahan || anchor.tambahan) && [...liputan(c)].some((d) => lipA.has(d)))
        return ex('Liputan daerah sama dengan PO terpilih');
      const pr = ivPrice(c.id, commodityId, 'Borong', inp.days);
      if (!pr || !fin(pr.actual)) return ex('Tiada harga Borong (DB Harga)');
      const km = hav(anchor.lat, anchor.lon, c.lat, c.lon) * IV_CONFIG.detour;
      if (km > inp.distLimitKm)
        return ex(`Jarak ${Math.round(km)} km melebihi had ${inp.distLimitKm} km`);
      const dis = c.tambahan ? null : disruptionLevel(c.id, inp.now);
      const banjir = c.tambahan ? null : banjirDisruption(c.id);
      if (dis && dis.level === 'Amaran') return ex(dis.source);
      const adv = mode === 'pengguna' ? refPrice - pr.actual : pr.actual - refPrice;
      if (!(adv > 0)) return ex('Harga tidak lebih baik daripada harga rujukan');
      const lg = c.tambahan ? null : logisticsOf(c.id);
      el.push({
        poId: c.id,
        name: c.name,
        negeri: c.negeri,
        zone: c.zone,
        sameState: c.negeri === anchor.negeri,
        price: pr.actual,
        km,
        priceAdv: adv,
        maxCapMT: lg ? lg.muatanMaxMT : null,
        sameGroup: !c.tambahan && !anchor.tambahan && c.group === anchor.group,
        tambahan: !!c.tambahan,
        flood: dis && dis.level === 'Waspada' ? dis : null,
        banjir,
      });
    });
    const rank = (list) => {
      const mx = Math.max(...list.map((x) => x.priceAdv), 1e-9);
      list.forEach((x) => {
        const ps = x.priceAdv / mx,
          ds = clamp(1 - x.km / inp.distLimitKm, 0, 1);
        x.priceScore = ps;
        x.distScore = ds;
        x.score = Math.max(
          0,
          Math.round(100 * (wP * ps + wD * ds)) - (x.flood || x.banjir ? 5 : 0),
        );
      });
      list.sort((a, b) => b.score - a.score || a.km - b.km || a.name.localeCompare(b.name));
      list.slice(0, 5).forEach((x, i) => (x.rank = i + 1));
      return list.slice(0, 5);
    };
    out.dalam = rank(el.filter((x) => x.sameState));
    out.luar = rank(el.filter((x) => !x.sameState));
    return out;
  }

  /* ===== Margin ===== */
  const marginPct = (S, F, C) => (S > 0 ? ((S - F - C) / S) * 100 : NaN);
  const maxFarmPrice = (S, C, t) => S * (1 - t / 100) - C;
  const minSell = (F, C, t) => (1 - t / 100 > 0 ? (F + C) / (1 - t / 100) : NaN);
  function historyStats(h) {
    const sp = h.map((x) => x.jual - x.beli),
      n = sp.length;
    if (!n) return null;
    const m = mean(sp),
      s = [...sp].sort((a, b) => a - b),
      med = n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
    const sd = Math.sqrt(mean(sp.map((x) => (x - m) ** 2)));
    const xm = (n - 1) / 2;
    let num = 0,
      den = 0;
    sp.forEach((y, i) => {
      num += (i - xm) * (y - m);
      den += (i - xm) ** 2;
    });
    const slope = den ? num / den : 0;
    return {
      n,
      mean: m,
      median: med,
      sd,
      slope,
      trend: Math.abs(slope) < 0.01 ? 'stabil' : slope > 0 ? 'naik' : 'turun',
    };
  }
  // Sejarah spread (data sebenar DB Harga): untuk setiap minggu ISO lengkap, jual = harga Borong PO dan
  // beli = harga Ladang PO (purata harian dalam minggu itu, siri /api/harga?siri=1). Harga Borong Beli
  // sebenar FAMA PO tiada dalam DB Harga, maka spread sejarah ialah Borong tolak Ladang. Kurang
  // minHistory minggu: julat sokongan pasaran tidak dipaparkan (tiada ralat).
  function ivSiriMingguan(stage, poId, cid) {
    const row = ivPoRow(poId, cid, stage);
    if (!row) return null;
    const params = {
      peringkat: STAGE_KEY[stage],
      po: poId,
      commodity: row.commodity,
      variety: row.variety,
    };
    const d = HARGADB.segerak('siri', params);
    if (!d) {
      const u = HARGADB.url('siri', params);
      if (!IVH.siriGagal.has(u)) {
        HARGADB.siri(params).then(
          () => ivRender(['mar', 'marres']),
          () => IVH.siriGagal.add(u),
        );
      }
      return null;
    }
    const terkini = HARGADB.terkini || '';
    const by = new Map();
    ((d.siri && d.siri.titik) || []).forEach((p) => {
      if (!fin(p.h) || !p.t) return;
      const w = weekStart(p.t);
      if (!by.has(w)) by.set(w, []);
      by.get(w).push(p.h);
    });
    const out = new Map();
    by.forEach((v, w) => {
      if (addDays(w, 6) <= terkini) out.set(w, mean(v));
    });
    return out;
  }
  function historyOf(poId, cid) {
    if (!IVH.sedia) return [];
    const jual = ivSiriMingguan('Borong', poId, cid),
      beli = ivSiriMingguan('Ladang', poId, cid);
    if (!jual || !beli) return [];
    return [...jual.keys()]
      .filter((w) => beli.has(w))
      .sort()
      .slice(-12)
      .map((w) => ({
        week: w,
        beli: +beli.get(w).toFixed(2),
        jual: +jual.get(w).toFixed(2),
      }));
  }
  // Harga Borong Jual = harga Borong PO minggu terkini (jadual harga_borong_mingguan dianggap padanan bagi
  // "harga jualan borong yang diperhatikan"); Harga Borong Beli kekal input pengguna; ladang = harga ladang PO.
  function marginDefaults(poId, cid) {
    const bor = ivPrice(poId, cid, 'Borong'),
      lad = ivPrice(poId, cid, 'Ladang');
    return {
      jual: bor && fin(bor.actual) ? +bor.actual.toFixed(2) : null,
      beli: null,
      ladang: lad && fin(lad.actual) ? +lad.actual.toFixed(2) : null,
      kos: null, // diisi pengguna (tiada data kos operasi sebenar)
      target: 15,
      override: false,
    };
  }
  function validateMargin(m) {
    const err = {};
    const val = {};
    const pf = (k, lbl, allowZero) => {
      const raw = String(m[k]).trim();
      const v = Number(raw);
      if (raw === '' || !Number.isFinite(v)) {
        err[k] = `${lbl} mesti nombor`;
        return;
      }
      if (allowZero ? v < 0 || v > 999 : v <= 0 || v > 999) {
        err[k] = allowZero
          ? `${lbl} mesti antara 0 dan 999`
          : `${lbl} mesti lebih daripada 0 dan tidak melebihi 999`;
        return;
      }
      val[k] = v;
    };
    pf('beli', 'Harga Borong Beli');
    pf('jual', 'Harga Borong Jual');
    pf('ladang', 'Harga Belian Ladang');
    pf('kos', 'Kos Operasi', true);
    const traw = String(m.target).trim(),
      t = Number(traw);
    if (traw === '' || !Number.isFinite(t)) err.target = 'Margin sasaran mesti nombor';
    else if (t < 0) err.target = 'Margin sasaran tidak boleh negatif';
    else if (t >= 100) err.target = 'Margin sasaran mesti kurang daripada 100%';
    else if (t > 95) err.target = 'Margin sasaran maksimum 95%';
    else val.target = t;
    return { ok: !Object.keys(err).length, err, val };
  }
  function simulateMargin(v, hist, ctx) {
    const S = v.beli,
      F = v.ladang,
      C = v.kos,
      t = v.target,
      J = v.jual;
    const cur = marginPct(S, F, C),
      spread = J - S,
      maxF = maxFarmPrice(S, C, t),
      minS = minSell(F, C, t);
    const hs = historyStats(hist);
    const enough = hist.length >= IV_CONFIG.minHistory;
    const farmLow = Math.max(0, ctx.farmFloor || 0);
    const farmOk = fin(maxF) && maxF > 0 && maxF >= farmLow;
    let mLow = NaN,
      mHigh = NaN,
      recLow = NaN,
      recHigh = NaN,
      sellOk = false;
    if (hs && enough) {
      mLow = Math.max(0, J - (hs.median + hs.sd));
      mHigh = Math.max(0, J - Math.max(0, hs.median - hs.sd));
      recLow = Math.max(minS, mLow);
      recHigh = mHigh;
      sellOk = fin(minS) && minS > 0 && minS <= mHigh && recLow <= recHigh;
    }
    return {
      S,
      F,
      C,
      t,
      J,
      cur,
      spread,
      maxF,
      minS,
      farmLow,
      farmOk,
      hs,
      enough,
      mLow,
      mHigh,
      recLow,
      recHigh,
      sellOk,
      impact: t - cur,
      marginAtLow: marginPct(recLow, F, C),
      marginAtHigh: marginPct(recHigh, F, C),
      buyAboveSell: S > J,
    };
  }

  /* ===== Keadaan ternamaruang dan dispatch ===== */
  const ivState = {
    selectedMode: 'pengeluar',
    selectedCommodityId: null,
    selectedJenis: null,
    selectedStateId: null,
    selectedDistrictId: null,
    selectedPOId: null,
    selectedOutletId: null,
    selectedDateRange: { days: 30 },
    selectedRisk: 'all',
    selectedInterventionId: null,
    selectedSourcePOId: null,
    selectedDestinationPOId: null,
    institusiOn: true, // lapisan harga institusi (selepas PO dipilih)
    // lokasi: penapis calon (semua/dalam/luar negeri); paparan: grid atau senarai
    mob: {
      refPrice: null,
      wPrice: 65,
      distLimitKm: 550,
      candidateKey: null,
      lokasi: 'semua',
      paparan: 'grid',
    },
    margin: { jual: '', beli: '', ladang: '', kos: '', target: '15', touched: false, ctx: null },
    muse: { weekStart: null, page: 0, detailKey: null, status: 'loading', errMsg: '' },
    ui: {
      mapReady: false,
      mapError: null,
      loading: {},
      errors: {},
      scenPending: false,
      priBanner: null,
      showAll: false,
      marInsight: false,
    },
  };
  const failFlags = { ai: false, muse: false, map: false };
  let ivDrafts = [];
  const DRAFT_KEY = 'fama-iv-draf-v1';
  function loadDrafts() {
    try {
      const a = JSON.parse(localStorage.getItem(DRAFT_KEY) || '[]');
      if (!Array.isArray(a)) return [];
      return a.filter(
        (d) =>
          d &&
          d.status === 'draf' &&
          typeof d.interventionId === 'string' &&
          typeof d.sourcePOId === 'string' &&
          typeof d.destinationPOId === 'string' &&
          (d.quantityMT == null || fin(d.quantityMT)),
      );
    } catch (_) {
      return [];
    }
  }
  function saveDrafts() {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify(ivDrafts));
      return true;
    } catch (err) {
      console.warn('Draf tidak dapat disimpan', err);
      return false;
    }
  }
  ivDrafts = loadDrafts();

  const thr = () => IV_CONFIG.thresholds[ivState.selectedMode];
  const modeLbl = (m) => (m === 'pengeluar' ? 'Pengeluar' : 'Pengguna');
  function effPO() {
    if (ivState.selectedPOId) return ivState.selectedPOId;
    if (ivState.selectedInterventionId) {
      const x = ivState.selectedInterventionId.split(':')[1];
      if (IV_POBY[x]) return x;
    }
    return null;
  }
  function effCommodity() {
    if (ivState.selectedCommodityId) return { id: ivState.selectedCommodityId, def: false };
    if (ivState.selectedInterventionId) {
      const x = ivState.selectedInterventionId.split(':')[3];
      if (IV_COMMBY[x]) return { id: x, def: false };
    }
    if (ivState.selectedJenis) {
      const c = IV_COMM.find((x) => x.jenis === ivState.selectedJenis && !x.tiadaData);
      if (c) return { id: c.id, def: true };
    }
    return { id: IV_LALAI_ID, def: true };
  }
  // Penapis komoditi (jenis dan/atau varieti) terpakai pada id varieti ini?
  function commOk(cid) {
    const s = ivState;
    if (s.selectedCommodityId) return cid === s.selectedCommodityId;
    if (s.selectedJenis) return !!IV_COMMBY[cid] && IV_COMMBY[cid].jenis === s.selectedJenis;
    return true;
  }
  const poName = (id) => (poObj(id) ? poObj(id).name : '—');
  const commName = (id) => {
    const c = IV_COMMBY[id];
    return c ? c.name : '—';
  };

  /* ===== Penyesuai AI (simulasi, deterministik) ===== */
  const aiAdapter = (function () {
    const model = 'mock-deterministik-v1';
    const delay = (ms) => new Promise((r) => setTimeout(r, ms));
    async function run(kind, fn, lat = true) {
      if (failFlags[kind]) {
        failFlags[kind] = false;
        throw new Error('Kegagalan AI disuntik (ujian)');
      }
      if (lat) await delay(200 + Math.floor(Math.random() * 200));
      return { ok: true, text: fn(), model, generatedAt: new Date().toISOString() };
    }
    return Object.freeze({
      model,
      explainMobilisation: (f) => run('ai', () => f.text),
      explainMargin: (f) => run('ai', () => f.text),
      recommendPriority: (f) => run('ai', () => f.text),
      summariseMuse: (f) => run('ai', () => f.text),
    });
  })();
  function ivValidateAi(r) {
    return !!(
      r &&
      r.ok === true &&
      typeof r.text === 'string' &&
      r.text.length >= 1 &&
      r.text.length <= 1200
    );
  }
  async function callAI(method, facts, fallback) {
    try {
      const r = await Promise.race([
        aiAdapter[method](facts),
        new Promise((_, rej) => setTimeout(() => rej(new Error('Tamat masa AI')), 4000)),
      ]);
      if (ivValidateAi(r)) return { text: r.text, ai: true };
      throw new Error('Respons AI tidak sah');
    } catch (err) {
      console.warn('Penjelasan AI tidak tersedia', err && err.message);
      return { text: fallback, ai: false };
    }
  }

  /* ===== Penyaringan dan tahap ===== */
  function recsNow() {
    return computeRecs(ivState.selectedMode);
  }
  function recsForPO(poId, commOnly = true) {
    return recsNow().filter((r) => r.poId === poId && (!commOnly || commOk(r.commodityId)));
  }
  // Tahap PO = amaranPo pelayan (sama dengan Pemantauan: merah >= 1 daerah merah, kuning >= 30% daerah kuning atau
  // purata PO kuning, hijau perlu liputan data >= 50%) bagi peringkat mod semasa, terburuk merentas komoditi tertapis.
  // 'tiada' = tiada rekod atau semua kelabu: kelabu, tidak pernah hijau.
  const AMARAN_LV = { merah: 'kritikal', kuning: 'waspada', hijau: 'normal' };
  function poLevel(poId) {
    const stage = MODE_STAGE[ivState.selectedMode];
    let l = 'tiada';
    IV_COMM.forEach((c) => {
      if (!commOk(c.id)) return;
      const rw = ivPoRow(poId, c.id, stage);
      if (!rw) return;
      const lv = AMARAN_LV[rw.amaranPo ? rw.amaranPo.status : rw.status];
      if (lv) l = worst(l === 'tiada' ? 'normal' : l, lv);
    });
    return l;
  }
  function districtLevel(did) {
    let l = 'tiada';
    recsNow().forEach((r) => {
      if (r.districtId === did && commOk(r.commodityId) && !r.cls.noThreshold)
        l = worst(l === 'tiada' ? 'normal' : l, r.cls.level);
    });
    return l;
  }
  const STATUS_CLS = { normal: 'hijau', waspada: 'kuning', kritikal: 'merah', tiada: 'kelabu' };
  function poPasses(p, lvl) {
    const s = ivState;
    return (
      (!s.selectedStateId || p.stateId === s.selectedStateId) &&
      (s.selectedRisk === 'all' || lvl === s.selectedRisk)
    );
  }
  const priCmp = (a, b) =>
    b.score - a.score ||
    LV_W[b.cls.level] - LV_W[a.cls.level] ||
    a.poName.localeCompare(b.poName) ||
    a.district.localeCompare(b.district);
  function priRows() {
    const s = ivState;
    return recsNow()
      .filter(
        (r) =>
          r.cls.level !== 'normal' &&
          (s.selectedRisk === 'all' || r.cls.level === s.selectedRisk) &&
          commOk(r.commodityId) &&
          (!s.selectedStateId || r.stateId === s.selectedStateId) &&
          (!s.selectedPOId || r.poId === s.selectedPOId) &&
          (!s.selectedDistrictId || r.districtId === s.selectedDistrictId),
      )
      .sort(priCmp);
  }
  // Bentuk rekod untuk NotaAmbang.butiranHTML daripada objek harga Intervensi (ivPriceFromRow)
  const rekodAmbang = (p) => ({
    harga: p.actual,
    hargaSebelum: p.previous,
    pctMinggu: p.weeklyPct,
    rmMinggu: p.weeklyRm,
    mean: p.mean,
    sd: p.sigma,
    lantai: p.floor,
    siling: p.ceiling,
    z: p.z,
    asas: p.asas,
    perubahan: p.perubahan,
    peringkat: p.peringkat,
    negeri: p.negeri,
  });
  function issueLabel(r) {
    const m = r.mode;
    const pr = m === 'pengeluar' ? 'borong' : 'runcit';
    const ar = arahRec(r);
    // Merah = Kritikal terus, selari dengan Pemantauan. Arah ikut amaran sebenar (naik atau turun).
    if (r.cls.amaranHarga) return labels.merah;
    if (r.cls.priceLevel === 'kritikal')
      return ar === 'turun' ? `Harga ${pr} jatuh` : `Kenaikan harga ${pr}`;
    return ar === 'turun'
      ? `Harga ${pr} turun, perlu perhatian`
      : `Harga ${pr} naik, perlu perhatian`;
  }
  // Arah amaran rekod: daripada pelayan; jika tiada, arah utama mod (Bekalan turun, Pasaran naik).
  const arahRec = (r) => (r.price && r.price.arah) || (r.mode === 'pengeluar' ? 'turun' : 'naik');
  function intervType(r) {
    const k = r.cls.level === 'kritikal';
    // Harga turun = lebihan bekalan (kumpul dan edar semula); harga naik = kekurangan (mobilisasi stok masuk)
    return arahRec(r) === 'turun'
      ? k
        ? 'Pengumpulan dan pengedaran semula bekalan'
        : 'Pantau dan sedia pembelian lebihan'
      : k
        ? 'Mobilisasi stok tambahan'
        : 'Pantau bekalan dan sedia stok sokongan';
  }
  const tagR = '<span class="iv-tag real">Data sedia ada</span>';
  const chip = (t, c = '') => `<span class="iv-chip ${c}">${E(t)}</span>`;
  const tagH = '<span class="iv-tag real">DB Harga</span>';
  const statusKongsiChips = (r) =>
    r.price.statusKongsi
      ? chip(
          'Pemantauan: ' + labels[r.price.statusKongsi],
          r.price.statusKongsi === 'hijau' || r.price.statusKongsi === 'kelabu' ? 'grey' : 'warn',
        )
      : '';
  const pctTxt = (x) => (fin(x) ? sgn(x, 1) + '%' : '—');
  // Satu baris harga: harga semasa, minggu sebelum + perubahan, sebab status dan tahun asas.
  function hargaRingkas(p) {
    if (!fin(p.actual)) {
      return p.ganti && fin(p.ganti.harga)
        ? `Tiada harga ladang · ${E(p.ganti.label)}: ${rmAny(p.ganti.harga)}`
        : 'Tiada harga ladang';
    }
    return `Harga semasa ${rmAny(p.actual)}${fin(p.previous) ? ` (minggu sebelum ${rmAny(p.previous)}, ${pctTxt(p.weeklyPct)})` : ''} · ${E(p.sebabKongsi)}${p.asas ? ` · asas ${p.asas}` : ''}`;
  }

  /* ===== Dispatch ===== */
  // ubah kepada true untuk papar semula panel AI Muse (sementara disembunyikan); ?muse=1 hanya untuk ujian
  const IV_SHOW_MUSE = false;
  const ivShowMuse = IV_SHOW_MUSE || /[?&]muse=1(&|$)/.test(location.search);
  (function () {
    const p = document.getElementById('ivMusePanel');
    if (p) p.hidden = !ivShowMuse;
  })();
  const ALL_PANELS = ['filters', 'map', 'log', 'pri', 'mob', 'draft', 'mar', 'muse'];
  function resetMobSel() {
    ivState.mob.refPrice = null;
    ivState.mob.candidateKey = null;
    ivState.selectedSourcePOId = null;
    ivState.selectedDestinationPOId = null;
  }
  function applyRoles() {
    const s = ivState;
    if (s.selectedMode === 'pengeluar') {
      s.selectedSourcePOId = s.selectedPOId;
      s.selectedDestinationPOId = null;
    } else {
      s.selectedDestinationPOId = s.selectedPOId;
      s.selectedSourcePOId = null;
    }
  }
  function toastSafe(m) {
    try {
      toast(m);
    } catch (_) {}
  }
  function ivDispatch(type, payload) {
    const s = ivState;
    let dirty = ALL_PANELS,
      focus = false;
    switch (type) {
      case 'setMode': {
        if (payload !== 'pengeluar' && payload !== 'pengguna') return;
        s.selectedMode = payload;
        s.selectedInterventionId = null;
        s.selectedOutletId = null;
        resetMobSel();
        applyRoles();
        s.ui.priBanner = null;
        break;
      }
      case 'setFilter': {
        const [k, v] = payload;
        if (k === 'komoditi' || k === 'varieti') {
          if (k === 'komoditi') {
            s.selectedJenis = v === 'all' || !IV_JENIS.some((j) => j.kod === v) ? null : v;
            s.selectedCommodityId = null;
          } else {
            const c = v === 'all' ? null : IV_COMMBY[v];
            s.selectedCommodityId = c && c.variety && !c.tiadaData ? v : null;
          }
          s.selectedInterventionId = null;
          s.mob.candidateKey = null;
          s.mob.refPrice = null;
        } else if (k === 'negeri') {
          s.selectedStateId = v === 'all' || !IV_STATES.some((x) => x.id === v) ? null : v;
          if (s.selectedDistrictId && !s.selectedDistrictId.startsWith(s.selectedStateId + '/'))
            s.selectedDistrictId = null;
        } else if (k === 'po') {
          if (IV_TBHBY[v]) return ivDispatch('selectTbh', v);
          if (v === 'all' || !IV_POBY[v]) {
            s.selectedPOId = null;
            s.mob.anchorTbh = null;
            s.selectedDistrictId = null;
            s.selectedOutletId = null;
            s.selectedInterventionId = null;
            resetMobSel();
            focus = true;
          } else {
            return ivDispatch('selectPO', v);
          }
        } else if (k === 'daerah') {
          return ivDispatch('selectDistrict', v === 'all' ? null : v);
        } else if (k === 'tempoh') {
          const d = +v;
          s.selectedDateRange.days = [7, 14, 30].includes(d) ? d : 30;
        } else if (k === 'risiko') {
          s.selectedRisk = ['kritikal', 'waspada', 'normal'].includes(v) ? v : 'all';
        }
        break;
      }
      case 'resetFilters': {
        Object.assign(s, {
          selectedMode: 'pengeluar',
          selectedCommodityId: null,
          selectedJenis: null,
          selectedStateId: null,
          selectedDistrictId: null,
          selectedPOId: null,
          selectedOutletId: null,
          selectedRisk: 'all',
          selectedInterventionId: null,
          selectedSourcePOId: null,
          selectedDestinationPOId: null,
        });
        s.selectedDateRange = { days: 30 };
        s.institusiOn = true;
        s.mob = {
          refPrice: null,
          wPrice: 65,
          distLimitKm: 550,
          candidateKey: null,
          lokasi: 'semua',
          paparan: 'grid',
        };
        s.ui.priBanner = null;
        s.ui.showAll = false;
        s.margin.touched = false;
        s.margin.ctx = null;
        IV_CONFIG.thresholds = JSON.parse(JSON.stringify(IV_THR_DEFAULT));
        focus = true;
        break;
      }
      case 'selectTbh': {
        // Pilih PO tambahan daripada senarai (penapis Pusat Operasi / panel margin): sama dengan klik petak
        const t = IV_TBHBY[payload];
        if (!t) return;
        s.selectedPOId = null;
        s.selectedDistrictId = null;
        s.selectedOutletId = null;
        s.selectedInterventionId = null;
        s.selectedStateId = t.stateId;
        resetMobSel();
        s.mob.anchorTbh = payload;
        s.mob.candidateKey = null;
        s.mob.refPrice = null;
        if (ivMap && window.FamaPOT && FamaPOT.tunjuk())
          ivMap.fitBounds(FamaPOT.sempadan(t), {
            padding: { top: 40, left: 60, right: 60, bottom: 60 },
            maxZoom: 10,
            duration: 700,
          });
        break; // dirty = ALL_PANELS
      }
      case 'setMobAnchor': {
        // PO tambahan sebagai PO terpilih mobilisasi (tidak mengubah PO terpilih panel lain)
        if (!IV_TBHBY[payload]) return;
        s.mob.anchorTbh = payload;
        s.mob.candidateKey = null;
        s.mob.refPrice = null;
        dirty = ['mob', 'map', 'log'];
        break;
      }
      case 'selectPO': {
        const p = IV_POBY[payload];
        if (!p) {
          toastSafe('Pilihan tidak sah, penapis diset semula');
          console.warn('PO tidak sah', payload);
          return;
        }
        s.selectedPOId = p.id;
        s.mob.anchorTbh = null;
        s.selectedStateId = p.stateId;
        s.selectedDistrictId = null;
        s.selectedOutletId = null;
        s.selectedInterventionId = null;
        resetMobSel();
        applyRoles();
        s.ui.priBanner = null;
        focus = true;
        break;
      }
      case 'selectDistrict': {
        if (payload === null || payload === s.selectedDistrictId) {
          s.selectedDistrictId = null;
          focus = true;
          break;
        }
        const d = IV_DISTBY[payload];
        if (!d) return;
        s.selectedDistrictId = d.districtId;
        if (!ivWithheld[d.poId] && s.selectedPOId !== d.poId) {
          s.selectedPOId = d.poId;
          s.selectedStateId = d.stateId;
          s.selectedOutletId = null;
          s.selectedInterventionId = null;
          resetMobSel();
          applyRoles();
        }
        focus = true;
        break;
      }
      case 'toggleOutletCat': {
        s.institusiOn = !s.institusiOn;
        dirty = ['map'];
        break;
      }
      case 'selectOutlet': {
        s.selectedOutletId = payload;
        dirty = ['map'];
        break;
      }
      case 'selectIntervention': {
        const r = recsNow().find((x) => x.id === payload);
        if (!r) return;
        s.selectedInterventionId = r.id;
        s.selectedPOId = r.poId;
        s.selectedStateId = r.stateId;
        s.selectedDistrictId = r.districtId;
        s.selectedCommodityId = r.commodityId;
        s.selectedJenis = IV_COMMBY[r.commodityId] ? IV_COMMBY[r.commodityId].jenis : null;
        s.selectedOutletId = null;
        resetMobSel();
        applyRoles();
        s.margin.touched = false;
        focus = true;
        s.ui.priBanner = { id: r.id, text: null, loading: true };
        ivRecommendBanner(r);
        toastSafe('Intervensi dipilih: ' + r.commodity + ' · ' + r.district + ' · ' + r.poName);
        break;
      }
      case 'setMob': {
        const [k, v] = payload;
        if (k === 'ref') s.mob.refPrice = v;
        else if (k === 'limit') s.mob.distLimitKm = v;
        else if (k === 'wPrice') s.mob.wPrice = clamp(Math.round(v / 5) * 5, 0, 100);
        else if (k === 'resetRef') s.mob.refPrice = null;
        dirty = k === 'resetRef' ? ['mob'] : ['mobres'];
        break;
      }
      case 'selectCandidate': {
        s.mob.candidateKey = s.mob.candidateKey === payload ? null : payload;
        const eng = curEngine();
        if (s.mob.candidateKey) {
          if (mobResolve().mode === 'pengeluar') s.selectedDestinationPOId = payload;
          else s.selectedSourcePOId = payload;
        } else applyRoles();
        dirty = ['mobres'];
        break;
      }
      case 'createDraft': {
        return createDraft();
      }
      case 'deleteDraft': {
        ivDrafts = ivDrafts.filter((d) => d.interventionId !== payload);
        saveDrafts();
        dirty = ['draft'];
        break;
      }
      case 'setMargin': {
        const [k, v] = payload;
        s.margin[k] = v;
        s.margin.touched = true;
        dirty = ['marres'];
        break;
      }
      case 'resetMargin': {
        s.margin.touched = false;
        s.margin.ctx = null;
        dirty = ['mar'];
        break;
      }
      case 'museWeek': {
        const tersedia = (museData && museData.mingguTersedia) || [];
        const cur = s.muse.weekStart;
        let target = null;
        if (payload === 'prev' || payload === 'next') {
          const i = tersedia.indexOf(cur);
          const j = payload === 'prev' ? i - 1 : i + 1;
          if (i >= 0 && j >= 0 && j < tersedia.length) target = tersedia[j];
        } else {
          const minggu = weekStart(myDate(new Date(museNow()).toISOString()));
          target = tersedia.includes(minggu) ? minggu : tersedia[tersedia.length - 1] || null;
        }
        if (!target || target === cur) return false;
        ivLoadMuse(target);
        return true;
      }
      case 'musePage': {
        const n = museItems().length,
          pages = Math.max(1, Math.ceil(n / MUSE_PAGE));
        const p = Math.min(pages - 1, Math.max(0, s.muse.page + (payload === 'prev' ? -1 : 1)));
        if (p === s.muse.page) return false;
        s.muse.page = p;
        dirty = ['muse'];
        break;
      }
      case 'setThreshold': {
        const [m, k, v] = payload;
        const o = IV_CONFIG.thresholds[m];
        const w = Math.abs(o.warnPct),
          c = Math.abs(o.critPct);
        let nw = w,
          nc = c;
        if (k === 'warn') nw = v;
        else nc = v;
        if (!(nw >= 1 && nw <= 50 && nc > nw && nc <= 90)) return false;
        const sg = m === 'pengeluar' ? -1 : 1;
        o.warnPct = sg * nw;
        o.critPct = sg * nc;
        break;
      }
      default:
        return;
    }
    if (focus) ivFocusMap();
    ivRender(dirty);
    return true;
  }

  /* ===== Peta ===== */
  const MY_BOUNDS = (typeof FAMA_MAP_CONFIG !== 'undefined' && FAMA_MAP_CONFIG.bounds) || [
    [99.5, 0.8],
    [119.5, 7.5],
  ];
  let ivMap = null,
    ivMapLoaded = false,
    ivMapTimer = null,
    ivMapWarned = false,
    ivPoMk = [],
    ivDistMk = [],
    ivOutMk = [],
    ivPopup = null;
  function ivMapBox() {
    return $i('ivMap');
  }
  function ivInitMap() {
    if (ivMap) return;
    const sk = $i('ivMapSkel'),
      fb = $i('ivMapFallback');
    if (typeof maplibregl === 'undefined' || failFlags.map) {
      const injected = failFlags.map;
      failFlags.map = false;
      if (!ivMapWarned) {
        ivMapWarned = true;
        console.warn(
          'Peta intervensi tidak dapat dimulakan',
          injected ? '(disuntik)' : 'MapLibre tiada',
        );
      }
      ivState.ui.mapError = 'fallback';
      sk.hidden = true;
      ivRenderMapFallback();
      return;
    }
    try {
      fb.hidden = true;
      sk.hidden = false;
      ivState.ui.mapError = null;
      const cfg = window.FAMA_MAP_CONFIG || {};
      ivMap = new maplibregl.Map({
        container: 'ivMap',
        style: cfg.style || 'https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json',
        bounds: MY_BOUNDS,
        fitBoundsOptions: { padding: 20 },
        attributionControl: true,
        cooperativeGestures: true,
        dragRotate: false,
        pitchWithRotate: false,
        locale: {
          'CooperativeGesturesHandler.WindowsHelpText': 'Tekan Ctrl + skrol untuk zum peta',
          'CooperativeGesturesHandler.MacHelpText': 'Tekan ⌘ + skrol untuk zum peta',
          'CooperativeGesturesHandler.MobileHelpText': 'Guna dua jari untuk gerakkan peta',
        },
      });
      ivMap.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
      if (window.FamaPOT) {
        FamaPOT.pasangZum(ivMap);
        FamaPOT.pasangButang($i('ivPoTbhCtl'));
      }
      if (window.ResizeObserver) {
        if (ivMap._ro) ivMap._ro.disconnect();
        ivMap._ro = new ResizeObserver(() => {
          try {
            if (ivMap) ivMap.resize();
          } catch (_) {}
        });
        ivMap._ro.observe(document.querySelector('.iv-map-frame'));
      }
      ivMap.on('load', () => {
        ivMapLoaded = true;
        ivState.ui.mapReady = true;
        ivState.ui.mapError = null;
        clearTimeout(ivMapTimer);
        sk.hidden = true;
        ivDrawDistrictLayer();
        ivRenderMapBanner();
      });
      ivMap.on('error', () => {
        if (!ivMapLoaded && !ivState.ui.mapError) {
          ivState.ui.mapError = 'style';
          sk.hidden = true;
          if (!ivMapWarned) {
            ivMapWarned = true;
            console.warn('Peta asas intervensi tidak dapat dimuatkan');
          }
          ivRenderMapBanner();
        }
      });
      ivMapTimer = setTimeout(() => {
        if (!ivMapLoaded) {
          ivState.ui.mapError = 'style';
          sk.hidden = true;
          if (!ivMapWarned) {
            ivMapWarned = true;
            console.warn('Peta asas intervensi lambat dimuatkan');
          }
          ivRenderMapBanner();
        }
      }, 10000);
    } catch (err) {
      if (!ivMapWarned) {
        ivMapWarned = true;
        console.warn('Peta intervensi tidak dapat dimulakan', err);
      }
      ivMap = null;
      ivState.ui.mapError = 'fallback';
      sk.hidden = true;
      ivRenderMapFallback();
    }
    ivRenderMap();
  }
  function ivRetryMap() {
    try {
      if (ivMap) {
        ivMap.remove();
      }
    } catch (_) {}
    ivMap = null;
    ivMapLoaded = false;
    ivMapWarned = false;
    ivPoMk = [];
    ivDistMk = [];
    ivOutMk = [];
    ivState.ui.mapError = null;
    $i('ivMapFallback').hidden = true;
    ivInitMap();
  }
  function ivFocusMap() {
    if (!ivMap) return;
    const s = ivState;
    try {
      const d = s.selectedDistrictId && IV_DISTBY[s.selectedDistrictId];
      const FD = window.FamaDaerah && window.FamaDaerah.sedia() ? window.FamaDaerah : null;
      if (d && !ivWithheld[d.poId]) {
        const rf = FD && FD.fitur(d.negeri, d.name);
        if (rf) ivMap.fitBounds(FD.sempadan(rf), { padding: 60, maxZoom: 11, duration: 700 });
        else ivMap.flyTo({ center: [d.lon, d.lat], zoom: 10.5, duration: 700 });
        return;
      }
      const p = s.selectedPOId && IV_POBY[s.selectedPOId];
      if (p) {
        const b = new maplibregl.LngLatBounds([p.lon, p.lat], [p.lon, p.lat]);
        if (!ivWithheld[p.id])
          p.districts.forEach((x) => {
            const rf = FD && FD.fitur(p.negeri, x[0]);
            if (rf) FD.sempadan(rf).forEach((c) => b.extend(c));
            else b.extend([x[2], x[1]]);
          });
        ivMap.fitBounds(b, { padding: 60, maxZoom: 10, duration: 700 });
        return;
      }
      ivMap.fitBounds(MY_BOUNDS, { padding: 20, duration: 700 });
    } catch (err) {
      console.warn('Gerakan peta gagal', err);
    }
  }
  function mkEl(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function ivRenderMapFallback() {
    const fb = $i('ivMapFallback');
    fb.hidden = false;
    fb.innerHTML = `<div class="iv-banner bad">Peta tidak dapat dimuatkan. Pilihan PO melalui senarai masih berfungsi.</div><button type="button" class="button" data-iv-act="mapRetry">Cuba Semula</button><div class="iv-fb-grid">${IV_PO.map(
      (p) => {
        const l = poLevel(p.id);
        return `<button type="button" class="iv-fb-btn status-${STATUS_CLS[l]}" data-iv-act="selPO" data-iv-arg="${E(p.id)}">${E(p.name)}<br><small>${LV_LABEL[l]}</small></button>`;
      },
    ).join('')}</div>`;
  }
  function ivRenderMapBanner() {
    const b = $i('ivMapBanner');
    const s = ivState;
    let h = '';
    if (s.ui.mapError === 'style')
      h += `<div class="iv-banner">Peta asas tidak dapat dimuatkan. Penanda PO tetap berfungsi. <button type="button" class="button tiny ghost" data-iv-act="mapRetry">Cuba Semula</button></div>`;
    if (s.selectedPOId && ivWithheld[s.selectedPOId])
      h += `<div class="iv-banner info">Pemetaan daerah untuk PO ini belum disediakan. Daerah dan outlet tidak dipaparkan.</div>`;
    b.innerHTML = h;
  }
  function circlePoly(lon, lat, rKm, n = 24) {
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * 2 * Math.PI;
      pts.push([
        lon + (rKm / 111.32 / Math.cos((lat * Math.PI) / 180)) * Math.cos(a),
        lat + (rKm / 110.57) * Math.sin(a),
      ]);
    }
    return pts;
  }
  function ivDrawDistrictLayer() {
    if (!ivMap || !ivMapLoaded) return;
    try {
      const s = ivState,
        p = s.selectedPOId && IV_POBY[s.selectedPOId];
      // Poligon sebenar (FamaDaerah) jika nama daerah dipadankan; selainnya bulatan anggaran lama.
      const FD = window.FamaDaerah && window.FamaDaerah.sedia() ? window.FamaDaerah : null;
      const dipakai = new Map();
      const feats = [];
      if (p && !ivWithheld[p.id])
        IV_DISTRICTS.filter((d) => d.poId === p.id).forEach((d) => {
          const rf = FD && FD.fitur(d.negeri, d.name);
          const sel = d.districtId === s.selectedDistrictId ? 1 : 0;
          if (rf && dipakai.has(rf)) {
            if (sel) dipakai.get(rf).properties.sel = 1;
            return;
          }
          if (FD && !rf)
            console.debug('Daerah tiada padanan GeoJSON, guna kawasan anggaran:', d.name);
          const f = {
            type: 'Feature',
            properties: {
              name: rf ? d.name : d.name + ' (anggaran)',
              lvl: districtLevel(d.districtId),
              sel,
            },
            geometry: rf
              ? rf.geometry
              : { type: 'Polygon', coordinates: [circlePoly(d.lon, d.lat, 10)] },
          };
          if (rf) dipakai.set(rf, f);
          feats.push(f);
        });
      const data = { type: 'FeatureCollection', features: feats };
      // Kawasan Kritikal berdenyut lembut (tiada denyut jika pengguna pilih kurang gerak)
      if (window.FamaDaerah)
        window.FamaDaerah.denyut(
          ivMap,
          'iv-districts-denyut',
          feats.some((f) => f.properties.lvl === 'kritikal'),
        );
      const src = ivMap.getSource('iv-districts');
      if (src) {
        src.setData(data);
        return;
      }
      ivMap.addSource('iv-districts', { type: 'geojson', data });
      const col = [
        'match',
        ['get', 'lvl'],
        'kritikal',
        '#ff4e63',
        'waspada',
        '#ffbd43',
        'normal',
        '#22d88a',
        '#7f9bb8',
      ];
      ivMap.addLayer({
        id: 'iv-districts-fill',
        type: 'fill',
        source: 'iv-districts',
        paint: { 'fill-color': col, 'fill-opacity': 0.28 },
      });
      ivMap.addLayer({
        id: 'iv-districts-denyut',
        type: 'fill',
        source: 'iv-districts',
        filter: ['==', ['get', 'lvl'], 'kritikal'],
        paint: { 'fill-color': '#ff4e63', 'fill-opacity': 0.14 },
      });
      ivMap.addLayer({
        id: 'iv-districts-line',
        type: 'line',
        source: 'iv-districts',
        paint: {
          'line-color': col,
          'line-width': ['case', ['==', ['get', 'sel'], 1], 3.5, 2],
          'line-dasharray': [2, 2],
        },
      });
    } catch (err) {
      console.warn('Lapisan kawasan daerah gagal', err);
    }
  }
  window.addEventListener('fama-daerah-sedia', ivDrawDistrictLayer);
  /* ----- Harga institusi (pasar borong / pasar awam) bagi PO terpilih -----
     Sumber: /api/harga?aras=institusi (cache harga-institusi.json, 4 minggu ISO terakhir). Status institusi
     dibanding dengan ambang negeri (ambang tiada pada aras institusi). Koordinat daripada
     config/institusi-koordinat.json (geokod OSM; "anggaran"/"kawasan" = berhampiran pusat daerah). */
  const INSD = { rows: {}, memuat: {}, ralat: {} };
  const INSQ = {
    BORONG: { peringkat: 'BORONG', arah: 'dua', aras: 'institusi' },
    RUNCIT: { peringkat: 'RUNCIT', arah: 'dua', aras: 'institusi' },
  };
  const INS_JENIS = {
    BORONG: { label: 'Pasar Borong', glyph: 'PB' },
    RUNCIT: { label: 'Pasar Runcit', glyph: 'PR' },
  };
  const INS_ANGGARAN = new Set(['anggaran', 'kawasan']);
  function ivInsPeringkat() {
    return STAGE_KEY[MODE_STAGE[ivState.selectedMode]];
  }
  function ivInsMuat(pr) {
    if (INSD.rows[pr] || INSD.memuat[pr] || INSD.ralat[pr]) return;
    INSD.memuat[pr] = true;
    HARGADB.ringkasan(INSQ[pr]).then(
      (r) => {
        INSD.rows[pr] = (r && r.baris) || [];
        INSD.memuat[pr] = false;
        ivRenderMap();
      },
      () => {
        INSD.memuat[pr] = false;
        INSD.ralat[pr] = true;
        ivRenderMap();
      },
    );
  }
  // Institusi di bawah PO terpilih (dan daerah terpilih), dikumpul ikut institusi. Baris komoditi ditapis
  // ikut penapis komoditi; status institusi = status terburuk antara baris yang lulus penapis.
  // Sasaran lapisan institusi: PO tambahan terpilih (petak diklik, suis PO Tambahan ON) didahulukan,
  // jika tidak PO utama terpilih. null = tiada PO dipilih.
  function ivInsSasaran() {
    const s = ivState;
    const t = s.mob.anchorTbh;
    if (t && IV_TBHBY[t] && window.FamaPOT && FamaPOT.tunjuk())
      return { id: t, tambahan: true, nama: IV_TBHBY[t].name };
    const p = s.selectedPOId;
    if (p && !ivWithheld[p]) return { id: p, tambahan: false, nama: IV_POBY[p].name };
    return null;
  }
  function ivInstitusiPO(opt) {
    const s = ivState,
      sas = ivInsSasaran(),
      pr = ivInsPeringkat();
    const hasil = {
      peringkat: pr,
      sasaran: sas,
      senarai: [],
      tiadaKoord: [],
      memuat: false,
      ralat: false,
    };
    if (!sas) return hasil;
    const p = sas.id;
    const padanPO = sas.tambahan
      ? (r) => Array.isArray(r.poTambahan) && r.poTambahan.includes(p)
      : (r) => r.po === p;
    ivInsMuat(pr);
    const rows = INSD.rows[pr];
    if (!rows) {
      hasil.memuat = !!INSD.memuat[pr];
      hasil.ralat = !!INSD.ralat[pr];
      return hasil;
    }
    const pasang = new Map();
    IV_COMM.filter((c) => commOk(c.id)).forEach((c) =>
      ivDbPairs(c.id).forEach(([k, v]) => pasang.set(k + '|' + v, c.id)),
    );
    const dSel =
      !sas.tambahan && s.selectedDistrictId && !(opt && opt.semuaDaerah)
        ? IV_DISTRICTS.find((d) => d.districtId === s.selectedDistrictId)
        : null;
    const dn = dSel ? ivNorm(dSel.name) : null;
    const by = new Map();
    rows.forEach((r) => {
      if (!padanPO(r) || !r.institusi || (dn && ivNorm(r.daerah) !== dn)) return;
      const id = r.daerah + '|' + r.institusi;
      let g = by.get(id);
      if (!g) {
        g = {
          id,
          nama: r.institusi,
          daerah: r.daerah,
          negeri: r.negeri,
          lat: r.lat,
          lon: r.lon,
          lokasiStatus: r.lokasiStatus,
          peringkat: r.peringkat,
          rows: [],
          status: 'kelabu',
        };
        by.set(id, g);
      }
      const cid = pasang.get(r.commodity + '|' + r.variety);
      if (!cid) return;
      g.rows.push(Object.assign({ cid }, r));
      if ((STATUS_W[r.status] ?? -1) > STATUS_W[g.status]) g.status = r.status;
    });
    by.forEach((g) => {
      g.rows.sort(
        (a, b) =>
          (STATUS_W[b.status] ?? -1) - (STATUS_W[a.status] ?? -1) ||
          Math.abs(b.pctMinggu || 0) - Math.abs(a.pctMinggu || 0),
      );
      (fin(g.lat) && fin(g.lon) ? hasil.senarai : hasil.tiadaKoord).push(g);
    });
    const ikutNama = (a, b) => a.nama.localeCompare(b.nama);
    hasil.senarai.sort(ikutNama);
    hasil.tiadaKoord.sort(ikutNama);
    return hasil;
  }
  function institusiPopupHTML(g) {
    const jenis = INS_JENIS[g.peringkat] || { label: g.peringkat };
    const kelas = { merah: 'red', kuning: 'yellow', hijau: 'green', kelabu: 'grey' };
    const lbl = (st) => labels[st] || labels.kelabu;
    const isu = g.rows.filter((r) => r.status === 'merah' || r.status === 'kuning');
    const senarai = isu.length ? isu : g.rows;
    const baris = senarai.map((r) => {
      const butir = [];
      if (fin(r.hargaSebelum)) butir.push(`minggu sebelum ${rmPos(r.hargaSebelum)}`);
      if (fin(r.pctMinggu) && !/minggu ke minggu/.test(r.sebab || ''))
        butir.push(`perubahan ${r.pctMinggu >= 0 ? '+' : ''}${r.pctMinggu.toFixed(1)}%`);
      const ak =
        (r.status === 'merah' || r.status === 'kuning') && HARGADB.arah(r)
          ? ' arah-' + HARGADB.arah(r)
          : '';
      return `<div class="ph-amaran${ak}"><div class="ph-amaran-tajuk"><i class="dot ${kelas[r.status] || 'grey'}"></i>${HARGADB.arahHTML(r, { ringkas: true })}<b>${E(commName(r.cid))}</b> · ${rmPos(r.harga)}${r.unit ? ' / ' + E(r.unit) : ''} · ${E(lbl(r.status))}</div>${r.sebab ? `<div class="ph-amaran-sebab">${E(r.sebab)}</div>` : ''}${butir.length ? `<div class="ph-amaran-daerah">${E(butir.join(' · '))}</div>` : ''}${NotaAmbang.butiranHTML(r)}</div>`;
    });
    const mg = g.rows[0] && g.rows[0].minggu && g.rows[0].minggu.iso;
    const tajuk = !g.rows.length
      ? ''
      : (isu.length ? `Amaran harga (${isu.length} komoditi merah/kuning)` : 'Tiada amaran harga') +
        (mg ? ` · minggu ${mg}` : '');
    const isi = !g.rows.length
      ? '<div class="outlet-note">Tiada data harga bagi tapisan semasa.</div>'
      : typeof senaraiAmaranHTML === 'function'
        ? senaraiAmaranHTML(tajuk, baris)
        : `<div class="ph-out">${E(tajuk)}</div><div class="ph-amaran-senarai">${baris.join('')}</div>`;
    const anggaran = INS_ANGGARAN.has(g.lokasiStatus)
      ? '<div class="outlet-note">Lokasi anggaran (berhampiran pusat daerah), bukan lokasi sebenar.</div>'
      : '';
    return `<div class="daerah-popup iv-inst-pop"><div class="ph-name">${E(g.nama)}</div><div class="ph-sub">${E(jenis.label)} · ${E(g.daerah)}, ${E(g.negeri)} · ${E(lbl(g.status))}</div>${anggaran}${isi}<div class="outlet-note">Status dibanding dengan ambang negeri.</div></div>`;
  }
  /* ----- PO tambahan (FIS 2.1): status harga daripada mod yang sedang dipilih ----- */
  const TBHD = { sedia: false, memuat: false, rows: [] };
  const TBHQ = [
    { peringkat: 'BORONG', aras: 'po_tambahan', arah: 'dua' },
    { peringkat: 'RUNCIT', aras: 'po_tambahan', arah: 'dua' },
  ];
  function ivTbhMuat() {
    if (!window.FamaPOT || !FamaPOT.bil() || TBHD.sedia || TBHD.memuat) return;
    TBHD.memuat = true;
    Promise.all(TBHQ.map((q) => HARGADB.ringkasan(q))).then(
      (rs) => {
        TBHD.rows = rs.flatMap((r) => r.baris || []);
        TBHD.sedia = true;
        TBHD.memuat = false;
        ivRenderMapMarkers();
      },
      () => {
        TBHD.memuat = false;
      },
    );
  }
  function ivTbhInfo(p, peringkat, padanan) {
    let t = null;
    TBHD.rows.forEach((r) => {
      if (
        r.po === p.id &&
        r.peringkat === peringkat &&
        padanan.has(r.commodity + '|' + r.variety) &&
        (!t || HARGADB.BOBOT[r.status] > HARGADB.BOBOT[t.status])
      )
        t = r;
    });
    const status = t ? t.status : 'kelabu';
    const rr = TBHD.rows.filter(
      (r) =>
        r.po === p.id && r.peringkat === peringkat && padanan.has(r.commodity + '|' + r.variety),
    );
    return {
      status,
      statusTeks: labels[status],
      sebab: t ? t.sebab : null,
      amaranHTML: FamaPOT.amaranHTML(rr, (r) => HARGADB.tajuk(r.variety) || r.commodity),
    };
  }
  function ivRenderTbhMarkers() {
    if (!ivMap || !window.FamaPOT || !FamaPOT.tunjuk()) return;
    ivTbhMuat();
    const s = ivState;
    const peringkat = STAGE_KEY[MODE_STAGE[s.selectedMode]];
    const padanan = new Set(
      IV_COMM.filter((c) => commOk(c.id)).flatMap((c) =>
        ivDbPairs(c.id).map(([k, v]) => k + '|' + v),
      ),
    );
    FamaPOT.senarai().forEach((p) => {
      const inf = ivTbhInfo(p, peringkat, padanan);
      const dipilih = s.mob.anchorTbh === p.id;
      const el = FamaPOT.penanda(p, inf.status, inf.statusTeks, {
        kecil: !!s.selectedPOId && !dipilih,
        dipilih,
      });
      FamaPOT.pasangHover(ivMap, el, p, () => inf);
      const go = () => {
        if (IV_TBHBY[p.id]) ivDispatch('setMobAnchor', p.id);
        if (ivPopup) ivPopup.remove();
        ivPopup = null;
        FamaPOT.tutup();
        // Pada peranti sentuh, tunggu zum supaya pop-up muat di dalam peta.
        if (FamaPOT.sentuh()) {
          ivTbhPopupTunda = () => {
            ivTbhPopupTunda = null;
            if (ivPopup) ivPopup.remove();
            ivPopup = FamaPOT.bukaPopup(ivMap, p, inf);
          };
          ivMap.once('moveend', ivTbhPopupTunda);
        }
        ivMap.fitBounds(FamaPOT.sempadan(p), {
          padding: { top: 40, left: 60, right: 60, bottom: 220 },
          maxZoom: 10,
          duration: 700,
        });
      };
      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        go();
      });
      el.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          go();
        }
      });
      ivTbhMk.push(
        new maplibregl.Marker({ element: el, anchor: 'center' })
          .setLngLat([p.lon, p.lat])
          .addTo(ivMap),
      );
    });
  }
  let ivTbhMk = [];
  let ivTbhPopupTunda = null;
  window.addEventListener('fama-po-tambahan', () => {
    ivRenderMapMarkers();
    // panel logistik memaparkan PO tambahan terpilih hanya bila lapisan PO tambahan dipaparkan
    if (ivState.mob.anchorTbh) ivRender(['log']);
  });
  // Buka pop-up yang sentiasa muat dalam peta Intervensi (sama dengan pop-up PO di Pemantauan):
  // tinggi dihadkan kepada tinggi peta (kandungan diskrol); dibuka di atas atau di bawah titik jika muat,
  // jika tidak di sisi titik (kiri/kanan ikut ruang) dan dianjak menegak supaya kekal dalam peta.
  function ivBukaPopupMuat(opts, ll, html) {
    const O = typeof opts.offset === 'number' ? opts.offset : 14;
    const H = ivMap.getContainer().clientHeight,
      W = ivMap.getContainer().clientWidth;
    const buka = (o) => {
      const pp = new maplibregl.Popup(o).setLngLat(ll).setHTML(html).addTo(ivMap);
      const isi = pp.getElement().querySelector('.maplibregl-popup-content');
      if (isi) {
        isi.style.maxHeight = Math.max(140, H - 24) + 'px';
        isi.style.overflowY = 'auto';
      }
      return pp;
    };
    let pp = buka({ ...opts, offset: O });
    const ht = pp.getElement().offsetHeight,
      wd = pp.getElement().offsetWidth;
    const pt = ivMap.project(ll);
    // hujung mendatar: elak terkeluar di tepi kiri/kanan peta
    const sisi = pt.x - wd / 2 < 4 ? '-left' : pt.x + wd / 2 > W - 4 ? '-right' : '';
    if (pt.y + O + ht <= H - 4) {
      pp.remove();
      pp = buka({ ...opts, offset: O, anchor: 'top' + sisi });
    } else if (pt.y - O - ht >= 4) {
      pp.remove();
      pp = buka({ ...opts, offset: O, anchor: 'bottom' + sisi });
    } else {
      const side = W - pt.x >= pt.x ? 'left' : 'right';
      let dy = 0;
      if (pt.y - ht / 2 < 4) dy = ht / 2 - pt.y + 4;
      else if (pt.y + ht / 2 > H - 4) dy = H - 4 - ht / 2 - pt.y;
      pp.remove();
      pp = buka({ ...opts, anchor: side, offset: [side === 'left' ? O : -O, dy] });
      if (dy) pp.addClassName('po-hover-notip');
    }
    return pp;
  }
  /* ----- Pop-up hover PO utama: senarai komoditi beramaran bagi peringkat mod semasa ----- */
  let ivPoHoverPop = null,
    ivPoHoverPemasa = null;
  function ivPoHoverTutup() {
    clearTimeout(ivPoHoverPemasa);
    if (ivPoHoverPop) ivPoHoverPop.remove();
    ivPoHoverPop = null;
  }
  function ivPoHoverJadual() {
    clearTimeout(ivPoHoverPemasa);
    ivPoHoverPemasa = setTimeout(ivPoHoverTutup, 220);
  }
  function ivPoHoverHTML(p, lvl) {
    const stage = MODE_STAGE[ivState.selectedMode];
    const pr = STAGE_KEY[stage];
    const head = `<div class="ph-name">${E(p.name)}</div><div class="ph-sub">${E(p.negeri)} · <span class="status-text status-${STATUS_CLS[lvl]}">● ${E(LV_LABEL[lvl])}</span> · Harga ${E(stage)}</div>`;
    if (!IVH.sedia) return head + '<div class="outlet-note">Memuatkan status harga…</div>';
    const pasang = new Map();
    IV_COMM.filter((c) => commOk(c.id)).forEach((c) =>
      ivDbPairs(c.id).forEach(([k, v]) => pasang.set(k + '|' + v, c.id)),
    );
    const st = (r) => (r.amaranPo ? r.amaranPo.status : r.status);
    const rr = [...((IVH.idxPO[pr] && IVH.idxPO[pr].values()) || [])].filter(
      (r) => r.po === p.id && pasang.has(r.commodity + '|' + r.variety),
    );
    const W = { merah: 2, kuning: 1 };
    const isu = rr
      .filter((r) => W[st(r)])
      .sort(
        (a, b) =>
          W[st(b)] - W[st(a)] ||
          ((b.amaranPo && b.amaranPo.daerah.merah) || 0) -
            ((a.amaranPo && a.amaranPo.daerah.merah) || 0),
      );
    if (!isu.length)
      return (
        head +
        `<div class="outlet-note">${rr.length ? 'Tiada amaran harga bagi tapisan semasa.' : 'Tiada data harga bagi tapisan semasa.'}</div>`
      );
    const kelas = { merah: 'red', kuning: 'yellow' };
    const baris = isu.map((r) => {
      const s = st(r);
      const a = HARGADB.arah(r);
      const d = r.amaranPo && r.amaranPo.daerah;
      const ringkas = d
        ? `${d.merah} ${labels.merah} · ${d.kuning} ${labels.kuning} · ${d.hijau} ${labels.hijau} · ${d.kelabu} tiada data (daripada ${d.jumlah} daerah)`
        : '';
      const sebab = (r.amaranPo ? r.amaranPo.sebab : r.sebab) || '';
      return `<div class="ph-amaran${a ? ' arah-' + a : ''}"><div class="ph-amaran-tajuk"><i class="dot ${kelas[s]}"></i>${HARGADB.arahHTML(r, { ringkas: true })}<b>${E(commName(pasang.get(r.commodity + '|' + r.variety)))}</b> · ${E(STAGE_LABEL[r.peringkat] || r.peringkat)}${fin(r.harga) ? ' · ' + rmAny(r.harga) : ''} · ${E(labels[s])}</div>${sebab ? `<div class="ph-amaran-sebab">${E(sebab)}</div>` : ''}${ringkas ? `<div class="ph-amaran-daerah">${E(ringkas)}</div>` : ''}${NotaAmbang.butiranHTML(r)}</div>`;
    });
    const mg = isu[0].minggu && isu[0].minggu.iso ? ` · minggu ${isu[0].minggu.iso}` : '';
    const tajuk = `Amaran harga (${isu.length} komoditi merah/kuning)${mg}`;
    return (
      head +
      (typeof senaraiAmaranHTML === 'function'
        ? senaraiAmaranHTML(tajuk, baris)
        : `<div class="ph-out">${E(tajuk)}</div><div class="ph-amaran-senarai">${baris.join('')}</div>`)
    );
  }
  function ivPoHoverBuka(p, lvl) {
    if (!ivMap || (window.FamaPOT && FamaPOT.sentuh())) return;
    clearTimeout(ivPoHoverPemasa);
    if (ivPoHoverPop && ivPoHoverPop._poId === p.id) return;
    ivPoHoverTutup();
    if (window.FamaPOT) FamaPOT.tutup();
    const pp = ivBukaPopupMuat(
      {
        closeButton: false,
        closeOnClick: false,
        focusAfterOpen: false,
        offset: 16,
        maxWidth: '300px',
        className: 'po-hover-popup po-tbh-hover iv-po-hover',
      },
      [p.lon, p.lat],
      ivPoHoverHTML(p, lvl),
    );
    pp._poId = p.id;
    pp.getElement().addEventListener('mouseenter', () => clearTimeout(ivPoHoverPemasa));
    pp.getElement().addEventListener('mouseleave', ivPoHoverJadual);
    ivPoHoverPop = pp;
  }
  function ivRenderMapMarkers() {
    ivPoHoverTutup();
    if (ivMap && ivTbhPopupTunda) ivMap.off('moveend', ivTbhPopupTunda);
    ivTbhPopupTunda = null;
    ivTbhMk.forEach((m) => m.remove());
    ivTbhMk = [];
    if (window.FamaPOT) FamaPOT.tutup();
    if (ivMap && window.FamaPOT) {
      const tambahan = FamaPOT.tunjuk() ? IV_TBHBY[ivState.mob.anchorTbh] : null;
      FamaPOT.sorot(ivMap, tambahan);
    }
    ivPoMk.forEach((m) => m.remove());
    ivDistMk.forEach((m) => m.remove());
    ivOutMk.forEach((m) => m.remove());
    ivPoMk = [];
    ivDistMk = [];
    ivOutMk = [];
    if (ivPopup) {
      ivPopup.remove();
      ivPopup = null;
    }
    if (!ivMap) return;
    const s = ivState;
    // PO tambahan didaftarkan dahulu untuk mengekalkan susunan penanda.
    ivRenderTbhMarkers();
    IV_PO.forEach((p) => {
      const lvl = poLevel(p.id),
        sel = s.selectedPOId === p.id,
        pass = poPasses(p, lvl);
      const show = s.selectedPOId ? s.selectedRisk === 'all' || lvl === s.selectedRisk : pass;
      if (!show && !sel) return;
      const el = mkEl(
        'div',
        `po-marker iv-po-marker status-${STATUS_CLS[lvl]}${sel ? ' iv-sel' : ''}${!pass ? ' iv-outside' : ''}${s.selectedPOId && !sel ? ' compact' : ''}`,
      );
      el.tabIndex = 0;
      el.setAttribute('role', 'button');
      el.setAttribute('aria-label', `${p.name}, ${LV_LABEL[lvl]}`);
      el.dataset.ivPo = p.id;
      // Hover: pop-up senarai komoditi beramaran (sama dengan Pemantauan), bukan tooltip biasa
      el.addEventListener('mouseenter', () => ivPoHoverBuka(p, lvl));
      el.addEventListener('mouseleave', ivPoHoverJadual);
      el.addEventListener('focus', () => ivPoHoverBuka(p, lvl));
      el.addEventListener('blur', ivPoHoverTutup);
      el.append(mkEl('span', 'halo'), mkEl('span', 'core'));
      if (!s.selectedPOId) {
        const [sauh, lx = 0, ly = 0] = IV_CONFIG.labelShift[p.id] || ['r'];
        const t = mkEl('span', `map-label po-label sauh-${sauh}`, p.label);
        t.style.setProperty('--lx', lx + 'px');
        t.style.setProperty('--ly', ly + 'px');
        el.append(t);
      }
      const go = () => {
        ivPoHoverTutup();
        ivDispatch('selectPO', p.id);
      };
      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        go();
      });
      el.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          go();
        }
      });
      ivPoMk.push(
        new maplibregl.Marker({ element: el, anchor: 'center' })
          .setLngLat([p.lon, p.lat])
          .addTo(ivMap),
      );
    });
    const p = s.selectedPOId && IV_POBY[s.selectedPOId];
    if (p && !ivWithheld[p.id]) {
      IV_DISTRICTS.filter((d) => d.poId === p.id).forEach((d) => {
        const lv = districtLevel(d.districtId);
        const el = mkEl(
          'div',
          `iv-dist status-${lv === 'tiada' ? 'tiada' : STATUS_CLS[lv]}${s.selectedDistrictId === d.districtId ? ' iv-sel' : ''}`,
        );
        el.tabIndex = 0;
        el.setAttribute('role', 'button');
        el.setAttribute('aria-label', `Daerah ${d.name} (kawasan anggaran)`);
        el.dataset.ivDist = d.districtId;
        el.append(mkEl('span', 'dot-core'), mkEl('span', 'map-label', d.name));
        const go = () => ivDispatch('selectDistrict', d.districtId);
        el.addEventListener('click', (ev) => {
          ev.stopPropagation();
          go();
        });
        el.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter' || ev.key === ' ') {
            ev.preventDefault();
            go();
          }
        });
        ivDistMk.push(
          new maplibregl.Marker({ element: el, anchor: 'center' })
            .setLngLat([d.lon, d.lat])
            .addTo(ivMap),
        );
      });
    }
    {
      // Institusi: PO tambahan terpilih atau PO utama terpilih (ivInsSasaran)
      if (s.institusiOn && ivInsSasaran()) {
        ivInstitusiPO().senarai.forEach((g) => {
          const jenis = INS_JENIS[g.peringkat] || { label: g.peringkat, glyph: '•' };
          const anggaran = INS_ANGGARAN.has(g.lokasiStatus);
          const el = mkEl(
            'button',
            `iv-inst jenis-${String(g.peringkat).toLowerCase()} status-${g.status}${anggaran ? ' iv-anggaran' : ''}${s.selectedOutletId === g.id ? ' iv-sel' : ''}`,
          );
          el.type = 'button';
          el.append(mkEl('span', '', jenis.glyph));
          el.setAttribute(
            'aria-label',
            `${g.nama}, ${jenis.label}, ${labels[g.status] || labels.kelabu}`,
          );
          el.title = `${g.nama} · ${labels[g.status] || labels.kelabu}${anggaran ? ' (lokasi anggaran)' : ''}`;
          el.dataset.ivInstitusi = g.id;
          el.addEventListener('click', (ev) => {
            ev.stopPropagation();
            s.selectedOutletId = g.id;
            ivOutMk.forEach((m) =>
              m.getElement().classList.toggle('iv-sel', m.getElement() === el),
            );
            if (ivPopup) ivPopup.remove();
            ivPopup = ivBukaPopupMuat(
              { offset: 14, maxWidth: '300px', className: 'daerah-popup-gelap iv-inst-popup' },
              [g.lon, g.lat],
              institusiPopupHTML(g),
            );
          });
          ivOutMk.push(
            new maplibregl.Marker({ element: el, anchor: 'center' })
              .setLngLat([g.lon, g.lat])
              .addTo(ivMap),
          );
        });
      }
    }
  }
  function ivRenderMap() {
    const s = ivState;
    $i('ivModePengeluar').setAttribute('aria-selected', String(s.selectedMode === 'pengeluar'));
    $i('ivModePengguna').setAttribute('aria-selected', String(s.selectedMode === 'pengguna'));
    $i('ivMapHint').textContent =
      s.selectedMode === 'pengeluar'
        ? 'Penunjuk: Harga Borong · amaran bila harga naik melepasi siling atau turun di bawah lantai'
        : 'Penunjuk: Harga Runcit · amaran bila harga naik melepasi siling atau turun di bawah lantai';
    $i('ivMapBack').hidden = !s.selectedPOId;
    const cnt = { normal: 0, waspada: 0, kritikal: 0, tiada: 0 };
    IV_PO.forEach((p) => cnt[poLevel(p.id)]++);
    const sel = s.selectedPOId ? IV_POBY[s.selectedPOId] : null;
    const outside = sel && !poPasses(sel, poLevel(sel.id));
    $i('ivMapChips').innerHTML =
      chip(`${LV_LABEL.kritikal} ${cnt.kritikal}`, 'bad') +
      chip(`${LV_LABEL.waspada} ${cnt.waspada}`, 'warn') +
      chip(`${LV_LABEL.normal} ${cnt.normal}`, 'ok') +
      chip(`${LV_LABEL.tiada} ${cnt.tiada}`, 'grey') +
      (outside ? chip('Terpilih (di luar penapis)', 'info') : '') +
      (sel ? chip(sel.name, 'info') : '') +
      (s.mob.anchorTbh && IV_TBHBY[s.mob.anchorTbh]
        ? `<button type="button" class="iv-chip info" data-iv-act="openMob">Mobilisasi dari ${E(IV_TBHBY[s.mob.anchorTbh].name)}</button>`
        : '') +
      notApplicable('map');
    const ins = ivInstitusiPO();
    const jenisIns = INS_JENIS[ins.peringkat] || { label: 'Institusi', glyph: '•' };
    const glyphIns = String(ins.peringkat || '').toLowerCase();
    let insChip = '';
    if (ins.sasaran) {
      const n = ins.senarai.length + ins.tiadaKoord.length;
      const isu = ins.senarai.filter((g) => g.status === 'merah' || g.status === 'kuning').length;
      insChip = ins.ralat
        ? chip('Harga institusi gagal dimuatkan', 'grey')
        : ins.memuat
          ? chip('Memuatkan harga institusi…', 'grey')
          : `<button type="button" class="iv-chip" aria-pressed="${s.institusiOn}" data-iv-act="outCat" data-iv-arg="institusi"><i class="iv-leg-i iv-inst-leg jenis-${glyphIns}"></i>${E(jenisIns.label)}${ins.sasaran.tambahan ? ' · ' + E(IV_TBHBY[ins.sasaran.id].label) + ' (PO tambahan)' : ''} (${n}${isu ? ' · ' + isu + ' beramaran' : ''})</button>`;
    } else insChip = chip('Pilih PO untuk melihat harga institusi', 'grey');
    $i('ivOutletChips').innerHTML = insChip;
    // Legenda berkumpulan, gaya sama dengan legenda peta Pemantauan (index.html .lg-grid): tajuk pil sebaris
    // dengan petunjuk; kaki = butang ambang amaran harga. Teks petunjuk asal dikekalkan.
    const lgK = (tajuk, isi) =>
      `<div class="lg-kumpulan" aria-label="${E(tajuk)}"><span class="lg-tajuk">${E(tajuk)}</span><div class="lg-isi">${isi}</div></div>`;
    const lgI = (h) => `<span class="legend-item">${h}</span>`;
    const lv = $i('ivLegend');
    lv.classList.add('lg-grid');
    lv.innerHTML =
      `<div class="lg-baris">${lgK(
        'Status Harga',
        lgI(`<i class="iv-dot g"></i>Hijau: ${LV_LABEL.normal}`) +
          lgI(`<i class="iv-dot y"></i>Kuning: ${LV_LABEL.waspada}`) +
          lgI(`<i class="iv-dot r"></i>Merah: ${LV_LABEL.kritikal}`) +
          lgI(`<i class="iv-dot n"></i>Kelabu: ${LV_LABEL.tiada}`),
      )}${
        // Butang ambang di penjuru atas kanan, sebaris dengan Status Harga (tiada baris kaki)
        window.NotaAmbang
          ? '<button type="button" class="na-btn-teks lg-ambang" data-nota-ambang aria-expanded="false" aria-haspopup="dialog"><span class="na-btn-i" aria-hidden="true">i</span>Ambang amaran harga (sila klik)</button>'
          : ''
      }${lgK(
        'Penanda Harga',
        lgI(
          '<span class="arah-harga arah-naik" title="Harga naik" aria-label="Harga naik">▲</span>melepasi siling',
        ) +
          lgI(
            '<span class="arah-harga arah-turun" title="Harga turun" aria-label="Harga turun">▼</span>di bawah lantai (pop-up dan senarai)',
          ),
      )}</div>` +
      `<div class="lg-baris">${lgK(
        'Institusi',
        lgI(
          `<i class="iv-leg-i iv-inst-leg jenis-${glyphIns}"></i>${E(jenisIns.label)} (warna = status harga)`,
        ),
      )}${
        window.FamaPOT && FamaPOT.bil()
          ? lgK(
              'Lain-lain',
              lgI('<i class="tbh-leg" aria-hidden="true"></i>Petak = PO tambahan · Bulatan = PO utama'),
            )
          : ''
      }</div>`;
    let dc = '';
    const insP = ivInstitusiPO({ semuaDaerah: true });
    const insSemua = insP.senarai.concat(insP.tiadaKoord);
    const insSemuaSedia = !insP.memuat && !insP.ralat && !!INSD.rows[insP.peringkat];
    const label = (dn) => {
      if (!insSemuaSedia) return '';
      const n = insSemua.filter((g) => ivNorm(g.daerah) === dn).length;
      return n ? n + ' institusi' : 'Tiada institusi dalam daerah ini';
    };
    if (insP.sasaran && insP.sasaran.tambahan) {
      // Daerah seliaan PO tambahan: chip maklumat (tiada drill-down daerah untuk PO tambahan)
      dc = (IV_TBHBY[insP.sasaran.id].districts || [])
        .map((d) => {
          const l = label(ivNorm(d[0]));
          return `<span class="iv-chip" data-iv-tbh-daerah="${E(d[0])}">${E(d[0])}${l ? ' · ' + l : ''}</span>`;
        })
        .join('');
    } else if (sel && !ivWithheld[sel.id]) {
      dc = IV_DISTRICTS.filter((d) => d.poId === sel.id)
        .map((d) => {
          const l = label(ivNorm(d.name));
          return `<button type="button" class="iv-chip" aria-pressed="${s.selectedDistrictId === d.districtId}" data-iv-act="district" data-iv-arg="${E(d.districtId)}">${E(d.name)}${l ? ' · ' + l : ''}</button>`;
        })
        .join('');
    }
    $i('ivDistChips').innerHTML = dc;
    $i('ivUnmappedList').innerHTML = ins.tiadaKoord.length
      ? ins.tiadaKoord.map((g) => `${E(g.nama)} · ${E(g.daerah)}, ${E(g.negeri)}`).join('<br>')
      : 'Tiada (semua institusi PO ini mempunyai koordinat).';
    $i('ivUnmapped').hidden = !ins.tiadaKoord.length;
    ivRenderMapBanner();
    if (ivMap) {
      ivRenderMapMarkers();
      ivDrawDistrictLayer();
    } else if (s.ui.mapError === 'fallback') ivRenderMapFallback();
  }

  /* ===== Penapis (toolbar) ===== */
  function notApplicable(panel) {
    const s = ivState;
    const act = [];
    const f = (n, on) => {
      if (on) act.push(n);
    };
    if (panel === 'log' || (panel === 'map' && false)) {
      f('Komoditi', !!(s.selectedCommodityId || s.selectedJenis));
      f('Negeri', !!s.selectedStateId);
      f('Daerah', !!s.selectedDistrictId);
      f('Tempoh', s.selectedDateRange.days !== 30);
      f('Tahap Risiko', s.selectedRisk !== 'all');
    }
    if (panel === 'mob' || panel === 'mar') {
      f('Negeri', !!s.selectedStateId);
      f('Daerah', !!s.selectedDistrictId);
      f('Tahap Risiko', s.selectedRisk !== 'all');
    }
    if (panel === 'muse') {
      f('Tempoh', s.selectedDateRange.days !== 30);
    }
    return act.length ? chip('Penapis tidak terpakai: ' + act.join(', '), 'grey') : '';
  }
  function fillSel(id, opts, val, mati) {
    const e = $i(id);
    const op = ([v, l, off]) =>
      `<option value="${E(v)}"${v === val ? ' selected' : ''}${off ? ' disabled' : ''}>${E(l)}</option>`;
    // entri { grup, pilihan } = optgroup (cth. PO tambahan), sama dengan penapis Pemantauan
    const h = opts
      .map((x) =>
        x && x.grup
          ? `<optgroup label="${E(x.grup)}">${x.pilihan.map(op).join('')}</optgroup>`
          : op(x),
      )
      .join('');
    if (e.dataset.sig !== h) {
      e.innerHTML = h;
      e.dataset.sig = h;
    }
    e.value = val;
    if (mati !== undefined) e.disabled = !!mati;
  }
  // Teks keadaan data harga (memuat / ralat / file://); '' bila sedia.
  function ivHargaMesej() {
    if (IVH.sedia) return '';
    if (IVH.ralat === 'file' || HARGADB.keadaan === 'file')
      return 'Data harga sebenar memerlukan npm start (tidak tersedia pada file://).';
    if (IVH.ralat) return 'Data harga tidak dapat dimuatkan.';
    return 'Memuat harga…';
  }
  // Lencana tarikh data, lapuk dan minggu separa + blok keadaan; sama dengan tab Pemantauan.
  function ivRenderHargaBar() {
    const lc = $i('ivHargaLencana'),
      k = $i('ivHargaKeadaan');
    if (lc) {
      const b = [];
      const t = HARGADB.terkini;
      if (t)
        b.push(
          HARGADB.lapuk
            ? `<span class="harga-lencana lapuk" title="Data terkini lebih lapan hari lalu">⚠ Data lapuk · terkini ${E(t)}</span>`
            : `<span class="harga-lencana">Data harga terkini: ${E(t)}</span>`,
        );
      if (HARGADB.mingguSeparaIso)
        b.push(
          `<span class="harga-lencana separa" title="Minggu ISO semasa belum lengkap dan tidak dinilai">Minggu semasa: separa (${E(HARGADB.mingguSeparaIso)})</span>`,
        );
      lc.innerHTML = b.join('');
    }
    if (!k) return;
    const msg = ivHargaMesej();
    const ralat = !IVH.sedia && (IVH.ralat || HARGADB.keadaan === 'file');
    k.hidden = !msg;
    k.className = 'harga-keadaan' + (ralat ? ' ralat' : '');
    if (!msg) {
      k.textContent = '';
      return;
    }
    const boleh = ralat && IVH.ralat !== 'file' && HARGADB.keadaan !== 'file';
    k.innerHTML = `<span>${E(msg)}</span>${boleh ? '<button type="button" class="button tiny ghost" id="ivHargaCubaSemula" data-iv-act="hargaRetry">Cuba semula</button>' : ''}`;
  }
  function ivRenderFilters() {
    ivRenderHargaBar();
    const s = ivState;
    fillSel(
      'ivFKomoditi',
      [['all', 'Semua komoditi'], ...IV_JENIS.map((j) => [j.kod, j.label])],
      s.selectedJenis || 'all',
    );
    const vs = s.selectedJenis ? IV_COMM.filter((c) => c.jenis === s.selectedJenis) : [];
    fillSel(
      'ivFVarieti',
      vs.length
        ? [
            ['all', 'Semua varieti'],
            ...vs.map((c) => [c.id, c.name + (c.tiadaData ? ' (tiada data)' : ''), c.tiadaData]),
          ]
        : [['all', 'Pilih komoditi']],
      s.selectedCommodityId || 'all',
      !vs.length,
    );
    fillSel(
      'ivFNegeri',
      [['all', 'Semua negeri'], ...IV_STATES.map((x) => [x.id, x.name])],
      s.selectedStateId || 'all',
    );
    let pos = IV_PO.filter((p) => !s.selectedStateId || p.stateId === s.selectedStateId);
    const out =
      s.selectedPOId && !pos.some((p) => p.id === s.selectedPOId) ? IV_POBY[s.selectedPOId] : null;
    // PO tambahan dalam optgroup (bila lapisan PO Tambahan dipaparkan), sama dengan tab Pemantauan
    const tbhOn = !!(window.FamaPOT && FamaPOT.tunjuk());
    const tbh = tbhOn
      ? IV_TBH.filter((p) => !s.selectedStateId || p.stateId === s.selectedStateId)
      : [];
    fillSel(
      'ivFPO',
      [
        ['all', 'Semua PO'],
        ...pos.map((p) => [p.id, p.name]),
        ...(out ? [[out.id, out.name + ' (di luar penapis)']] : []),
        ...(tbh.length ? [{ grup: 'PO tambahan', pilihan: tbh.map((p) => [p.id, p.name]) }] : []),
      ],
      s.selectedPOId ||
        (tbhOn && s.mob.anchorTbh && IV_TBHBY[s.mob.anchorTbh] ? s.mob.anchorTbh : 'all'),
    );
    let ds = IV_DISTRICTS.filter((d) =>
      s.selectedPOId
        ? d.poId === s.selectedPOId
        : !s.selectedStateId || d.stateId === s.selectedStateId,
    );
    if (
      s.selectedDistrictId &&
      !ds.some((d) => d.districtId === s.selectedDistrictId) &&
      IV_DISTBY[s.selectedDistrictId]
    )
      ds = [...ds, IV_DISTBY[s.selectedDistrictId]];
    fillSel(
      'ivFDaerah',
      [['all', 'Semua daerah'], ...ds.map((d) => [d.districtId, d.name])],
      s.selectedDistrictId || 'all',
    );
    // Penapis Tarikh / Tempoh Analisis dibuang daripada UI; tempoh kekal lalai 30 hari.
    if ($i('ivFTempoh')) $i('ivFTempoh').value = String(s.selectedDateRange.days);
    $i('ivFRisiko').value = s.selectedRisk;
    const nAktif =
      [s.selectedJenis, s.selectedStateId, s.selectedPOId, s.selectedDistrictId].filter(Boolean)
        .length +
      (s.selectedDateRange.days !== 30 ? 1 : 0) +
      (s.selectedRisk !== 'all' ? 1 : 0);
    const rb = $i('ivResetBadge');
    rb.hidden = !nAktif;
    rb.textContent = String(nAktif);
    const rs = $i('ivReset');
    rs.dataset.idle = nAktif ? 'false' : 'true';
    rs.setAttribute(
      'aria-label',
      nAktif ? 'Set semula penapis (' + nAktif + ' aktif)' : 'Set semula penapis',
    );
    const t = IV_CONFIG.thresholds;
    [
      ['ivThrPW', Math.abs(t.pengeluar.warnPct)],
      ['ivThrPC', Math.abs(t.pengeluar.critPct)],
      ['ivThrGW', Math.abs(t.pengguna.warnPct)],
      ['ivThrGC', Math.abs(t.pengguna.critPct)],
    ].forEach(([id, v]) => {
      const e = $i(id);
      if (document.activeElement !== e) {
        e.value = v;
        e.removeAttribute('aria-invalid');
      }
    });
  }

  /* ===== Paparan 2 ===== */
  const ICON_TRUCK =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M2 6h11v9H2zM13 9h4l3 3v3h-7z"/><circle cx="6.5" cy="17" r="1.8"/><circle cx="16.5" cy="17" r="1.8"/></svg>';
  const ICON_SNOW =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M12 2v20M4 7l16 10M20 7L4 17M9 3l3 3 3-3M9 21l3-3 3 3"/></svg>';
  const ICON_WH =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M3 10l9-6 9 6v10H3z"/><path d="M8 20v-6h8v6"/></svg>';
  function logTotals(pos) {
    const has = (p) =>
      p.logistik &&
      ['kenderaan', 'muatanMT', 'bilikSejuk', 'kapasitiSimpananMT'].every((k) =>
        fin(p.logistik[k]),
      );
    const withData = pos.filter(has),
      noData = pos.filter((p) => !has(p));
    const groups = new Map();
    withData.forEach((p) => {
      if (!groups.has(p.group)) groups.set(p.group, { id: p.group, l: p.logistik, pos: [] });
      groups.get(p.group).pos.push(p);
    });
    const G = [...groups.values()],
      sum = (arr, f) => arr.reduce((a, x) => a + f(x), 0);
    const tot = {
      kenderaan: sum(G, (g) => g.l.kenderaan),
      muatan: sum(G, (g) => g.l.muatanMT),
      bilikSejuk: sum(G, (g) => g.l.bilikSejuk),
      simpanan: sum(G, (g) => g.l.kapasitiSimpananMT),
    };
    return { withData, noData, groups: G, shared: G.filter((g) => g.pos.length > 1), tot };
  }
  function ivRenderLogTotal(body, ch, nt) {
    const s = ivState,
      st = s.selectedStateId ? IV_STATES.find((x) => x.id === s.selectedStateId) : null;
    const pos = IV_PO.filter((p) => !st || p.stateId === st.id),
      T = logTotals(pos);
    const scope = st
      ? `Jumlah Negeri ${st.name} (${pos.length} PO)`
      : `Jumlah Keseluruhan (${pos.length} PO)`;
    nt.textContent = scope + ' · tiada PO dipilih.';
    const tile = (ico, v, l) =>
      `<div class="iv-stat">${ico}<div><b>${v}</b><span>${l}</span></div></div>`;
    ch.innerHTML = notApplicable('log');
    if (!pos.length) {
      body.innerHTML =
        '<div class="iv-empty" id="ivLogTotal">Tiada PO dalam skop penapis ini</div>';
      return;
    }
    let h = `<div id="ivLogTotal"><div class="iv-chips"><b>${E(scope)}</b></div>
 <div class="iv-note">Dikira daripada ${T.withData.length} daripada ${pos.length} PO${T.noData.length ? `; ${T.noData.length} PO belum mempunyai data logistik (dikecualikan, tiada nilai direka)` : ''}. Pilih PO pada peta untuk melihat butiran PO.</div>
 <div class="iv-sec">JUMLAH KAPASITI MAKSIMUM STATIK</div><div class="iv-stats" id="ivLogTotStats">${tile(ICON_TRUCK, T.tot.kenderaan, 'Bilangan Kenderaan')}${tile(ICON_TRUCK, f2(T.tot.muatan), 'Kapasiti Muatan (MT)')}${tile(ICON_SNOW, T.tot.bilikSejuk, 'Bilangan Bilik Sejuk')}${tile(ICON_WH, f2(T.tot.simpanan), 'Kapasiti Simpanan (MT)')}</div>`;
    if (T.shared.length)
      h += `<div class="iv-banner info" id="ivLogTotGrp">Rekod logistik dikongsi: ${E(T.shared.map((g) => g.pos.map((x) => x.name).join(' dan ')).join('; '))}. Kapasiti kumpulan dikira sekali sahaja, tidak digandakan.</div>`;
    const IV_SHOW_PO_BREAKDOWN = false; // ubah kepada true untuk papar semula "Pecahan mengikut PO"
    if (IV_SHOW_PO_BREAKDOWN)
      h += `<details class="iv-brk" id="ivLogBrk" open><summary>Pecahan mengikut PO (${pos.length})</summary><div class="iv-brk-list">${pos
        .map((p) => {
          const d = T.withData.includes(p),
            l = p.logistik;
          const sh = d && T.groups.find((g) => g.id === p.group).pos.length > 1;
          return `<button type="button" class="iv-brk-row" data-iv-act="selPO" data-iv-arg="${E(p.id)}"><b>${E(p.name)}</b><span>${d ? `${l.kenderaan} kenderaan · ${f2(l.muatanMT)} MT · ${l.bilikSejuk} bilik sejuk · ${f2(l.kapasitiSimpananMT)} MT simpanan${sh ? ' (gabungan kumpulan)' : ''}` : 'Belum mempunyai data logistik'}</span></button>`;
        })
        .join('')}</div></details>`;
    h += `</div>`;
    body.innerHTML = h;
  }
  // Nilai logistik: '-' jika tiada data (cth. PO tambahan, atau medan infografik kosong)
  const logV = (x, dp) => (fin(x) ? (dp ? f2(x) : String(x)) : '-');
  function ivRenderLog() {
    const id = effPO(),
      body = $i('ivLogBody'),
      ch = $i('ivLogChips');
    const nt = $i('ivLogNote');
    const s = ivState;
    const tbh =
      s.mob.anchorTbh && IV_TBHBY[s.mob.anchorTbh] && window.FamaPOT && FamaPOT.tunjuk()
        ? IV_TBHBY[s.mob.anchorTbh]
        : null;
    if (tbh) {
      // PO tambahan (FIS 2.1): tiada data logistik; semua kapasiti dipaparkan '-'
      nt.textContent = 'PO tambahan terpilih · tiada data logistik dalam infografik.';
      ch.innerHTML = notApplicable('log');
      const tile = (ico, l) =>
        `<div class="iv-stat iv-stat-kosong">${ico}<div><b>-</b><span>${l}</span></div></div>`;
      body.innerHTML = `<div id="ivLogTbh"><div class="iv-chips"><b>${E(tbh.name)}</b>${chip(tbh.negeri)}</div>
 <div class="iv-sec">KAPASITI MAKSIMUM STATIK</div><div class="iv-stats">${tile(ICON_TRUCK, 'Bilangan Kenderaan')}${tile(ICON_TRUCK, 'Kapasiti Muatan (MT)')}${tile(ICON_SNOW, 'Bilangan Bilik Sejuk')}${tile(ICON_WH, 'Kapasiti Simpanan (MT)')}</div>
 <div class="iv-note">Tiada data logistik bagi PO tambahan ini (bukan sebahagian infografik 15 PO).</div></div>`;
      return;
    }
    if (!id) {
      ivRenderLogTotal(body, ch, nt);
      return;
    }
    nt.textContent =
      'Kapasiti maksimum kenderaan, muatan, bilik sejuk dan simpanan PO terpilih (infografik).';
    const p = IV_POBY[id],
      lg = logisticsOf(id);
    ch.innerHTML = notApplicable('log');
    const names = lg.groupMemberPOIds.map(poName);
    const tile = (ico, v, l) =>
      `<div class="iv-stat">${ico}<div><b>${v}</b><span>${l}</span></div></div>`;
    let h = `<div class="iv-chips"><b>${E(p.name)}</b>${chip(p.negeri)}</div>
 <div class="iv-sec">KAPASITI MAKSIMUM STATIK</div><div class="iv-stats">${tile(ICON_TRUCK, logV(lg.kenderaanMax), 'Bilangan Kenderaan')}${tile(ICON_TRUCK, logV(lg.muatanMaxMT, 2), 'Kapasiti Muatan (MT)')}${tile(ICON_SNOW, logV(lg.bilikSejukMax), 'Bilangan Bilik Sejuk')}${tile(ICON_WH, logV(lg.simpananMaxMT, 2), 'Kapasiti Simpanan (MT)')}</div>`;
    if (lg.groupShared)
      h += `<div class="iv-banner info">Angka gabungan ${E(names.join(' dan '))}. Tidak digandakan. ${lg.groupMemberPOIds
        .filter((x) => x !== id)
        .map(
          (x) =>
            `<button type="button" class="iv-chip info" data-iv-act="selPO" data-iv-arg="${E(x)}">Lihat ${E(poName(x))}</button>`,
        )
        .join(' ')}</div>`;
    body.innerHTML = h;
  }

  /* ===== Paparan 3 ===== */
  let _priBannerSeq = 0;
  async function ivRecommendBanner(r) {
    const seq = ++_priBannerSeq;
    const fb = `Cadangan: ${r.cls.level === 'kritikal' ? 'utamakan' : 'pantau'} ${r.commodity} di ${r.district} (${r.poName}). ${intervType(r)}.`;
    const res = await callAI('recommendPriority', { text: fb }, fb);
    if (seq !== _priBannerSeq || !ivState.ui.priBanner || ivState.ui.priBanner.id !== r.id) return;
    ivState.ui.priBanner = { id: r.id, text: res.text, loading: false, ai: res.ai };
    ivRender(['pri']);
  }
  // Pengeluar tanpa harga ladang: tiada alarm; harga borong dipaparkan sebagai ganti berlabel (aras PO).
  function ivGantiHTML() {
    const s = ivState;
    if (!IVH.sedia || s.selectedMode !== 'pengeluar') return '';
    const idx = IVH.idxPO.LADANG;
    if (!idx) return '';
    const items = [];
    IV_PO.forEach((p) => {
      if (s.selectedStateId && p.stateId !== s.selectedStateId) return;
      if (s.selectedPOId && p.id !== s.selectedPOId) return;
      IV_COMM.forEach((c) => {
        if (!commOk(c.id)) return;
        const rw = ivPoRow(p.id, c.id, 'Ladang');
        if (rw && !fin(rw.harga) && rw.ganti && fin(rw.ganti.harga))
          items.push(
            `<li>${E(c.name)} · ${E(p.name)}: Tiada harga ladang · ${E(rw.ganti.label)}: ${rmAny(rw.ganti.harga)}</li>`,
          );
      });
    });
    return items.length
      ? `<div class="iv-ganti" id="ivPriGanti"><b>Tiada harga ladang (${items.length})</b><ul>${items.slice(0, 8).join('')}</ul>${items.length > 8 ? `<div>…dan ${items.length - 8} lagi</div>` : ''}</div>`
      : '';
  }
  function ivRenderPri() {
    const s = ivState,
      rows = priRows();
    const list = $i('ivPriList');
    const shown = s.ui.showAll ? rows : rows.slice(0, 12);
    $i('ivPriChips').innerHTML =
      chip('Mod: ' + modeLbl(s.selectedMode), 'info') +
      chip('Harga ' + (s.selectedMode === 'pengeluar' ? 'Borong' : 'Runcit'), 'grey') +
      chip(rows.length + ' isu', rows.length ? 'warn' : 'ok') +
      (IVH.sedia
        ? chip('Tiada ambang ' + recsNow().filter((r) => r.cls.noThreshold).length, 'grey')
        : '') +
      tagH;
    const bn = s.ui.priBanner;
    let bh = '';
    if (bn) {
      bh = `<div class="iv-banner info" id="ivPriBannerBox" tabindex="-1">${bn.loading ? 'Menyediakan cadangan…' : E(bn.text)} <button type="button" class="button tiny ghost" data-iv-act="openMob">Buka Mobilisasi Stok</button></div>`;
    }
    $i('ivPriBanner').innerHTML = bh;
    if (!IVH.sedia) {
      list.innerHTML = `<div class="iv-empty" id="ivPriKeadaan">${E(ivHargaMesej())}</div>`;
    } else if (!rows.length) {
      list.innerHTML = '<div class="iv-empty">Tiada isu keutamaan untuk penapis ini</div>';
    } else
      list.innerHTML = shown
        .map((r) => {
          const lv = r.cls.level;
          // Arah amaran sebenar rekod (dua arah): ▲ naik melepasi siling / ▼ turun di bawah lantai
          const arr = arahRec(r);
          const ah =
            lv === 'kritikal' || lv === 'waspada'
              ? HARGADB.arahHTML(
                  { arah: arr, status: 'kuning', pctMinggu: r.price.weeklyPct },
                  { pct: true },
                )
              : '';
          const ak = ah ? ' iv-rec arah-' + arr : '';
          return `<div class="iv-row${ak}" role="button" tabindex="0" aria-pressed="${s.selectedInterventionId === r.id}" data-iv-act="selRow" data-iv-arg="${E(r.id)}">
   <div class="iv-r1"><span class="iv-lv ${lv}">${LV_LABEL[lv]}</span><b class="iv-r-com">${E(r.commodity)}</b>${ah}<span class="iv-r-loc">${E(r.district)}, ${E(r.negeri)}</span><span class="iv-r-score" title="Skor = jurang harga merugikan (${(r.comp.P * 100).toFixed(0)}%)">Skor ${r.score}</span></div>
   <div class="iv-r2">${E(r.poName)} · <b>Jenis isu:</b> ${E(issueLabel(r))}</div>
   <div class="iv-r3" title="${E(r.price.windowLabel)} · sumber DB Harga (/api/harga), sama dengan Pemantauan">${hargaRingkas(r.price)}</div>${NotaAmbang.butiranHTML(rekodAmbang(r.price), { attr: ' data-iv-act="nota"' })}
   <div class="iv-r4"><div class="iv-r-int"><span><b>Intervensi:</b> ${E(intervType(r))}</span>${r.cls.flag ? chip(r.cls.flag, 'warn') : ''}${statusKongsiChips(r)}</div><button type="button" class="button tiny iv-act" data-iv-act="tindakan" data-iv-arg="${E(r.id)}">Tindakan</button></div></div>`;
        })
        .join('');
    let foot = '';
    if (rows.length > 12)
      foot += `<button type="button" class="button tiny ghost" data-iv-act="showAll">${s.ui.showAll ? 'Papar 12 teratas' : 'Papar semua (' + rows.length + ')'}</button> `;
    foot += 'Skor ialah indeks keutamaan berdasarkan jurang harga, bukan kebarangkalian.';
    foot +=
      ' Harga sebenar (DB Harga), minggu ISO lengkap terkini, sama dengan Pemantauan; angka logistik ialah kapasiti maksimum daripada infografik.';
    // Ganti borong untuk Pengeluar tanpa harga ladang tidak lagi relevan: mod Bekalan menilai harga borong terus
    if (MODE_STAGE.pengeluar === 'Ladang') foot += ivGantiHTML();
    $i('ivPriFoot').innerHTML = foot;
  }

  /* ===== Paparan 4 ===== */
  // PO terpilih mobilisasi: PO tambahan (dipilih pada peta atau senarai) atau PO utama seperti biasa.
  function mobPO() {
    const t = ivState.mob.anchorTbh;
    return t && IV_TBHBY[t] ? t : effPO();
  }
  // Arah amaran yang menentukan aliran mobilisasi: rekod keutamaan terpilih, jika tidak amaran PO
  // (peringkat mod semasa), jika tidak arah utama mod. naik = kekurangan (stok masuk dari PO lebih murah);
  // turun = lebihan (stok keluar ke PO berharga lebih tinggi).
  function mobArah(po, cid) {
    const s = ivState;
    const rec = s.selectedInterventionId
      ? recsNow().find((x) => x.id === s.selectedInterventionId)
      : null;
    if (rec && rec.poId === po && rec.commodityId === cid && rec.price.arah) return rec.price.arah;
    const rw = po ? ivPoRow(po, cid, MODE_STAGE[s.selectedMode]) : null;
    const st = rw ? (rw.amaranPo ? rw.amaranPo.status : rw.status) : null;
    const a = rw && (st === 'merah' || st === 'kuning') ? HARGADB.arah(rw) : null;
    return a || (s.selectedMode === 'pengeluar' ? 'turun' : 'naik');
  }
  function mobResolve() {
    const s = ivState,
      po = mobPO(),
      cm = effCommodity(),
      arah = mobArah(po, cm.id),
      // mod aliran enjin: 'pengguna' = cari PO sumber lebih murah; 'pengeluar' = cari PO destinasi lebih mahal
      mode = arah === 'naik' ? 'pengguna' : 'pengeluar';
    const ap = po ? ivPrice(po, cm.id, 'Borong') : null;
    const ref = s.mob.refPrice != null ? s.mob.refPrice : ap ? +ap.actual.toFixed(2) : null;
    return {
      po,
      cm,
      mode,
      arah,
      ref,
      anchorPrice: ap,
      refDefault: s.mob.refPrice == null,
    };
  }
  function curEngine() {
    const r = mobResolve();
    if (!r.po || r.ref == null) return null;
    return mobilisationEngine({
      mode: r.mode,
      anchorPOId: r.po,
      commodityId: r.cm.id,
      refPrice: r.ref,
      wPrice: ivState.mob.wPrice,
      distLimitKm: ivState.mob.distLimitKm,
      days: ivState.selectedDateRange.days,
      now: nowMs(),
    });
  }
  // Kawalan mobilisasi yang dipaparkan. Disembunyikan: wajaran harga/jarak (nilai semasa ivState.mob.wPrice masih dipakai oleh enjin).
  const IV_MOB_PAPAR = { wajaran: false };
  function ivRenderMobCtl() {
    const s = ivState,
      r = mobResolve();
    const box = $i('ivMobCtl'),
      head = $i('ivMobHead');
    $i('ivMobChips').innerHTML =
      chip('Mod: ' + modeLbl(s.mode || s.selectedMode), 'info') +
      (r.po
        ? chip(
            r.arah === 'naik'
              ? '▲ Harga naik: cari PO sumber lebih murah (stok masuk)'
              : '▼ Harga turun: cari PO destinasi lebih mahal (stok keluar)',
            'info',
          )
        : '') +
      notApplicable('mob');
    if (!r.po) {
      head.innerHTML = '';
      box.innerHTML =
        '<div class="iv-empty">Pilih Pusat Operasi pada peta atau senarai keutamaan</div>';
      return;
    }
    const unit = IV_COMMBY[r.cm.id].unit;
    // Kad harga Borong PO dibuang (permintaan pengguna); konteks PO kekal pada bar atas modal.
    head.innerHTML = '';
    const sig = [s.selectedMode, r.po, r.cm.id, s.selectedInterventionId].join('|');
    const pilihPO = `<label>PO terpilih<select class="iv-in" data-iv-sel="mobpo" aria-label="PO terpilih mobilisasi"><optgroup label="PO utama">${IV_PO.map((x) => `<option value="${E(x.id)}"${x.id === r.po ? ' selected' : ''}>${E(x.name)}</option>`).join('')}</optgroup>${IV_TBH.length ? `<optgroup label="PO tambahan">${IV_TBH.map((x) => `<option value="${E(x.id)}"${x.id === r.po ? ' selected' : ''}>${E(x.label)} (${E(x.negeri)})</option>`).join('')}</optgroup>` : ''}</select></label>`;
    const hints = () => {
      const b = $i('ivRefHint');
      if (b)
        b.innerHTML = r.refDefault
          ? 'lalai: harga Borong PO'
          : 'ditetapkan pengguna <a href="#" data-iv-act="resetRef">Pulih lalai</a>';
    };
    if (box.dataset.sig === sig && box.firstChild) {
      hints();
      return;
    }
    box.dataset.sig = sig;
    box.innerHTML = `<div class="iv-ctl">
  ${pilihPO}
  <label>Harga rujukan pasaran (${E(unit)})<input class="iv-in" type="number" id="ivRef" data-iv-in="ref" min="0.01" max="999" step="0.01" value="${fin(r.ref) ? r.ref : ''}"><span class="iv-err" id="ivRefErr"></span><small id="ivRefHint"></small></label>
  ${
    IV_MOB_PAPAR.wajaran
      ? `<label>Wajaran harga <b id="ivWPL">${s.mob.wPrice}%</b><input type="range" id="ivWP" data-iv-in="wp" min="0" max="100" step="5" value="${s.mob.wPrice}" aria-label="Wajaran harga"></label>
  <label>Wajaran jarak (%) <b id="ivWDL">${100 - s.mob.wPrice}%</b><input type="range" id="ivWD" data-iv-in="wd" min="0" max="100" step="5" value="${100 - s.mob.wPrice}" aria-label="Wajaran jarak"></label>`
      : ''
  }
  <label>Had jarak (km)<input class="iv-in" type="number" id="ivLimit" data-iv-in="limit" min="50" max="2000" step="10" value="${s.mob.distLimitKm}"><span class="iv-err" id="ivLimitErr"></span></label>
 </div>${IV_MOB_PAPAR.wajaran ? `<div class="iv-note" id="ivWTotal">Jumlah wajaran: <b>${s.mob.wPrice}% + ${100 - s.mob.wPrice}% = 100%</b></div>` : ''}`;
    hints();
  }
  function candCard(c, side, key) {
    const s = ivState;
    const chips = [];
    if (c.tambahan) chips.push(chip('PO tambahan · lokasi anggaran', 'warn'));
    if (c.sameGroup) chips.push(chip('Kongsi kapasiti logistik (kumpulan gabungan)', 'info'));
    if (c.flood) chips.push(chip('Cuaca (Open-Meteo/MET)', 'warn'));
    if (c.banjir) chips.push(chip('Banjir (JPS)', 'warn'));
    return `<button type="button" class="iv-cand" aria-pressed="${s.mob.candidateKey === c.poId}" data-iv-act="cand" data-iv-arg="${E(c.poId)}" data-iv-side="${side}"><div class="iv-cand-h"><span>#${c.rank} ${E(c.name)}</span><span>Skor ${c.score}/100</span></div>
 <div class="iv-row-s">${E(c.negeri)} · ${side === 'dalam' ? 'Dalam negeri' : 'Luar negeri'}</div>
 <div class="iv-kv"><span>Harga ${mobResolve().mode === 'pengguna' ? 'sumber' : 'destinasi'}<b>${rmUnit(c.price, ivEffCid())}</b></span><span>Anggaran jarak<b>${Math.round(c.km)} km</b></span></div>
 <div class="iv-chips" style="margin-top:6px">${chips.join('')}</div></button>`;
  }
  function ivEngineFacts(r, eng) {
    const top = eng.dalam[0] || eng.luar[0];
    if (!top) return null;
    return { top, inState: !!eng.dalam[0] };
  }
  let _mobAISeq = 0;
  const _aiCache = {};
  async function ivFillMobAI(r, eng) {
    const host = $i('ivMobAI');
    if (!host) return;
    const tf = ivEngineFacts(r, eng);
    if (!tf) {
      host.innerHTML = '';
      return;
    }
    const t = tf.top,
      m = r.mode;
    const fb = `Berdasarkan pengiraan, ${t.name} (${tf.inState ? 'dalam negeri' : 'luar negeri'}) ialah calon utama ${m === 'pengguna' ? 'sumber' : 'destinasi'} untuk ${commName(r.cm.id)}, dengan anggaran jarak ${Math.round(t.km)} km serta harga ${m === 'pengguna' ? 'sumber' : 'destinasi'} ${rmUnit(t.price, r.cm.id)}. Cadangan ini perlu disahkan oleh pegawai operasi.`;
    const key = JSON.stringify([fb]);
    const seq = ++_mobAISeq;
    if (_aiCache[key] && !failFlags.ai) {
      host.innerHTML = aiCard(_aiCache[key]);
      return;
    }
    host.innerHTML =
      '<div class="iv-ai" aria-busy="true"><h4>Ringkasan AI (simulasi, bukan keputusan)</h4><div class="iv-spin">Menjana ringkasan…</div></div>';
    const res = await callAI('explainMobilisation', { text: fb }, fb);
    if (seq !== _mobAISeq) return;
    const h = $i('ivMobAI');
    if (!h) return;
    const o = { text: res.text, ai: res.ai };
    if (res.ai) _aiCache[key] = o;
    h.innerHTML = aiCard(o);
  }
  const aiCard = (o) =>
    `<div class="iv-ai"><h4>Ringkasan AI (simulasi, bukan keputusan)</h4><div>${E(o.text)}</div>${o.ai ? '' : '<div class="iv-note">Penjelasan AI tidak tersedia, angka dikira oleh enjin.</div>'}<div class="iv-note">Model: ${aiAdapter.model}. Teks ini tidak menambah angka di luar blok pengiraan.</div></div>`;
  function ivRenderMobRes() {
    const s = ivState,
      r = mobResolve(),
      host = $i('ivMobRes');
    if (!r.po) {
      host.innerHTML = '';
      return;
    }
    const eng = curEngine();
    if (!eng) {
      host.innerHTML = '';
      return;
    }
    let h = '';
    if (s.ui.scenPending)
      h += `<div class="iv-chips">${chip('Data cuaca sedang dimuatkan', 'warn')}</div>`;
    else if (s.ui.scenError)
      h += `<div class="iv-chips">${chip('Data cuaca tidak tersedia, gangguan cuaca tidak dikira', 'warn')}</div>`;
    const ad = disruptionLevel(r.po);
    const adBanjir = banjirDisruption(r.po);
    if (adBanjir)
      h += `<div class="iv-banner">PO terpilih berada dalam kawasan risiko banjir (JPS). Sahkan akses laluan sebelum menghantar. <small>(Anggaran sistem berdasarkan data JPS, bukan amaran rasmi)</small></div>`;
    if (ad)
      h += `<div class="iv-banner ${ad.level === 'Amaran' ? 'bad' : ''}">PO terpilih berada dalam kawasan risiko cuaca tinggi. Sahkan akses laluan sebelum menghantar. <small>(${E(ad.source)})</small></div>`;
    const tf = ivEngineFacts(r, eng);
    const empD =
        'Tiada PO dalam negeri yang layak. Sistem tidak menambah calon yang tidak memenuhi syarat.',
      empL =
        'Tiada PO luar negeri yang layak. Sistem tidak menambah calon yang tidak memenuhi syarat.';
    if (tf) {
      const t = tf.top;
      h += `<div class="iv-calc" id="ivMobSummary"><h4>Ringkasan Cadangan Mobilisasi</h4>
  <div class="iv-kv"><span>PO ${r.mode === 'pengguna' ? 'sumber' : 'destinasi'} dicadangkan<b>${E(t.name)}</b></span><span>Lokasi<b>${tf.inState ? 'Dalam negeri' : 'Luar negeri'} (${E(t.negeri)})</b></span><span>Anggaran jarak<b>${Math.round(t.km)} km</b></span></div>
  <div class="iv-note"><b>Mengapa:</b> skor tertinggi ${t.score}/100 dalam senarai ${tf.inState ? 'Dalam Negeri' : 'Luar Negeri'}; harga lebih baik daripada harga rujukan dan jarak ${Math.round(t.km)} km dalam had ${s.mob.distLimitKm} km. <b>Kekangan:</b> ${t.tambahan ? 'PO tambahan tiada data logistik (kapasiti tidak diketahui; jarak dari titik tengah daerah)' : 'kapasiti muatan maksimum infografik ' + f2(t.maxCapMT) + ' MT'}${t.sameGroup ? '; kapasiti logistik dikongsi dengan PO terpilih' : ''}${t.flood || t.banjir ? '; waspada banjir' : ''}. Cadangan berdasarkan jarak dan harga sahaja.</div></div><div id="ivMobAI"></div>`;
    }
    // Calon dalam dan luar negeri digabung dalam satu senarai (susunan skor), dengan penapis lokasi
    // (Semua / Dalam negeri / Luar negeri) dan pilihan paparan grid atau senarai.
    const negeriPO = poObj(r.po).negeri;
    const gabung = [
      ...eng.dalam.map((c) => ({ ...c, lokasi: 'dalam' })),
      ...eng.luar.map((c) => ({ ...c, lokasi: 'luar' })),
    ].sort((a, b) => b.score - a.score || a.km - b.km || a.name.localeCompare(b.name));
    const lok = s.mob.lokasi || 'semua';
    const papar = s.mob.paparan || 'grid';
    const tapis = gabung.filter((c) => lok === 'semua' || c.lokasi === lok);
    const bil = { semua: gabung.length, dalam: eng.dalam.length, luar: eng.luar.length };
    const segLok = [
      ['semua', 'Semua'],
      ['dalam', 'Dalam negeri (' + negeriPO + ')'],
      ['luar', 'Luar negeri'],
    ]
      .map(
        ([v, l]) =>
          `<button type="button" class="iv-seg-b" aria-pressed="${lok === v}" data-iv-act="mobLokasi" data-iv-arg="${v}">${E(l)} <span class="iv-seg-n">${bil[v]}</span></button>`,
      )
      .join('');
    const segPapar = [
      ['grid', '▦ Grid'],
      ['senarai', '☰ Senarai'],
    ]
      .map(
        ([v, l]) =>
          `<button type="button" class="iv-seg-b" aria-pressed="${papar === v}" data-iv-act="mobPaparan" data-iv-arg="${v}" aria-label="Paparan ${v}">${l}</button>`,
      )
      .join('');
    const kosong =
      lok === 'dalam'
        ? empD
        : lok === 'luar'
          ? empL
          : 'Tiada PO yang layak. Sistem tidak menambah calon yang tidak memenuhi syarat.';
    // Paparan senarai: butiran calon dipaparkan terus di bawah kad PO yang dipilih.
    const detailDalamSenarai =
      papar === 'senarai' && tapis.some((c) => c.poId === s.mob.candidateKey);
    const calonHTML = (detailHTML) =>
      `<div class="iv-mob-calon" id="ivMobCalon"><div class="iv-mob-bar"><div class="iv-sec">CADANGAN PO (${tapis.length})</div><div class="iv-seg" role="group" aria-label="Penapis lokasi PO">${segLok}</div><div class="iv-seg" role="group" aria-label="Paparan cadangan">${segPapar}</div></div>
 <div class="iv-mob-senarai papar-${papar}" id="ivListCalon">${tapis.length ? tapis.map((c, i) => candCard({ ...c, rank: i + 1 }, c.lokasi) + (detailDalamSenarai && c.poId === s.mob.candidateKey ? detailHTML : '')).join('') : `<div class="iv-empty">${kosong}</div>`}</div></div>`;
    const all = [...eng.dalam, ...eng.luar];
    const sel = all.find((c) => c.poId === s.mob.candidateKey);
    let detailHTML = '';
    if (sel) {
      const src = r.mode === 'pengguna' ? sel.name : poName(r.po),
        dst = r.mode === 'pengguna' ? poName(r.po) : sel.name;
      const risks = [];
      if (ad && ad.level === 'Amaran') risks.push('Destinasi/sumber terjejas banjir');
      if (sel.flood) risks.push('Cuaca tinggi (Open-Meteo/MET) pada ' + sel.name);
      if (sel.banjir) risks.push('Banjir (JPS) pada ' + sel.name);
      if (sel.sameGroup) risks.push('Kapasiti kenderaan dikongsi dengan PO terpilih');
      if (sel.tambahan)
        risks.push(
          'PO tambahan: tiada data logistik, cuaca atau banjir; lokasi ialah titik tengah daerah seliaan (anggaran)',
        );
      detailHTML = `<div class="iv-card iv-cand-detail" id="ivCandDetail"><h4>Butiran calon: ${E(sel.name)}</h4>
  <div class="iv-kv"><span>PO sumber<b>${E(src)}</b></span><span>PO destinasi<b>${E(dst)}</b></span><span>Komoditi<b>${E(commName(r.cm.id))}</b></span><span>Jarak<b>${Math.round(sel.km)} km (anggaran)</b></span></div>
  <ul class="iv-note"><li>Justifikasi: harga ${r.mode === 'pengguna' ? 'sumber' : 'destinasi'} ${rmUnit(sel.price, r.cm.id)} berbanding harga rujukan ${rmUnit(r.ref, r.cm.id)}, jarak ${Math.round(sel.km)} km.</li><li>Skor harga ${(sel.priceScore * 100).toFixed(0)}%, skor jarak ${(sel.distScore * 100).toFixed(0)}% (wajaran ${s.mob.wPrice}/${100 - s.mob.wPrice}).</li></ul>
  <div class="iv-sec">RISIKO PENGHANTARAN</div><ul class="iv-note">${risks.length ? risks.map((x) => `<li>${E(x)}</li>`).join('') : '<li>Tiada risiko tambahan dikesan oleh enjin.</li>'}</ul></div>`;
    }
    h += calonHTML(detailHTML);
    if (detailHTML && !detailDalamSenarai) h += detailHTML;
    h += `<details style="margin-top:10px"><summary class="iv-note" style="cursor:pointer">${eng.excluded.length} PO ditapis keluar</summary><ul class="iv-note" id="ivExcluded">${eng.excluded.map((x) => `<li>${E(x.name)}: ${E(x.reason)}</li>`).join('')}</ul></details>`;
    host.innerHTML = h;
    if (tf) ivFillMobAI(r, eng);
  }
  function createDraft() {
    const s = ivState,
      r = mobResolve(),
      eng = curEngine();
    if (!eng || !eng.trigger.ok) return;
    const all = [...eng.dalam, ...eng.luar];
    const c = all.find((x) => x.poId === s.mob.candidateKey);
    if (!c) return;
    const src = r.mode === 'pengguna' ? c.poId : r.po,
      dst = r.mode === 'pengguna' ? r.po : c.poId;
    if (
      ivDrafts.some(
        (d) =>
          d.status === 'draf' &&
          d.sourcePOId === src &&
          d.destinationPOId === dst &&
          d.commodityId === r.cm.id,
      )
    ) {
      toastSafe('Draf yang sama sudah wujud');
      return;
    }
    const nowIso = new Date(nowMs()).toISOString();
    const ds = myDate(nowIso).replace(/-/g, '');
    const suf =
      Math.max(
        0,
        ...ivDrafts
          .filter((d) => d.interventionId.startsWith('IV-' + ds + '-'))
          .map((d) => +d.interventionId.slice(-3) || 0),
      ) + 1;
    const ad = disruptionLevel(r.po);
    const adBanjir = banjirDisruption(r.po);
    ivDrafts.push({
      interventionId: `IV-${ds}-${String(suf).padStart(3, '0')}`,
      mode: r.mode,
      status: 'draf',
      createdAt: nowIso,
      sourcePOId: src,
      destinationPOId: dst,
      commodityId: r.cm.id,
      distanceKm: Math.round(c.km),
      score: c.score,
      justification: `Harga ${r.mode === 'pengguna' ? 'sumber' : 'destinasi'} ${rmUnit(c.price, r.cm.id)} dan jarak ${Math.round(c.km)} km; skor ${c.score}/100.`,
      deliveryRisk:
        (ad && ad.level === 'Amaran'
          ? 'PO terpilih berada dalam kawasan risiko cuaca tinggi. Sahkan akses laluan sebelum menghantar. '
          : '') +
        (adBanjir
          ? 'Banjir (JPS) pada PO terpilih. Sahkan akses laluan sebelum menghantar. '
          : '') +
        (c.banjir ? 'Banjir (JPS) pada ' + c.name + '. ' : ''),
      weights: { price: s.mob.wPrice, dist: 100 - s.mob.wPrice },
      createdBy: 'pengguna',
      source: 'pengguna',
    });
    const ok = saveDrafts();
    toastSafe(
      ok
        ? 'Draf cadangan intervensi disediakan (status: draf)'
        : 'Draf disimpan sementara dalam sesi ini sahaja',
    );
    ivRender(['draft']);
    return true;
  }
  // Senarai Draf Cadangan Intervensi dibuang daripada paparan (permintaan pengguna). Draf sedia ada dalam
  // localStorage tidak dipadam; kotak dikosongkan dan disembunyikan.
  function ivRenderDrafts() {
    const box = $i('ivDraftBox');
    if (!box) return;
    box.innerHTML = '';
    box.hidden = true;
  }

  /* ===== Paparan 5 ===== */
  // Pilihan PO untuk panel margin: 15 PO utama + optgroup PO tambahan (bila lapisan dipaparkan)
  function poPilihanHTML(po) {
    const op = (p) =>
      `<option value="${E(p.id)}"${p.id === po ? ' selected' : ''}>${E(p.name)}</option>`;
    const tbh = window.FamaPOT && FamaPOT.tunjuk() ? IV_TBH : [];
    return (
      IV_PO.map(op).join('') +
      (tbh.length ? `<optgroup label="PO tambahan">${tbh.map(op).join('')}</optgroup>` : '')
    );
  }
  function marCtx() {
    // PO tambahan terpilih (petak atau senarai) didahulukan, jika tidak PO utama
    const t = ivState.mob.anchorTbh;
    const po = t && IV_TBHBY[t] ? t : effPO(),
      cm = effCommodity();
    return { po, cm };
  }
  function ivRenderMarDefs() {
    $i('ivMarDefs').innerHTML =
      `<div class="iv-defs"><p><b>Harga Borong Beli:</b> harga yang FAMA PO jual kepada pemborong luar.</p><p><b>Harga Borong Jual:</b> harga jualan borong yang diperhatikan dan dikutip oleh FAMA di pasaran terbuka.</p><p><b>Spread = Harga Borong Jual − Harga Borong Beli. Spread bukan margin operasi PO.</b></p><details class="iv-formula"><summary>Lihat formula pengiraan</summary><p class="iv-note">Harga Jualan PO (dalam formula) = Harga Borong Beli. Margin% = (Jualan − Ladang − Kos) ÷ Jualan × 100; Harga Ladang Maksimum = Jualan × (1 − sasaran) − Kos; Harga Jualan Minimum = (Ladang + Kos) ÷ (1 − sasaran).</p></details></div>`;
  }
  function seedMargin() {
    const { po, cm } = marCtx();
    const m = ivState.margin;
    const ctx = po + '|' + cm.id;
    if (!po || !isKg(cm.id)) {
      return;
    }
    if (m.ctx !== ctx && !m.touched) {
      const d = marginDefaults(po, cm.id);
      m.jual = d.jual != null ? String(d.jual) : '';
      m.beli = d.beli != null ? String(d.beli) : '';
      m.ladang = d.ladang != null ? String(d.ladang) : '';
      m.kos = d.kos != null ? String(d.kos) : '';
      m.target = '15';
    }
    m.ctx = ctx;
  }
  function ivRenderMarCtl() {
    const { po, cm } = marCtx();
    const box = $i('ivMarCtl'),
      res = $i('ivMarRes');
    const m = ivState.margin;
    $i('ivMarChips').innerHTML = notApplicable('mar');
    if (!po) {
      box.innerHTML = '';
      res.innerHTML =
        '<div class="iv-empty">Pilih Pusat Operasi pada peta atau senarai keutamaan</div>';
      box.dataset.sig = '';
      return;
    }
    if (!isKg(cm.id)) {
      box.innerHTML = '';
      res.innerHTML = `<div class="iv-banner">Unit komoditi (${E(IV_COMMBY[cm.id].unit)}) tidak disokong untuk pengiraan MT dan RM/kg. Pilih komoditi RM/kg.</div>`;
      box.dataset.sig = '';
      return;
    }
    seedMargin();
    const sig = po + '|' + cm.id + '|' + m.ctx;
    if (box.dataset.sig === sig && box.firstChild) return;
    box.dataset.sig = sig;
    const d = marginDefaults(po, cm.id);
    box.innerHTML = `<div class="iv-chips"><span>PO:</span><select class="iv-in" style="width:auto" data-iv-sel="marpo" aria-label="PO simulasi margin">${poPilihanHTML(po)}</select>${chip('Komoditi: ' + IV_COMMBY[cm.id].name, 'info')}${cm.def ? chip('lalai (penapis ialah Semua)', 'warn') : ''}${d.override ? chip('nilai lalai ujian', 'warn') : ''}<button type="button" class="button tiny ghost" data-iv-act="marReset">Pulih nilai lalai</button></div>
 <div class="iv-ctl">
 <label>Harga Borong Jual (RM/kg)<input class="iv-in" type="number" step="0.01" data-iv-in="m-jual" id="ivMJual" value="${E(m.jual)}"><span class="iv-err" id="ivMJualErr"></span></label>
 <label>Harga Borong Beli (RM/kg)<input class="iv-in" type="number" step="0.01" data-iv-in="m-beli" id="ivMBeli" value="${E(m.beli)}"><span class="iv-err" id="ivMBeliErr"></span></label>
 <label>Harga Belian Ladang (RM/kg)<input class="iv-in" type="number" step="0.01" data-iv-in="m-ladang" id="ivMLadang" value="${E(m.ladang)}"><span class="iv-err" id="ivMLadangErr"></span></label>
 <label>Kos Operasi (RM/kg)<input class="iv-in" type="number" step="0.01" data-iv-in="m-kos" id="ivMKos" value="${E(m.kos)}"><span class="iv-err" id="ivMKosErr"></span></label>
 <label>Margin Sasaran (%)<input class="iv-in" type="number" step="0.5" data-iv-in="m-target" id="ivMTarget" value="${E(m.target)}"><input type="range" min="0" max="95" step="1" data-iv-in="m-target-range" id="ivMTargetR" value="${E(Math.min(95, Math.max(0, Number(m.target) || 0)))}" aria-label="Margin sasaran"><span class="iv-err" id="ivMTargetErr"></span></label></div>`;
  }
  const BLN_PENDEK = [
    'Jan',
    'Feb',
    'Mac',
    'Apr',
    'Mei',
    'Jun',
    'Jul',
    'Ogo',
    'Sep',
    'Okt',
    'Nov',
    'Dis',
  ];
  const blnLabel = (ymd, tambah = 0) => {
    if (!ymd) return '';
    const d = new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1 + tambah, 1));
    return BLN_PENDEK[d.getUTCMonth()] + ' ' + d.getUTCFullYear();
  };
  // Kad harga semasa (harga + unit, cth. RM 8.50 /kg) dengan bulan data.
  // Butang maklumat kecil (i) dengan keterangan bila hover/fokus (tooltip CSS; title untuk pembaca skrin/sentuh).
  const KAD_INFO = {
    'HARGA LADANG SEMASA': 'Harga semasa petani jual kepada pemborong/peraih',
    'HARGA BORONG SEMASA':
      'Harga semasa pemborong di outlet atau pasar borong jual kepada pelanggan',
    'Cadangan Harga Belian PO (Ladang)': 'Cadangan Harga Pusat Operasi beli dari ladang',
    'Cadangan Harga Jualan PO (Borong)':
      'Cadangan Harga Pusat Operasi jual kepada pemborong di outlet/pasar borong',
  };
  KAD_INFO['HARGA UNJURAN BULAN DEPAN'] =
    'Unjuran harga SISDA (aras negeri PO) bagi satu bulan selepas bulan data harga semasa';
  // Kad Harga Unjuran Bulan Depan: unjuran SISDA (ladang dan borong; runcit kecil) daripada /api/margin.
  function unjuranKadHTML(d, unit) {
    const u = E(String(unit || 'RM/kg').replace(/^RM\//, '/'));
    const lbl = 'HARGA UNJURAN BULAN DEPAN';
    const kepala = `<div class="iv-mr-harga-l">${E(lbl)}${infoHTML(lbl)}</div>`;
    const j = d && d.unjuran;
    if (!d)
      return `<div class="iv-mr-harga iv-mr-unjuran">${kepala}<div class="iv-mr-cad-n">Memuatkan unjuran…</div></div>`;
    const bln = j && j.bulan ? blnLabel(j.bulan + '-01') : '';
    const tkh = bln
      ? `<span class="iv-mr-tkh" title="Unjuran SISDA dijana ${E(String(j.dijana || '').slice(0, 10))}">&#8635; ${E(bln)}</span>`
      : '';
    if (!j || !j.ada)
      return `<div class="iv-mr-harga iv-mr-unjuran">${kepala}${tkh}<div class="iv-mr-harga-v"><span class="iv-mr-kosong">Tiada data</span></div><div class="iv-mr-cad-n">${j && j.bulan && j.bulanAkhirData && j.bulan > j.bulanAkhirData ? 'Unjuran SISDA hanya sehingga ' + E(blnLabel(j.bulanAkhirData + '-01')) : 'Tiada unjuran SISDA bagi varieti ini di negeri PO'}</div></div>`;
    const baris = (nama, x) =>
      x
        ? `<div class="iv-mr-unj-b"><span>${nama}</span><b>RM ${x.harga.toFixed(2)} <small>${u}</small></b>${fin(x.mape) ? `<small class="iv-mr-mape" title="Ralat purata unjuran (MAPE)">±${x.mape.toFixed(1)}%</small>` : ''}</div>`
        : `<div class="iv-mr-unj-b"><span>${nama}</span><span class="iv-mr-kosong">Tiada data</span></div>`;
    return `<div class="iv-mr-harga iv-mr-unjuran">${kepala}${tkh}${baris('Ladang', j.ladang)}${baris('Borong', j.borong)}${j.runcit ? baris('Runcit', j.runcit) : ''}<div class="iv-mr-cad-n">SISDA, aras negeri ${E(j.negeri)}</div></div>`;
  }
  const infoHTML = (label) =>
    KAD_INFO[label]
      ? `<button type="button" class="iv-info" aria-label="${E(KAD_INFO[label])}" data-info="${E(KAD_INFO[label])}"><span aria-hidden="true">i</span></button>`
      : '';
  function hargaKadHTML(label, pr, cid) {
    const unit = (IV_COMMBY[cid] ? IV_COMMBY[cid].unit : 'RM/kg').replace(/^RM\//, '/');
    const ada = pr && fin(pr.actual);
    const tkh = pr && pr.minggu && pr.minggu.akhir;
    return `<div class="iv-mr-harga"><div class="iv-mr-harga-l">${E(label)}${infoHTML(label)}</div><div class="iv-mr-harga-v">${ada ? `RM ${pr.actual.toFixed(2)} <small>${E(unit)}</small>` : '<span class="iv-mr-kosong">Tiada data</span>'}</div>${tkh ? `<span class="iv-mr-tkh" title="${E(pr.windowLabel || '')}">&#8635; ${E(blnLabel(tkh))}</span>` : ''}</div>`;
  }
  // Harga Cadangan Belian PO (ladang) / Jualan PO (borong) daripada /api/margin (enjin pelayan
  // lib/services/margin-kira.js; julat nisbah daripada fail margin rujukan Google Drive). Klien hanya memaparkan.
  const MRJ = { data: new Map(), memuat: new Set(), ralat: new Map() };
  function mrjAmbil(po, variety) {
    const k = po + '|' + variety;
    if (MRJ.data.has(k) || MRJ.memuat.has(k)) return MRJ.data.get(k) || null;
    MRJ.memuat.add(k);
    fetch('/api/margin?po=' + encodeURIComponent(po) + '&variety=' + encodeURIComponent(variety))
      .then((r) => {
        if (r.status === 404)
          return Promise.reject(
            new Error('laluan /api/margin tiada pada pelayan; mulakan semula pelayan (npm start)'),
          );
        return r
          .json()
          .catch(() => ({ ralat: 'HTTP ' + r.status }))
          .then((j) => (r.ok ? j : Promise.reject(new Error(j.ralat || 'HTTP ' + r.status))));
      })
      .then(
        (j) => {
          MRJ.data.set(k, j);
          MRJ.ralat.delete(k);
        },
        (e) => MRJ.ralat.set(k, String((e && e.message) || e)),
      )
      .finally(() => {
        MRJ.memuat.delete(k);
        ivRender(['mar']);
      });
    return null;
  }
  const rm2 = (x) => (fin(x) ? 'RM ' + x.toFixed(2) : '—');
  const pctTeks = (x) => (fin(x) ? (x >= 0 ? '+' : '') + x.toFixed(1) + '%' : '—');
  const ARAS_RUJ = { daerah: 'daerah seliaan PO', negeri: 'negeri PO', kebangsaan: 'kebangsaan' };
  const ARAS_AMI = { po: 'PO', negeri: 'negeri PO', kebangsaan: 'kebangsaan' };
  const marginTeks = (m) =>
    `Margin ${E(m.teks)}: median ${pctTeks(m.median)} (min ${pctTeks(m.min)}, maks ${pctTeks(m.maks)}) · rujukan ${E(ARAS_RUJ[m.aras] || m.aras)}, ${m.tahun}, ${m.bilDaerah} daerah (${E(m.daerah.join(', '))})${m.luarJulat ? ' · <b>median di luar julat Min–Max</b>' : ''}`;
  // Kad Cadangan (versi 2). t = d.belian / d.jualan; jenis = 'belian' | 'jualan'.
  function cadanganKadHTML(id, tajuk, kelas, unit, d, jenis) {
    const u = E(unit);
    const kepala = (lencana) =>
      `<div class="iv-mr-cad-h"><span>${E(tajuk)}${infoHTML(tajuk)}</span>${lencana || ''}</div>`;
    if (!d)
      return `<div class="iv-mr-cad ${kelas}" id="${id}">${kepala()}<div class="iv-mr-cad-n">Memuatkan cadangan…</div></div>`;
    const t = d[jenis];
    if (!t) {
      const n = (d.nota || []).filter((x) =>
        jenis === 'belian'
          ? /^Belian|^Tiada|mapping|^Data AMI/.test(x)
          : /^Jualan|^Tiada|mapping|^Data AMI/.test(x),
      );
      return `<div class="iv-mr-cad ${kelas}" id="${id}">${kepala('<span class="iv-mr-lencana bad">Tiada data</span>')}<div class="iv-mr-cad-v iv-mr-tiada">Tiada cadangan</div>${n.map((x) => `<div class="iv-mr-cad-n">${E(x)}</div>`).join('')}</div>`;
    }
    const lencana =
      jenis === 'jualan'
        ? ''
        : t.formulaJenis === 'sandaran'
          ? '<span class="iv-mr-lencana warn">Sandaran</span>'
          : '<span class="iv-mr-lencana ok">Utama</span>';
    const sebab =
      t.formulaJenis === 'sandaran' && t.sebabSandaran
        ? `<div class="iv-mr-cad-n">Formula sandaran: ${E(t.sebabSandaran)}</div>`
        : '';
    return `<div class="iv-mr-cad ${kelas}" id="${id}">${kepala(lencana)}
 <div class="iv-mr-cad-v">${t.bawah === t.atas ? rm2(t.bawah) : `${rm2(t.bawah)} – ${rm2(t.atas)}`} <small>${u}</small></div>
 <div class="iv-mr-cad-j">Cadangan (median): ${rm2(t.cadangan)} <small>${u}</small></div>
 <div class="iv-mr-cad-n">Asas: ${E(t.asasLabel)} ${rm2(t.asas)}${u}</div>
 <div class="iv-mr-cad-n">${marginTeks(t.margin)}</div>${sebab}
 <div class="iv-mr-cad-n">Formula: ${E(t.formula)}</div></div>`;
  }
  function ivRenderMarRingkas() {
    const { po, cm } = marCtx();
    const box = $i('ivMarCtl'),
      res = $i('ivMarRes');
    $i('ivMarDefs').innerHTML = '';
    $i('ivMarChips').innerHTML = notApplicable('mar');
    box.dataset.sig = '';
    if (!po) {
      box.innerHTML = '';
      res.innerHTML =
        '<div class="iv-empty">Pilih Pusat Operasi pada peta atau senarai keutamaan</div>';
      return;
    }
    box.innerHTML = `<div class="iv-chips"><span>PO:</span><select class="iv-in" style="width:auto" data-iv-sel="marpo" aria-label="PO simulasi margin">${poPilihanHTML(po)}</select>${chip('Komoditi: ' + IV_COMMBY[cm.id].name, 'info')}${cm.def ? chip('lalai (penapis ialah Semua)', 'warn') : ''}</div>`;
    const ld = ivPrice(po, cm.id, 'Ladang'),
      br = ivPrice(po, cm.id, 'Borong');
    const unit = (IV_COMMBY[cm.id] ? IV_COMMBY[cm.id].unit : 'RM/kg').replace(/^RM\//, '/');
    const variety = IV_COMMBY[cm.id] && IV_COMMBY[cm.id].variety;
    const k = po + '|' + variety;
    const d = variety ? mrjAmbil(po, variety) : null;
    const ralat = MRJ.ralat.get(k);
    let isi;
    if (!variety)
      isi = '<div class="iv-empty">Pilih varieti komoditi untuk melihat cadangan.</div>';
    else if (ralat && !d)
      isi = `<div class="iv-banner">Cadangan tidak dapat dimuatkan: ${E(ralat)}</div>`;
    else {
      // Margin kasar (hanya bila belian guna formula utama)
      const mk = d && d.marginKasar;
      const margin = mk
        ? `<div class="iv-mr-margin ${mk.amaran ? 'bad' : ''}" id="ivMrMargin"><b>Margin kasar:</b> ${rm2(mk.rm)}${E(unit)} (${fin(mk.pct) ? mk.pct.toFixed(2) : '—'}% atas cadangan belian)${mk.amaran ? (mk.rm < 0 ? ' · <b>Margin negatif</b>' : ' · <b>Kurang daripada 5%</b>') : ''}</div>`
        : '';
      const ami = d && d.harga && d.harga.amiBorong;
      const sm = d && d.sumber;
      const amaran = d
        ? (d.nota || [])
            .filter((x) => /^Amaran|^Harga AMI Borong PO ini/.test(x))
            .map((x) => `<div class="iv-mr-amaran">${E(x)}</div>`)
            .join('')
        : '';
      const sumber = d
        ? `<div class="iv-mr-sumber">${ami ? `Harga AMI Borong purata ${E(blnLabel(ami.bulan + '-01'))} (${E(ARAS_AMI[ami.aras] || ami.aras)}, ${ami.n} rekod) ${rm2(ami.harga)}${E(unit)}` : 'Harga AMI Borong: tiada'} · jadual Master, ${E((sm.master && sm.master.dataset) || 'FIS Version 2.1')} (Disemak + Disahkan${sm.master && sm.master.dimuatPada ? ', dimuat ' + E(String(sm.master.dimuatPada).slice(0, 10)) : ''})</div>
 <div class="iv-mr-sumber">Margin rujukan: ${E((sm.margin.fail || []).map((f) => f.nama).join(' + '))} (Google Drive "${E(sm.margin.folder || '')}", dimuat ${E(String(sm.margin.dimuatPada || '').slice(0, 10))}) · Margin Jenis Komoditi "${E(d.mjk || '—')}" (mapping komoditi AMI-FIS)</div>`
        : '';
      isi = `<div class="iv-note">Jualan = AMI Borong ÷ (1 + margin AMI Borong → FIS Borong). Belian = cadangan jualan ÷ (1 + margin FIS Borong → FIS Ladang); sandaran AMI Borong ÷ (1 + margin AMI Borong → AMI Ladang). Median memberi harga cadangan, Maks harga bawah, Min harga atas. Margin: daerah seliaan PO, jika tiada negeri PO, jika tiada kebangsaan (tahun terkini, median merentas daerah).</div>
 <div class="iv-mr-dua">${cadanganKadHTML('ivMrBelian', 'Cadangan Harga Belian PO (Ladang)', 'ladang', unit, d, 'belian')}${cadanganKadHTML('ivMrJualan', 'Cadangan Harga Jualan PO (Borong)', 'borong', unit, d, 'jualan')}</div>${margin}${amaran}${sumber}`;
    }
    res.innerHTML = `<div class="iv-mr-tiga">${hargaKadHTML('HARGA LADANG SEMASA', ld, cm.id)}${hargaKadHTML('HARGA BORONG SEMASA', br, cm.id)}${unjuranKadHTML(d, unit)}</div>
 <div class="iv-mr-sek"><h4>Cadangan Margin &amp; Harga PO</h4>${isi}</div>`;
  }
  let _lastGoodMargin = null;
  function ivRenderMarRes() {
    const { po, cm } = marCtx();
    const host = $i('ivMarRes');
    const m = ivState.margin;
    if (!po || !isKg(cm.id)) return;
    const v = validateMargin(m);
    ['jual', 'beli', 'ladang', 'kos', 'target'].forEach((k) => {
      const id = {
        jual: 'ivMJual',
        beli: 'ivMBeli',
        ladang: 'ivMLadang',
        kos: 'ivMKos',
        target: 'ivMTarget',
      }[k];
      const inp = $i(id),
        er = $i(id + 'Err');
      if (!inp) return;
      if (v.err[k]) {
        inp.setAttribute('aria-invalid', 'true');
        if (er) er.textContent = v.err[k];
      } else {
        inp.removeAttribute('aria-invalid');
        if (er) er.textContent = '';
      }
    });
    const hist = historyOf(po, cm.id);
    const fl = ivPrice(po, cm.id, 'Ladang', 30);
    const ctx = { farmFloor: fl ? fl.floor : 0 };
    let note = '';
    if (v.ok) {
      _lastGoodMargin = { v: v.val, po, cm: cm.id };
    }
    const use = v.ok
      ? v.val
      : _lastGoodMargin && _lastGoodMargin.po === po && _lastGoodMargin.cm === cm.id
        ? _lastGoodMargin.v
        : null;
    if (!use) {
      host.innerHTML = `<div class="iv-banner">Masukkan nilai yang sah untuk melihat hasil simulasi. ${Object.values(v.err).map(E).join('. ')}</div>`;
      return;
    }
    if (!v.ok)
      note = `<div class="iv-banner">Input tidak sah (${Object.values(v.err).map(E).join('; ')}). Hasil terakhir yang sah dikekalkan.</div>`;
    const r = simulateMargin(use, hist, ctx);
    const warnBeli = r.buyAboveSell
      ? '<div class="iv-banner" id="ivWarnBeli">Harga Borong Beli melebihi Harga Borong Jual</div>'
      : '';
    const tile = (l, val) => `<div class="iv-stat"><div><b>${val}</b><span>${l}</span></div></div>`;
    let h =
      note +
      warnBeli +
      `<div class="iv-stats" style="grid-template-columns:repeat(auto-fit,minmax(170px,1fr))" id="ivMarSummary">${tile('Harga Borong Beli', rmAny(r.S))}${tile('Harga Borong Jual', rmAny(r.J))}${tile('Spread Semasa', sgn(r.spread) + ' RM/kg')}${tile('Margin Operasi PO Semasa', fin(r.cur) ? sgn(r.cur, 2) + ' %' : '—')}</div>`;
    const INF = 'Tiada julat harga yang memenuhi margin sasaran';
    const farm = r.farmOk
      ? `<div class="iv-big" id="ivMaxFarm">${rmPos(r.maxF)}</div><div class="iv-note">Harga belian maksimum</div><div class="iv-kv"><span>Julat dicadangkan<b>${rmPos(r.farmLow)} – ${rmPos(r.maxF)}</b></span><span>Kesan margin<b>${sgn(r.impact)} mata peratus</b></span></div>`
      : `<div class="iv-big">—</div><div class="iv-banner" id="ivFarmInf">${INF}</div>`;
    let sell;
    if (!r.enough)
      sell = `<div class="iv-big" id="ivMinSell">${rmPos(r.minS)}</div><div class="iv-note">Harga minimum untuk margin sasaran</div><div class="iv-banner" id="ivHistWarn">Data sejarah tidak mencukupi (${r.hs ? r.hs.n : 0} minggu, perlu sekurang-kurangnya ${IV_CONFIG.minHistory}). Julat sokongan pasaran tidak dipaparkan.</div>`;
    else if (r.sellOk)
      sell = `<div class="iv-big" id="ivSellRange">${rmPos(r.recLow)} – ${rmPos(r.recHigh)}</div><div class="iv-note">Julat jualan dicadangkan (julat dicadangkan, bukan nilai optimum)</div><div class="iv-kv"><span>Harga minimum untuk margin sasaran<b id="ivMinSell">${rmPos(r.minS)}</b></span><span>Margin pada hujung julat<b>${fin(r.marginAtLow) ? r.marginAtLow.toFixed(2) : '—'}% – ${fin(r.marginAtHigh) ? r.marginAtHigh.toFixed(2) : '—'}%</b></span><span>Julat sokongan pasaran<b>${rmPos(r.mLow)} – ${rmPos(r.mHigh)}</b></span></div>`;
    else
      sell = `<div class="iv-big">—</div><div class="iv-note">Harga minimum untuk margin sasaran: <b id="ivMinSell">${rmPos(r.minS)}</b></div><div class="iv-banner" id="ivSellInf">${INF}</div>`;
    h += `<div class="iv-two" style="margin-top:10px"><div class="iv-res-g" id="ivCardFarm"><h4>Cadangan Harga Belian Ladang</h4>${farm}</div><div class="iv-res-c" id="ivCardSell"><h4>Cadangan Harga Jualan Borong PO</h4>${sell}</div></div>`;
    const hs = r.hs;
    h += `<div class="iv-card" style="margin-top:10px" id="ivHistBlock"><h4>Analisis Spread Sejarah ${tagH}</h4>${hs ? `<div class="iv-kv"><span>Purata<b id="ivHMean">${f2(hs.mean)}</b></span><span>Median<b id="ivHMed">${f2(hs.median)}</b></span><span>Sisihan piawai<b id="ivHSd">${f2(hs.sd)}</b></span><span>Trend<b id="ivHTrend">${hs.trend}</b></span><span>Bilangan minggu<b>${hs.n}</b></span></div>` : '<div class="iv-note">Tiada data sejarah.</div>'}<div class="iv-note">Jika sejarah kurang daripada ${IV_CONFIG.minHistory} minggu, julat sokongan pasaran tidak dipaparkan. Sejarah ialah data sebenar DB Harga: setiap minggu ISO lengkap ialah harga Borong PO tolak harga Ladang PO (Harga Borong Beli FAMA tiada dalam DB Harga).</div></div>`;
    const open = ivState.ui.marInsight;
    h += `<div style="margin-top:10px"><button type="button" class="button ghost" id="ivInsightBtn" data-iv-act="marInsight" aria-expanded="${open}">${open ? '▾' : '▸'} Pandangan AI Margin</button><div id="ivInsight" ${open ? '' : 'hidden'}></div></div>`;
    host.innerHTML = h;
    if (open) ivFillInsight(r, po, cm.id);
  }
  let _insSeq = 0;
  async function ivFillInsight(r, po, cid) {
    const host = $i('ivInsight');
    if (!host) return;
    const seq = ++_insSeq;
    const fb = `Margin semasa ${fin(r.cur) ? r.cur.toFixed(2) + '%' : 'tidak dapat dikira'} berbanding sasaran ${r.t.toFixed(2)}%. Harga belian ladang maksimum untuk sasaran ialah ${rmPos(r.maxF)} (semasa ${rmAny(r.F)}), jadi kemampanan harga belian ${r.F <= r.maxF ? 'mencukupi' : 'tidak mencukupi'}. Harga jualan minimum ialah ${rmPos(r.minS)} berbanding harga jualan semasa ${rmAny(r.S)}, jadi kecukupan harga jualan ${r.S >= r.minS ? 'mencukupi' : 'tidak mencukupi'}. Risiko harga jatuh: ${r.hs && r.hs.trend === 'turun' ? 'trend spread menurun' : 'tiada isyarat trend menurun'}. Cadangan pelarasan: ${r.F > r.maxF ? 'turunkan harga belian ladang atau naikkan harga jualan' : 'kekalkan dan pantau'}.`;
    host.innerHTML =
      '<div class="iv-ai" aria-busy="true"><div class="iv-spin">Menjana pandangan…</div></div>';
    const res = await callAI('explainMargin', { text: fb }, fb);
    if (seq !== _insSeq) return;
    const h = $i('ivInsight');
    if (!h) return;
    h.innerHTML = `<div class="iv-ai"><h4>Pandangan AI Margin (simulasi)</h4><div>${E(res.text)}</div>${res.ai ? '' : '<div class="iv-note">Penjelasan AI tidak tersedia, angka dikira oleh enjin.</div>'}<div class="iv-note">Nasihat sahaja dan tertakluk kepada pengesahan operasi.</div></div>`;
  }

  /* ===== Paparan 6: AI Muse (db-curated, Google Drive melalui /api/muse) ===== */
  let museData = null,
    _museSeq = 0,
    _museNowOverride = null;
  const museNow = () => (_museNowOverride != null ? _museNowOverride : Date.now());
  const MUSE_STALE_MS = 36 * 3600e3;
  // Alias komoditi Muse bagi varieti senarai (kunci = id varieti DB, slug nama varieti).
  const MUSE_COMM_ALIAS = {
    [slug('CILI MERAH KULAI / KULAI HIBRID')]: ['cili-merah-hijau'],
    [slug('CILI HIJAU')]: ['cili-merah-hijau'],
    [slug('TOMATO (TANAH TINGGI)')]: ['tomato'],
    [slug('BAWANG MERAH / KECIL (IMPORT)')]: ['bawang'],
    [slug('AYAM PROSES STANDARD')]: ['ayam'],
    [slug('KUBIS BULAT (TANAH TINGGI)')]: ['kubis'],
    [slug('TELUR AYAM A')]: ['telur'],
  };
  const MUSE_BAND = {
    Merah: { cls: 'bad', rank: 0 },
    Kuning: { cls: 'warn', rank: 1 },
    Hijau: { cls: 'ok', rank: 2 },
  };
  const ivDataService = {
    async loadMuse(minggu, reuse, onPending) {
      if (failFlags.muse) {
        failFlags.muse = false;
        throw new Error('Kegagalan data Muse disuntik (ujian)');
      }
      // Pemuat dikongsi (muse-data.js) menunggu sendiri jika pelayan membalas 202 (cache sedang dibina).
      return FamaMuse.load(minggu, { reuse, onPending });
    },
  };
  async function ivLoadMuse(minggu, reuse) {
    if (!ivShowMuse) return;
    const seq = ++_museSeq;
    ivState.muse.status = 'loading';
    ivState.muse.page = 0;
    museMdClose(false);
    ivRender(['muse']);
    const onPending = () => {
      if (seq !== _museSeq || ivState.muse.status === 'pending') return;
      ivState.muse.status = 'pending';
      ivRender(['muse']);
    };
    try {
      const d = await ivDataService.loadMuse(minggu, reuse, onPending);
      if (seq !== _museSeq) return;
      museData = d;
      ivState.muse.weekStart = d.minggu;
      ivState.muse.status = 'ready';
    } catch (err) {
      if (seq !== _museSeq) return;
      console.warn('Data AI Muse tidak dapat dimuatkan', err && err.message);
      ivState.muse.status = err && err.kind === 'file' ? 'file' : 'error';
    }
    ivRender(['muse']);
  }
  function museShortDate(ds) {
    const [y, m, d] = ds.split('-').map(Number);
    return d + ' ' + MY_MONTHS[m - 1].slice(0, 3);
  }
  // ubah kepada true untuk papar semula butang tindakan pada kad
  const IV_MUSE_SHOW_ACTION = false;
  function museMatch(r) {
    const f = ivState,
      lk = r.lokasi || [];
    if (f.selectedCommodityId) {
      const ok = [f.selectedCommodityId, ...(MUSE_COMM_ALIAS[f.selectedCommodityId] || [])];
      if (!ok.includes(r.komoditiId)) return false;
    }
    if (f.selectedStateId && !lk.some((l) => slug(l.negeri || '') === f.selectedStateId))
      return false;
    if (f.selectedPOId && !lk.some((l) => l.poId === f.selectedPOId)) return false;
    if (f.selectedDistrictId) {
      const d = IV_DISTBY[f.selectedDistrictId];
      if (
        !d ||
        !lk.some(
          (l) =>
            l.daerah &&
            l.daerah.toLowerCase() === d.name.toLowerCase() &&
            slug(l.negeri) === d.stateId,
        )
      )
        return false;
    }
    if (
      f.selectedRisk !== 'all' &&
      r.band !== { kritikal: 'Merah', waspada: 'Kuning', normal: 'Hijau' }[f.selectedRisk]
    )
      return false;
    return true;
  }
  function museSort(a, b) {
    return (
      MUSE_BAND[a.band].rank - MUSE_BAND[b.band].rank ||
      b.risikoSemasa - b.risikoSebelum - (a.risikoSemasa - a.risikoSebelum) ||
      String(a.komoditiLabel).localeCompare(String(b.komoditiLabel), 'ms')
    );
  }
  const MUSE_PAGE = 8;
  const MM = { open: false, timer: null, opener: null, prevOv: '', prevPad: '' };
  const museNewest = (a, b) => (a.tarikh < b.tarikh ? 1 : a.tarikh > b.tarikh ? -1 : b.id - a.id);
  // satu item bagi setiap komoditi (rekod terbaharu dalam minggu), disusun ikut tahap dan kenaikan risiko
  function museItems() {
    if (!museData) return [];
    const m = new Map();
    museData.rekod.filter(museMatch).forEach((r) => {
      const c = m.get(r.komoditiId);
      if (!c || museNewest(r, c) < 0) m.set(r.komoditiId, r);
    });
    return [...m.values()].sort(museSort);
  }
  function museRiskChip(r) {
    const ch = r.risikoSemasa - r.risikoSebelum;
    const dir = ch > 0 ? 'up' : ch < 0 ? 'down' : 'flat',
      arr = ch > 0 ? '↑' : ch < 0 ? '↓' : '→';
    const b = MUSE_BAND[r.band];
    return `<span class="iv-chip ${b.cls}">Risiko ${E(r.band)} <span class="iv-tr ${dir}">${r.risikoSemasa} ${arr} ${sgn(ch, 0)}</span></span>`;
  }
  function museRiskRow(r) {
    const ch = r.risikoSemasa - r.risikoSebelum;
    const dir = ch > 0 ? 'up' : ch < 0 ? 'down' : 'flat',
      arr = ch > 0 ? '↑' : ch < 0 ? '↓' : '→';
    return `<span class="iv-chip ${MUSE_BAND[r.band].cls}">${E(r.band)} <span class="iv-tr ${dir}">${r.risikoSemasa} ${arr} ${sgn(ch, 0)}</span></span>`;
  }
  const museLokLabel = (l) => (l.daerah ? l.daerah + ', ' + l.negeri : l.negeri);
  function museLokRow(r) {
    const lk = r.lokasi || [];
    if (!lk.length) return '';
    const sisa = lk.length > 1 ? ' +' + (lk.length - 1) : '';
    return `<span class="iv-chip grey" title="${E(lk.map(museLokLabel).join('; '))}">${E(museLokLabel(lk[0]) + sisa)}</span>`;
  }
  function musePrice(r) {
    const h = r.harga;
    if (!h) return '';
    return `<div class="iv-mc-price">${E(h.label)} · <b>${E(Number(h.nilai).toFixed(2))} ${E(h.unit)}</b> (harga pada ${fmtDate(h.tarikh)})</div>`;
  }
  // tajuk ringkas: klausa/ayat pertama nota (sehingga ';' atau '.'), dibersihkan, maks. 70 aksara
  function museTajuk(nota) {
    let x = String(nota || '')
      .replace(/\s+/g, ' ')
      .trim();
    const m = x.search(/;|\.(?=\s|$)/);
    if (m > 0) x = x.slice(0, m);
    x = x.replace(/^[^\p{L}\p{N}]+|[\s,:;.\-–—]+$/gu, '');
    if (x.length > 70) {
      x = x.slice(0, 69);
      const sp = x.lastIndexOf(' ');
      if (sp > 35) x = x.slice(0, sp);
      x = x.replace(/[\s,:;.\-–—]+$/, '') + '…';
    }
    return x.charAt(0).toUpperCase() + x.slice(1);
  }
  function museRow(r) {
    const id = E(r.komoditiId),
      t = museTajuk(r.nota);
    return `<li class="iv-mrow" data-band="${E(r.band.toLowerCase())}" data-id="${id}">
  <b class="iv-mr-n" title="${E(r.komoditiLabel)}">${E(r.komoditiLabel)}</b>
  <span class="iv-mr-hl" title="${E(t)}">${E(t)}</span>
  <span class="iv-mr-loc">${museLokRow(r)}</span>
  <span class="iv-mr-risk">${museRiskRow(r)}</span>
  <span class="iv-mr-d">${museShortDate(r.tarikh)}</span>
  <button type="button" class="iv-mr-more" data-iv-act="museOpen" data-iv-arg="${id}" aria-label="Baca lagi: ${E(r.komoditiLabel)}">Baca lagi</button>
</li>`;
  }
  function museSummary(items) {
    const n = (b) => items.filter((r) => r.band === b).length;
    return [
      items.length + ' komoditi',
      n('Merah') ? n('Merah') + ' Merah' : '',
      n('Kuning') ? n('Kuning') + ' Kuning' : '',
    ]
      .filter(Boolean)
      .join(' · ');
  }
  function ivRenderMuse() {
    const s = ivState,
      body = $i('ivMuseBody'),
      ms = s.muse;
    const src = chip('Sumber: AI Muse · db-curated (Google Drive)');
    $i('ivMuseChips').innerHTML = chip('Kelompok harian', 'grey') + src + notApplicable('muse');
    if (ms.status !== 'ready') museMdClose(false);
    if (ms.status === 'loading') {
      body.innerHTML = '<div class="iv-empty" aria-busy="true">Memuatkan data AI Muse…</div>';
      return;
    }
    if (ms.status === 'pending') {
      body.innerHTML =
        '<div class="iv-empty" aria-busy="true">Data AI Muse sedang diambil dari Google Drive buat kali pertama. Halaman akan dikemas kini secara automatik…</div>';
      return;
    }
    if (ms.status === 'file') {
      body.innerHTML =
        '<div class="iv-banner bad" id="ivMuseFile">Data AI Muse memerlukan pelayan (npm start)</div>';
      return;
    }
    if (ms.status === 'error' || !museData) {
      body.innerHTML =
        '<div class="iv-banner bad">Data AI Muse tidak dapat dimuatkan <button type="button" class="button tiny" data-iv-act="museRetry">Cuba Semula</button></div>';
      return;
    }
    const d = museData,
      ws = ms.weekStart || d.minggu,
      tersedia = d.mingguTersedia;
    const idx = tersedia.indexOf(ws);
    const items = museItems();
    const pages = Math.max(1, Math.ceil(items.length / MUSE_PAGE));
    ms.page = Math.min(Math.max(0, ms.page), pages - 1);
    const stale =
      d.latestDate && museNow() - Date.parse(d.latestDate + 'T00:00:00+08:00') > MUSE_STALE_MS;
    let h = '';
    if (stale)
      h += `<div class="iv-banner" id="ivMuseStale">Data AI Muse lapuk: tarikh data terakhir ${fmtDate(d.latestDate)}</div>`;
    if (d.status === 'sebahagian')
      h +=
        '<div class="iv-note" id="ivMusePart">Sebahagian folder Drive gagal dimuat turun; data mungkin tidak lengkap.</div>';
    h += `<div class="iv-mu-bar">
  <div class="iv-mu-nav"><span class="iv-sec">MINGGU ANALISIS</span><button type="button" class="button tiny ghost" data-iv-act="museWeek" data-iv-arg="prev" aria-label="Minggu sebelum" ${idx <= 0 ? 'disabled' : ''}>◀</button><b id="ivWeekLbl">${fmtWeek(ws)}</b><button type="button" class="button tiny ghost" data-iv-act="museWeek" data-iv-arg="next" aria-label="Minggu seterusnya" ${idx < 0 || idx >= tersedia.length - 1 ? 'disabled' : ''}>▶</button><button type="button" class="button tiny" data-iv-act="museWeek" data-iv-arg="now">Minggu ini</button></div>
  <div class="iv-mu-last">${items.length ? `<span class="iv-mu-n" id="ivMuseCount">${museSummary(items)}</span><span aria-hidden="true">|</span>` : ''}<span title="Minggu Isnin hingga Ahad, waktu Malaysia (UTC+8)">Tarikh data terakhir</span><b>${d.latestDate ? fmtDate(d.latestDate) : '—'}</b></div>
  </div><div id="ivMuseCards">`;
    if (!items.length) {
      h += '<div class="iv-empty" id="ivMuseEmpty">Tiada berita AI Muse untuk minggu ini</div>';
    } else {
      const mula = ms.page * MUSE_PAGE;
      h += `<ul class="iv-mrows" id="ivMuseList" aria-label="Senarai komoditi AI Muse">${items
        .slice(mula, mula + MUSE_PAGE)
        .map(museRow)
        .join('')}</ul>`;
      h += `<div class="iv-mu-pg" id="ivMusePager" ${pages > 1 ? '' : 'hidden'}><button type="button" class="button tiny ghost" data-iv-act="musePage" data-iv-arg="prev" ${ms.page <= 0 ? 'disabled' : ''}>Sebelum</button><span id="ivMusePgLbl">Halaman ${ms.page + 1} daripada ${pages}</span><button type="button" class="button tiny ghost" data-iv-act="musePage" data-iv-arg="next" ${ms.page >= pages - 1 ? 'disabled' : ''}>Seterusnya</button></div>`;
    }
    h +=
      '</div><details class="iv-crit" id="ivMuseCrit"><summary>Maklumat paparan</summary><p>Sumber ialah fail db-curated JSON sahaja (Google Drive). Minggu dikira Isnin hingga Ahad mengikut waktu Malaysia. Lokasi diekstrak daripada teks nota dan mungkin tidak lengkap.</p></details>';
    body.innerHTML = h;
    if (ms.detailKey) museMdFill();
  }

  /* ----- Dialog Baca lagi ----- */
  function museMdFill() {
    const ms = ivState.muse,
      items = museItems();
    const i = items.findIndex((x) => x.komoditiId === ms.detailKey);
    if (i < 0) {
      museMdClose(false);
      return;
    }
    const r = items[i];
    const tl = museData.rekod
      .filter((x) => x.komoditiId === r.komoditiId && museMatch(x))
      .sort(museNewest);
    $i('ivMuseMdT').textContent = r.komoditiLabel;
    $i('ivMuseMdCtx').innerHTML =
      museRiskChip(r) + chip(fmtDate(r.tarikh), 'grey') + (r.awal ? chip('Awal', 'warn') : '');
    const lk = r.lokasi || [];
    $i('ivMuseMdBody').innerHTML =
      `<div class="iv-kv" id="ivMuseMdRisk"><span>Risiko sebelum<b>${r.risikoSebelum}</b></span><span>Risiko semasa<b>${r.risikoSemasa}</b></span><span>Risiko hadapan<b>${r.risikoHadapan}</b></span><span>Perubahan<b>${sgn(r.risikoSemasa - r.risikoSebelum, 0)}</b></span></div>
<div><div class="iv-sec">NOTA PENGANALISIS</div><p class="iv-mc-ins" id="ivMuseMdNota">${E(r.nota)}</p></div>
<div><div class="iv-sec">LOKASI</div><div class="iv-chips">${lk.length ? lk.map((l) => chip(museLokLabel(l))).join('') : '<span class="iv-note">Lokasi tidak dinyatakan dalam nota</span>'}</div></div>
${r.harga ? `<div><div class="iv-sec">HARGA</div>${musePrice(r)}</div>` : ''}
<div class="iv-kv"><span>Indeks sentimen<b>${f2(r.indeksSentimen)}</b></span><span>Bilangan sampel<b>${r.bilSampel}</b></span><span>Data awal<b>${r.awal ? 'Ya' : 'Tidak'}</b></span><span>Sumber<b>${E(r.sumberFail ? r.sumberFail.nama + ' (' + fmtDate(r.sumberFail.tarikh) + ')' : '—')}</b></span></div>
<div><div class="iv-sec">REKOD HARIAN MINGGU INI</div><table class="iv-mm-tl" id="ivMuseMdTl"><thead><tr><th scope="col">Tarikh</th><th scope="col">Tahap</th><th scope="col">Nota ringkas</th></tr></thead><tbody>${tl
        .map(
          (t) =>
            `<tr><td>${museShortDate(t.tarikh)}</td><td>${chip(t.band, MUSE_BAND[t.band].cls)}</td><td>${E(museTajuk(t.nota))}</td></tr>`,
        )
        .join('')}</tbody></table></div>`;
    $i('ivMuseMdBody').scrollTop = 0;
    $i('ivMuseMdPos').textContent = i + 1 + ' daripada ' + items.length;
    $i('ivMuseMdPrev').disabled = i <= 0;
    $i('ivMuseMdNext').disabled = i >= items.length - 1;
    const pg = Math.floor(i / MUSE_PAGE);
    if (pg !== ms.page) {
      ms.page = pg;
      ivRender(['muse']);
    }
    const ac = document.activeElement;
    if (MM.open && (!ac || ac === document.body || ac.disabled)) $i('ivMuseMdClose').focus();
  }
  function museMdOpen(key, opener) {
    if (!museItems().some((x) => x.komoditiId === key)) return;
    ivState.muse.detailKey = key;
    museMdFill();
    if (MM.open) return;
    clearTimeout(MM.timer);
    MM.opener = opener || null;
    MM.open = true;
    const back = $i('ivMuseMd');
    const sbw = window.innerWidth - document.documentElement.clientWidth;
    MM.prevOv = document.body.style.overflow;
    MM.prevPad = document.body.style.paddingRight;
    document.body.style.overflow = 'hidden';
    if (sbw > 0) document.body.style.paddingRight = sbw + 'px';
    document.body.classList.add('iv-md-open');
    back.hidden = false;
    void back.offsetWidth;
    back.classList.add('open');
    $i('ivMuseMdClose').focus({ preventScroll: true });
  }
  function museMdClose(restore) {
    const key = ivState.muse.detailKey;
    ivState.muse.detailKey = null;
    if (!MM.open) return;
    MM.open = false;
    const back = $i('ivMuseMd');
    back.classList.remove('open');
    document.body.style.overflow = MM.prevOv;
    document.body.style.paddingRight = MM.prevPad;
    document.body.classList.remove('iv-md-open');
    const fin = () => {
      if (!MM.open) back.hidden = true;
    };
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) fin();
    else MM.timer = setTimeout(fin, 200);
    if (restore !== false) {
      let o = key
        ? document.querySelector(
            `#ivMuseBody [data-iv-act="museOpen"][data-iv-arg="${CSS.escape(key)}"]`,
          )
        : null;
      if (!o && MM.opener && MM.opener.isConnected) o = MM.opener;
      if (o && o.focus) o.focus({ preventScroll: true });
    }
  }
  function museMdNav(dir) {
    const ms = ivState.muse,
      items = museItems();
    const i = items.findIndex((x) => x.komoditiId === ms.detailKey);
    const j = dir === 'prev' ? i - 1 : i + 1;
    if (i < 0 || j < 0 || j >= items.length) return;
    ms.detailKey = items[j].komoditiId;
    museMdFill();
  }
  (function () {
    let down = false;
    const back = $i('ivMuseMd'),
      dlg = $i('ivMuseMdDlg');
    $i('ivMuseMdClose').addEventListener('click', () => museMdClose());
    back.addEventListener('pointerdown', (e) => {
      down = e.target === back;
    });
    back.addEventListener('click', (e) => {
      if (e.target === back && (down || e.detail === 0)) museMdClose();
      down = false;
    });
    document.addEventListener(
      'keydown',
      (e) => {
        if (!MM.open) return;
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          museMdClose();
          return;
        }
        if (e.key !== 'Tab') return;
        const f = [...dlg.querySelectorAll('button:not([disabled])')].filter(
          (x) => x.offsetParent !== null,
        );
        if (!f.length) {
          e.preventDefault();
          dlg.focus();
          return;
        }
        const first = f[0],
          last = f[f.length - 1],
          ac = document.activeElement,
          inside = dlg.contains(ac) && ac !== dlg;
        if (e.shiftKey && (!inside || ac === first)) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && (!inside || ac === last)) {
          e.preventDefault();
          first.focus();
        }
      },
      true,
    );
  })();
  /* ===== Render ===== */
  const _pan = {
    filters: ivRenderFilters,
    map: ivRenderMap,
    log: ivRenderLog,
    pri: ivRenderPri,
    mob: () => {
      ivRenderMobCtl();
      ivRenderMobRes();
    },
    mobres: () => {
      ivRenderMobCtl();
      ivRenderMobRes();
    },
    draft: ivRenderDrafts,
    // Tab Simulasi Margin & Harga AI: susun atur ringkas (harga semasa + kad cadangan). Simulasi margin lama
    // (ivRenderMarDefs/Ctl/Res) dikekalkan dalam kod tetapi tidak dipaparkan.
    mar: ivRenderMarRingkas,
    marres: ivRenderMarRingkas,
    muse: ivRenderMuse,
  };
  const DEP = {};
  function ivRender(keys) {
    ivMuatHarga();
    const set = new Set(keys || ALL_PANELS);
    const order = [
      'filters',
      'map',
      'log',
      'pri',
      'mob',
      'mobres',
      'draft',
      'mar',
      'marres',
      'muse',
    ];
    order.forEach((k) => {
      if (!set.has(k)) return;
      if (k === 'muse' && !ivShowMuse) return;
      if (k === 'mobres' && set.has('mob')) return;
      if (k === 'marres' && set.has('mar')) return;
      try {
        _pan[k]();
      } catch (err) {
        console.error('Paparan gagal dipaparkan:', k, err);
        const t = {
          filters: 'ivFilters',
          map: 'ivMapChips',
          log: 'ivLogBody',
          pri: 'ivPriList',
          mob: 'ivMobRes',
          mobres: 'ivMobRes',
          draft: 'ivDraftBox',
          mar: 'ivMarRes',
          marres: 'ivMarRes',
          muse: 'ivMuseBody',
        }[k];
        const e = $i(t);
        if (e)
          e.innerHTML = `<div class="iv-banner bad">Paparan ini tidak dapat dipaparkan. Cuba semula <button type="button" class="button tiny" data-iv-act="retryPanel">Cuba Semula</button></div>`;
      }
    });
    try {
      mdCtx();
    } catch (e) {
      console.error(e);
    }
  }
  function ivRenderAll() {
    ivRender(ALL_PANELS);
  }
  let _scenSig = '';
  function scenSig() {
    return JSON.stringify(
      ivScenarios().map((s) => [
        s.scenarioId,
        s.warningType,
        s.riskLevel,
        s.affectedPOIds,
        s.validUntil,
      ]),
    );
  }
  function ivRefreshScenarios(force) {
    const sg = scenSig();
    if (sg !== _scenSig || force) {
      _scenSig = sg;
      ivRender(['map', 'pri', 'mob', 'log']);
    }
  }

  /* ===== Pengendali acara ===== */
  /* ===== Pop-up Mobilisasi Stok & Simulasi Margin ===== */
  const MD = {
    open: false,
    tab: 'mob',
    opener: null,
    openerSel: null,
    timer: null,
    prevOv: '',
    prevPad: '',
  };
  const MD_TABS = ['mob', 'mar'];
  const mdTabEl = (k) => $i(k === 'mob' ? 'ivMdTabMob' : 'ivMdTabMar');
  function mdSetTab(t, focus) {
    if (!MD_TABS.includes(t)) t = 'mob';
    MD.tab = t;
    try {
      sessionStorage.setItem('ivMdTab', t);
    } catch (e) {}
    MD_TABS.forEach((k) => {
      const b = mdTabEl(k),
        on = k === t;
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
      $i(k === 'mob' ? 'ivMobPanel' : 'ivMarPanel').hidden = !on;
    });
    $i('ivMdBody').scrollTop = 0;
    if (focus) mdTabEl(t).focus();
  }
  function mdCtx() {
    const host = $i('ivMdCtx');
    if (!host) return;
    const po = effPO(),
      cm = effCommodity();
    const tbh = ivState.mob.anchorTbh && IV_TBHBY[ivState.mob.anchorTbh];
    host.innerHTML =
      (tbh ? chip('PO terpilih (mobilisasi): ' + tbh.name, 'info') : '') +
      chip(po ? 'PO terpilih: ' + poName(po) : 'PO belum dipilih', po ? 'info' : 'grey') +
      chip('Komoditi: ' + commName(cm.id), 'info') +
      chip('Mod: ' + modeLbl(ivState.selectedMode), 'grey');
    const ie = $i('ivMdIssue');
    if (ie) ie.innerHTML = mdIssueHTML(mdIssueRow(po, cm));
  }
  function mdIssueRow(po, cm) {
    const s = ivState,
      all = recsNow();
    const sel = all.find((x) => x.id === s.selectedInterventionId);
    if (sel && sel.cls.level !== 'normal' && sel.poId === po && sel.commodityId === cm.id)
      return sel;
    return (
      all
        .filter((r) => r.cls.level !== 'normal' && r.poId === po && r.commodityId === cm.id)
        .sort(priCmp)[0] || null
    );
  }
  function mdIssueHTML(r) {
    if (!r)
      return '<div class="iv-iss-none">Tiada isu keutamaan direkodkan untuk PO dan komoditi ini</div>';
    const lv = r.cls.level,
      m = r.mode;
    return `<div class="iv-iss-l1"><b class="iv-iss-h">Isu memerlukan intervensi</b><span class="iv-lv ${lv}">${LV_LABEL[lv]}</span><b class="iv-iss-t">${E(issueLabel(r))}</b><span class="iv-iss-loc">${E(r.district)}, ${E(r.negeri)}</span></div>
 <div class="iv-iss-l2"><span class="iv-iss-i"><b>Harga ${MODE_STAGE[m]}:</b> ${rmAny(r.price.actual)} (${pctTxt(r.price.weeklyPct)} minggu ke minggu) · ${E(r.price.sebabKongsi)}${r.price.asas ? ` · asas ${r.price.asas}` : ''}</span><span class="iv-iss-i"><b>Intervensi:</b> ${E(intervType(r))}</span></div>`;
  }
  function mdOpen(tab, opener) {
    const back = $i('ivMd');
    if (MD.open) {
      mdSetTab(tab || MD.tab);
      mdCtx();
      return;
    }
    clearTimeout(MD.timer);
    MD.opener = opener || null;
    MD.openerSel = null;
    if (opener && opener.dataset && opener.dataset.ivAct) {
      const a = opener.dataset.ivAct,
        g = opener.dataset.ivArg;
      MD.openerSel =
        `[data-iv-act="${a}"]` +
        (g != null ? `[data-iv-arg="${String(g).replace(/["\\]/g, '\\$&')}"]` : '');
    }
    MD.open = true;
    mdCtx();
    mdSetTab(tab || MD.tab);
    const sbw = window.innerWidth - document.documentElement.clientWidth;
    MD.prevOv = document.body.style.overflow;
    MD.prevPad = document.body.style.paddingRight;
    document.body.style.overflow = 'hidden';
    if (sbw > 0) document.body.style.paddingRight = sbw + 'px';
    document.body.classList.add('iv-md-open');
    back.hidden = false;
    void back.offsetWidth;
    back.classList.add('open');
    mdTabEl(MD.tab).focus({ preventScroll: true });
  }
  function mdClose(restore) {
    if (!MD.open) return;
    MD.open = false;
    const back = $i('ivMd');
    back.classList.remove('open');
    document.body.style.overflow = MD.prevOv;
    document.body.style.paddingRight = MD.prevPad;
    document.body.classList.remove('iv-md-open');
    const fin = () => {
      if (!MD.open) back.hidden = true;
    };
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) fin();
    else MD.timer = setTimeout(fin, 200);
    if (restore !== false) {
      let o = MD.opener;
      if (!(o && o.isConnected) && MD.openerSel)
        o = document.querySelector('#viewIntervensi ' + MD.openerSel);
      if (o && o.focus) o.focus({ preventScroll: true });
    }
  }
  (function () {
    let down = false;
    const back = $i('ivMd'),
      dlg = $i('ivMdDlg');
    try {
      const st = sessionStorage.getItem('ivMdTab');
      if (MD_TABS.includes(st)) MD.tab = st;
    } catch (e) {}
    $i('ivMdClose').addEventListener('click', () => mdClose());
    back.addEventListener('pointerdown', (e) => {
      down = e.target === back;
    });
    back.addEventListener('click', (e) => {
      if (e.target === back && (down || e.detail === 0)) mdClose();
      down = false;
    });
    MD_TABS.forEach((k) => mdTabEl(k).addEventListener('click', () => mdSetTab(k)));
    $i('ivMdTabMob').parentNode.addEventListener('keydown', (e) => {
      const i = MD_TABS.indexOf(MD.tab);
      let n = null;
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') n = (i + 1) % MD_TABS.length;
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp')
        n = (i + MD_TABS.length - 1) % MD_TABS.length;
      else if (e.key === 'Home') n = 0;
      else if (e.key === 'End') n = MD_TABS.length - 1;
      if (n === null) return;
      e.preventDefault();
      mdSetTab(MD_TABS[n], true);
    });
    document.addEventListener(
      'keydown',
      (e) => {
        if (!MD.open) return;
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          mdClose();
          return;
        }
        if (e.key !== 'Tab') return;
        const f = [
          ...dlg.querySelectorAll(
            'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),summary,[tabindex]:not([tabindex="-1"])',
          ),
        ].filter((x) => x.offsetParent !== null && getComputedStyle(x).visibility !== 'hidden');
        if (!f.length) {
          e.preventDefault();
          dlg.focus();
          return;
        }
        const first = f[0],
          last = f[f.length - 1],
          ac = document.activeElement,
          inside = dlg.contains(ac) && ac !== dlg;
        if (e.shiftKey && (!inside || ac === first)) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && (!inside || ac === last)) {
          e.preventDefault();
          first.focus();
        }
      },
      true,
    );
  })();
  const root = $i('viewIntervensi');
  function mobField(id, errId, val, lo, hi, msg) {
    const inp = $i(id),
      er = $i(errId);
    const ok = Number.isFinite(val) && val >= lo && val <= hi;
    if (ok) {
      inp.removeAttribute('aria-invalid');
      if (er) er.textContent = '';
    } else {
      inp.setAttribute('aria-invalid', 'true');
      if (er) er.textContent = msg;
    }
    return ok;
  }
  function onAct(el, ev) {
    const a = el.dataset.ivAct,
      arg = el.dataset.ivArg;
    switch (a) {
      case 'mode':
        ivDispatch('setMode', arg);
        break;
      case 'reset':
        ivDispatch('resetFilters');
        $i('ivMobCtl').dataset.sig = '';
        $i('ivMarCtl').dataset.sig = '';
        toastSafe('Penapis dan paparan disetkan semula');
        break;
      case 'backMY':
        ivState.selectedStateId = null;
        ivDispatch('setFilter', ['po', 'all']);
        break;
      case 'outCat':
        ivDispatch('toggleOutletCat', arg);
        break;
      case 'district':
        ivDispatch('selectDistrict', arg);
        break;
      case 'selPO':
        ivDispatch('selectPO', arg);
        break;
      case 'selRow': {
        const r = recsNow().find((x) => x.id === arg);
        if (r) {
          ivState.selectedInterventionId = r.id;
          ivRender(['log', 'pri', 'mob', 'mar']);
        }
        break;
      }
      case 'tindakan':
        if (ivDispatch('selectIntervention', arg) === true) mdOpen('mob', el);
        break;
      case 'showAll':
        ivState.ui.showAll = !ivState.ui.showAll;
        ivRender(['pri']);
        break;
      case 'openMob':
        mdOpen('mob', el);
        break;
      case 'cand':
        ivDispatch('selectCandidate', arg);
        break;
      case 'mobLokasi':
        if (['semua', 'dalam', 'luar'].includes(arg)) ivState.mob.lokasi = arg;
        ivRender(['mobres']);
        break;
      case 'mobPaparan':
        if (arg === 'grid' || arg === 'senarai') ivState.mob.paparan = arg;
        ivRender(['mobres']);
        break;
      case 'draft':
        createDraft();
        break;
      case 'delDraft':
        ivDispatch('deleteDraft', arg);
        break;
      case 'resetRef':
        $i('ivMobCtl').dataset.sig = '';
        ivDispatch('setMob', ['resetRef']);
        break;
      case 'marReset':
        $i('ivMarCtl').dataset.sig = '';
        ivDispatch('resetMargin');
        break;
      case 'marInsight':
        ivState.ui.marInsight = !ivState.ui.marInsight;
        ivRender(['marres']);
        break;
      case 'museWeek':
        ivDispatch('museWeek', arg);
        break;
      case 'musePage':
        ivDispatch('musePage', arg);
        break;
      case 'museOpen':
        museMdOpen(arg, el);
        break;
      case 'museNav':
        museMdNav(arg);
        break;
      case 'museRetry':
        ivLoadMuse(ivState.muse.weekStart || undefined);
        break;
      case 'mapRetry':
        ivRetryMap();
        break;
      case 'retryPanel':
        ivRenderAll();
        break;
      case 'hargaRetry':
        ivCubaSemulaHarga();
        break;
    }
  }
  root.addEventListener('click', (ev) => {
    const el = ev.target.closest('[data-iv-act]');
    if (!el || !root.contains(el)) return;
    if (el.tagName === 'A') ev.preventDefault();
    onAct(el, ev);
  });
  root.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter' && ev.key !== ' ') return;
    const el = ev.target.closest && ev.target.closest('[data-iv-act]');
    if (
      !el ||
      el !== ev.target ||
      el.tagName === 'BUTTON' ||
      el.tagName === 'A' ||
      el.tagName === 'INPUT'
    )
      return;
    ev.preventDefault();
    onAct(el, ev);
  });
  root.addEventListener('change', (ev) => {
    const t = ev.target;
    const k = t.dataset && t.dataset.ivSel;
    if (!k) return;
    if (k === 'marpo') {
      ivDispatch(IV_TBHBY[t.value] ? 'selectTbh' : 'selectPO', t.value);
      return;
    }
    if (k === 'mobpo') {
      $i('ivMobCtl').dataset.sig = '';
      if (IV_TBHBY[t.value]) ivDispatch('setMobAnchor', t.value);
      else ivDispatch('selectPO', t.value);
      return;
    }
    ivDispatch('setFilter', [k, t.value]);
  });
  root.addEventListener('input', (ev) => {
    const t = ev.target;
    const k = t.dataset && t.dataset.ivIn;
    if (t.dataset && t.dataset.ivThr) {
      const [m, w] = t.dataset.ivThr.split('.');
      const v = Number(t.value);
      const ok =
        t.value !== '' && Number.isFinite(v) && ivDispatch('setThreshold', [m, w, v]) !== false;
      if (ok) {
        t.removeAttribute('aria-invalid');
        $i('ivThrErr').textContent = '';
        ivRender(ALL_PANELS);
      } else {
        t.setAttribute('aria-invalid', 'true');
        $i('ivThrErr').textContent =
          'Ambang tidak sah. Ambang Perlu Perhatian antara 1 dan 50. Ambang Kritikal mesti lebih tinggi dan tidak melebihi 90.';
      }
      return;
    }
    if (!k) return;
    if (k === 'ref') {
      const v = Number(t.value);
      if (
        t.value !== '' &&
        mobField('ivRef', 'ivRefErr', v, 0.01, 999, 'Masukkan harga antara RM 0.01 dan 999')
      )
        ivDispatch('setMob', ['ref', v]);
      else mobField('ivRef', 'ivRefErr', NaN, 0.01, 999, 'Masukkan harga antara RM 0.01 dan 999');
    } else if (k === 'limit') {
      const v = Number(t.value);
      if (
        t.value !== '' &&
        mobField('ivLimit', 'ivLimitErr', v, 50, 2000, 'Masukkan 50 hingga 2000 km')
      )
        ivDispatch('setMob', ['limit', v]);
      else mobField('ivLimit', 'ivLimitErr', NaN, 50, 2000, 'Masukkan 50 hingga 2000 km');
    } else if (k === 'wp' || k === 'wd') {
      const raw = Number(t.value);
      const wp = k === 'wp' ? raw : 100 - raw;
      ivDispatch('setMob', ['wPrice', wp]);
      const w = ivState.mob.wPrice;
      $i('ivWP').value = w;
      $i('ivWD').value = 100 - w;
      $i('ivWPL').textContent = w + '%';
      $i('ivWDL').textContent = 100 - w + '%';
      $i('ivWTotal').innerHTML = `Jumlah wajaran: <b>${w}% + ${100 - w}% = 100%</b>`;
    } else if (k.startsWith('m-')) {
      const f = k.slice(2);
      if (f === 'target-range') {
        ivDispatch('setMargin', ['target', t.value]);
        $i('ivMTarget').value = t.value;
      } else {
        ivDispatch('setMargin', [f, t.value]);
        if (f === 'target') {
          const n = Number(t.value);
          if (Number.isFinite(n)) $i('ivMTargetR').value = Math.min(95, Math.max(0, n));
        }
      }
    }
  });
  $i('ivFilterToggle').addEventListener('click', () => {
    const f = $i('ivFilters');
    const c = f.classList.toggle('iv-collapsed');
    $i('ivFilterToggle').setAttribute('aria-expanded', String(!c));
  });

  /* ===== Tab ===== */
  const tabM = $i('ivTabMonitor'),
    tabI = $i('ivTabIv'),
    viewM = $i('viewMonitor');
  let ivInited = false,
    ivActive = 'pemantauan';
  function writeHash(h) {
    try {
      history.replaceState(null, '', '#' + h);
    } catch (_) {
      try {
        location.hash = h;
      } catch (__) {}
    }
  }
  function showTab(which, opts) {
    opts = opts || {};
    ivActive = which;
    const iv = which === 'intervensi';
    tabM.setAttribute('aria-selected', String(!iv));
    tabI.setAttribute('aria-selected', String(iv));
    tabM.tabIndex = iv ? -1 : 0;
    tabI.tabIndex = iv ? 0 : -1;
    viewM.hidden = iv;
    root.hidden = !iv;
    document.body.dataset.ivTab = iv ? 'intervensi' : 'pemantauan';
    if (!opts.noHash) writeHash(iv ? 'intervensi' : 'pemantauan');
    if (iv) {
      if (!ivInited) {
        ivInited = true;
        ivInit();
      }
      requestAnimationFrame(() => {
        if (!ivMap && !ivState.ui.mapError) ivInitMap();
        if (ivMap) {
          try {
            ivMap.resize();
          } catch (_) {}
        }
        ivRefreshScenarios(false);
        ivRender(['map']);
      });
    } else {
      requestAnimationFrame(() => {
        try {
          if (window.famaMonitorMapResize) window.famaMonitorMapResize();
        } catch (_) {}
      });
    }
  }
  tabM.addEventListener('click', () => showTab('pemantauan'));
  tabI.addEventListener('click', () => showTab('intervensi'));
  [tabM, tabI].forEach((t) =>
    t.addEventListener('keydown', (ev) => {
      const order = [tabM, tabI];
      let i = order.indexOf(t);
      if (ev.key === 'ArrowRight') i = (i + 1) % 2;
      else if (ev.key === 'ArrowLeft') i = (i + 1) % 2;
      else if (ev.key === 'Home') i = 0;
      else if (ev.key === 'End') i = 1;
      else return;
      ev.preventDefault();
      order[i].focus();
      showTab(i === 1 ? 'intervensi' : 'pemantauan');
    }),
  );

  function ivInit() {
    ivState.ui.scenPending = !scenSettled;
    ivRenderMarDefs();
    ivRenderAll();
    ivLoadMuse(undefined, true);
    const sp = window.famaScenariosReady;
    if (sp && typeof sp.then === 'function') {
      const done = () => {
        scenSettled = true;
        ivState.ui.scenPending = false;
        ivState.ui.scenError = ivState.ui.scenError || false;
        ivRefreshScenarios(true);
        ivRender(['mob']);
      };
      sp.then(done, (e) => {
        ivState.ui.scenError = true;
        done();
      });
    }
  }
  let scenSettled = false;
  if (window.famaScenariosReady && typeof window.famaScenariosReady.then === 'function')
    window.famaScenariosReady.then(
      () => {
        scenSettled = true;
      },
      () => {
        scenSettled = true;
      },
    );
  else scenSettled = true;

  /* Pautan dalam (hash): hanya selepas load dan senario selesai */
  (function () {
    const want = (location.hash || '').toLowerCase();
    if (want !== '#intervensi') return;
    const loadP =
      document.readyState === 'complete'
        ? Promise.resolve()
        : new Promise((r) => window.addEventListener('load', r, { once: true }));
    const sp =
      window.famaScenariosReady && window.famaScenariosReady.then
        ? window.famaScenariosReady
        : Promise.resolve();
    let applied = false;
    const apply = () => {
      if (applied) return;
      applied = true;
      showTab('intervensi', { noHash: true });
    };
    Promise.allSettled([loadP, sp]).then(() => requestAnimationFrame(apply));
    setTimeout(apply, 3000);
  })();

  /* ===== Hook ujian ===== */
  window.IV_TEST = {
    state: () => JSON.parse(JSON.stringify(ivState)),
    institusi: () => ivInstitusiPO(),
    dispatch: ivDispatch,
    refresh: () => ivRefreshScenarios(true),
    setScenariosPending: (b) => {
      ivState.ui.scenPending = !!b;
      ivRender(['mob']);
    },
    ivClassify,
    priorityScore,
    mobilisationEngine,
    disruptionLevel,
    banjirDisruption,
    marginPct,
    maxFarmPrice,
    minSell,
    historyStats,
    weekStart,
    weekRange,
    ivValidateAi,
    map: () => ivMap,
    drafts: () => JSON.parse(JSON.stringify(ivDrafts)),
    failNext: (k) => {
      if (k in failFlags) failFlags[k] = true;
    },
    withholdDistrictMap: (id) => {
      ivWithheld[id] = true;
      ivRender(ALL_PANELS);
    },
    setRefNow: (iso) => {
      refNow = iso;
      ivRender(ALL_PANELS);
    },
    engine: curEngine,
    priRows: () =>
      priRows().map((r) => ({
        id: r.id,
        level: r.cls.level,
        score: r.score,
        label: issueLabel(r),
        flag: r.cls.flag,
        po: r.poId,
        district: r.district,
        commodity: r.commodityId,
      })),
    poLevel,
    museData: () => (museData ? JSON.parse(JSON.stringify(museData)) : null),
    setMuseNow: (iso) => {
      _museNowOverride = iso == null ? null : Date.parse(iso);
      ivRender(['muse']);
    },
    config: () => IV_CONFIG,
    resolveMob: mobResolve,
    marginDefaults,
    simulateMargin,
    validateMargin,
    historyOf,
    ivPrice,
    recPrice,
    recsNow,
    ivDbPairs,
    ivHarga: () => ({ sedia: IVH.sedia, memuat: IVH.memuat, ralat: IVH.ralat, ver: IVH.ver }),
  };
})();
