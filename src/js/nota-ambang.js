/* Nota ambang amaran harga (kongsi tab Pemantauan dan Intervensi).
   A) Butang (i) "Cara amaran dikira" di legenda peta: kotak nota dibuka bila diklik (Esc / klik luar menutup).
   B) "Lihat ambang" bagi satu rekod harga: jadual nilai ambang sebenar dan status setiap syarat.
   Peraturan sama dengan pelayan (lib/services/harga-db-kira.js nilaiAlarm). Tiada onclick sebaris (CSP). */
(function (root) {
  'use strict';
  const Z_KUNING = 1,
    Z_MERAH = 2;
  const esc = (s) =>
    String(s == null ? '' : s).replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );
  const fin = (x) => typeof x === 'number' && Number.isFinite(x);
  const rm = (x) => (fin(x) ? 'RM ' + x.toFixed(2) : '—');
  const titik = (st) =>
    `<i class="dot ${{ merah: 'red', kuning: 'yellow', hijau: 'green' }[st] || 'grey'}"></i>`;

  const NOTA = `<div class="na-tajuk">Cara amaran harga dikira</div>
<p>Amaran dicetuskan jika <b>mana-mana satu</b> syarat dipenuhi; status = yang paling teruk. Setiap syarat dinilai untuk <b>harga naik (▲)</b> dan <b>harga turun (▼)</b>.</p>
<ol>
<li><b>Perubahan minggu ke minggu</b>: ≥ ambang → ${titik('kuning')}Perlu Perhatian; ≥ 2× ambang → ${titik('merah')}Kritikal</li>
<li><b>Sisihan piawai (z)</b>: ≥ ${Z_KUNING}σ dari purata → ${titik('kuning')}Perlu Perhatian; ≥ ${Z_MERAH}σ → ${titik('merah')}Kritikal</li>
<li><b>Lantai / siling dasar</b>: harga di bawah lantai atau melepasi siling → terus ${titik('merah')}Kritikal</li>
</ol>
<p class="na-kecil">Ambang perubahan (peratus atau RM) dan harga dasar lantai/siling daripada <i>maklumat_ami</i>; purata dan σ daripada tahun asas (2024/2025, sah jika rekod ≥ 8). Jika σ tidak sah hanya syarat 2 dilangkau. ${titik('kelabu')}Kelabu = tiada syarat boleh dinilai. Amaran PO: merah jika ≥ 1 daerah merah; kuning jika ≥ 30% daerah kuning atau purata PO kuning.</p>
<p class="na-kecil">Klik "Lihat ambang" pada sesuatu komoditi untuk nilai ambang sebenar yang digunakan.</p>`;

  // A) Butang + kotak nota (kotak dipasang pada body semasa dibuka supaya tidak dipotong oleh bekas legenda).
  function legendHTML() {
    return `<button type="button" class="na-btn" data-nota-ambang aria-expanded="false" aria-label="Cara amaran harga dikira" title="Cara amaran harga dikira"><span aria-hidden="true">i</span></button>`;
  }
  let kotak = null,
    butang = null;
  function tutup() {
    if (kotak) kotak.remove();
    if (butang) butang.setAttribute('aria-expanded', 'false');
    kotak = null;
    butang = null;
  }
  function buka(b) {
    tutup();
    butang = b;
    b.setAttribute('aria-expanded', 'true');
    kotak = document.createElement('div');
    kotak.className = 'na-kotak';
    kotak.setAttribute('role', 'dialog');
    kotak.setAttribute('aria-label', 'Cara amaran harga dikira');
    kotak.innerHTML = `<button type="button" class="na-tutup" aria-label="Tutup">×</button>${NOTA}`;
    document.body.append(kotak);
    // Kedudukan: di atas butang jika muat, jika tidak di bawah; kekal dalam viewport.
    const r = b.getBoundingClientRect();
    const W = window.innerWidth,
      H = window.innerHeight;
    const w = Math.min(380, W - 16);
    kotak.style.width = w + 'px';
    const h = kotak.offsetHeight;
    let left = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), W - w - 8);
    let top = r.top - h - 8;
    if (top < 8) top = Math.min(r.bottom + 8, H - h - 8);
    kotak.style.left = left + 'px';
    kotak.style.top = Math.max(8, top) + 'px';
    kotak.querySelector('.na-tutup').focus();
  }
  document.addEventListener('click', (ev) => {
    const t = ev.target;
    const b = t.closest && t.closest('[data-nota-ambang]');
    if (b) {
      ev.preventDefault();
      ev.stopPropagation();
      if (butang === b) tutup();
      else buka(b);
      return;
    }
    if (kotak && (t.closest('.na-tutup') || !kotak.contains(t))) {
      const b0 = butang;
      tutup();
      if (t.closest('.na-tutup') && b0) b0.focus();
    }
  });
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && kotak) {
      const b0 = butang;
      tutup();
      if (b0) b0.focus();
    }
  });
  window.addEventListener('resize', tutup);
  document.addEventListener('scroll', tutup, true);

  // B) Jadual ambang bagi satu rekod. r = baris /api/harga: {harga, hargaSebelum, pctMinggu, rmMinggu, mean, sd,
  // lantai, siling, z, asas, perubahan:{nilai, unit}, peringkat, negeri, amaranPo?}.
  const PR = { LADANG: 'Ladang', BORONG: 'Borong', RUNCIT: 'Runcit' };
  function butiranHTML(r, opsi = {}) {
    if (!r) return '';
    const baris = [];
    // 1. perubahan mingguan
    const ap = r.perubahan;
    if (ap && fin(Number(ap.nilai)) && Number(ap.nilai) > 0) {
      const a = Number(ap.nilai);
      const rmUnit = ap.unit === 'RM';
      const d = rmUnit ? r.rmMinggu : r.pctMinggu;
      const amb = rmUnit
        ? `RM ${a.toFixed(2)} (merah ≥ RM ${(2 * a).toFixed(2)})`
        : `${a}% (merah ≥ ${2 * a}%)`;
      let st = null,
        nilai = '—';
      if (fin(d)) {
        const ab = Math.abs(d);
        st = ab >= 2 * a ? 'merah' : ab >= a ? 'kuning' : 'hijau';
        nilai =
          (d > 0 ? '▲ +' : d < 0 ? '▼ ' : '') +
          (rmUnit ? 'RM ' + d.toFixed(2) : d.toFixed(1) + '%');
      }
      baris.push(['Perubahan minggu ke minggu', amb, nilai, st]);
    } else baris.push(['Perubahan minggu ke minggu', 'tiada ambang', '—', null]);
    // 2. sisihan piawai
    if (fin(r.mean) && fin(r.sd) && r.sd > 0) {
      const z = fin(r.z) ? r.z : fin(r.harga) ? (r.harga - r.mean) / r.sd : null;
      const st = fin(z)
        ? Math.abs(z) >= Z_MERAH
          ? 'merah'
          : Math.abs(z) >= Z_KUNING
            ? 'kuning'
            : 'hijau'
        : null;
      baris.push([
        `Purata ± σ${r.asas ? ' (asas ' + esc(r.asas) + ')' : ''}`,
        `${rm(r.mean)} ± ${rm(r.sd)}<br><small>kuning jika di luar ${rm(r.mean - r.sd)}–${rm(r.mean + r.sd)}; merah jika di luar ${rm(r.mean - 2 * r.sd)}–${rm(r.mean + 2 * r.sd)}</small>`,
        fin(z) ? `z = ${z < 0 ? '−' : ''}${Math.abs(z).toFixed(1)}σ` : '—',
        st,
      ]);
    } else baris.push(['Purata ± σ', 'σ tidak sah / tiada (dilangkau)', '—', null]);
    // 3. lantai / siling
    if (fin(r.lantai) || fin(r.siling)) {
      let st = null,
        nilai = rm(r.harga);
      if (fin(r.harga)) {
        if (fin(r.siling) && r.harga >= r.siling) {
          st = 'merah';
          nilai += ' ▲ melepasi siling';
        } else if (fin(r.lantai) && r.harga <= r.lantai) {
          st = 'merah';
          nilai += ' ▼ di bawah lantai';
        } else st = 'hijau';
      }
      const cangg =
        fin(r.mean) &&
        ((fin(r.siling) && r.siling < r.mean) || (fin(r.lantai) && r.lantai > r.mean))
          ? '<br><small class="na-amaran">Ambang dasar bercanggah dengan purata (siling di bawah purata atau lantai di atas purata)</small>'
          : '';
      baris.push(['Lantai / siling dasar', `${rm(r.lantai)} / ${rm(r.siling)}${cangg}`, nilai, st]);
    } else baris.push(['Lantai / siling dasar', 'tiada', '—', null]);
    const kep = [PR[r.peringkat] || r.peringkat, r.negeri].filter(Boolean).map(esc).join(', ');
    const notaPo = r.amaranPo
      ? '<div class="na-kecil">Status PO dikira daripada status daerah dalam liputan PO; nilai di atas ialah ambang negeri bagi harga purata PO.</div>'
      : '';
    const harga = fin(r.harga)
      ? `<div class="na-kecil">Harga minggu ini ${rm(r.harga)}${fin(r.hargaSebelum) ? ' · minggu sebelum ' + rm(r.hargaSebelum) : ''}</div>`
      : '';
    return `<details class="na-butiran"${opsi.buka ? ' open' : ''}${opsi.attr || ''}><summary>Lihat ambang</summary><table><thead><tr><th>Ambang${kep ? ' (' + kep + ')' : ''}</th><th>Nilai ambang</th><th>Minggu ini</th></tr></thead><tbody>${baris
      .map(
        ([a, b, c, st]) => `<tr><td>${a}</td><td>${b}</td><td>${st ? titik(st) : ''}${c}</td></tr>`,
      )
      .join('')}</tbody></table>${harga}${notaPo}</details>`;
  }
  root.NotaAmbang = { legendHTML, butiranHTML, tutup, NOTA };
  // Isi slot statik (legenda Pemantauan dalam index.html)
  const isiSlot = () =>
    document.querySelectorAll('[data-nota-ambang-slot]').forEach((s) => {
      if (!s.firstChild) s.innerHTML = legendHTML();
    });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', isiSlot);
  else isiSlot();
})(typeof globalThis !== 'undefined' ? globalThis : window);
