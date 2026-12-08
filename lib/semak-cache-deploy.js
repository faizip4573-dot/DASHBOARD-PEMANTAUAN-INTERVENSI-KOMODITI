'use strict';
// Build Command Vercel (vercel.json). Gagalkan build jika cache data wajib tiada dalam api/_data.
// Cache hanya dibina oleh GitHub Actions (.github/workflows/vercel-deploy.yml). Deploy dari komputer
// (`vercel deploy --prod`) tanpa cache akan gagal di sini, jadi ia tidak menggantikan produksi yang baik.
const fs = require('node:fs');
const path = require('node:path');

const DIR = path.join(__dirname, '..', 'api', '_data');
const WAJIB = ['harga-ringkas.json', 'harga-meta.json', 'cuaca-terkini.json'];

const tiada = WAJIB.filter((f) => {
  try {
    return fs.statSync(path.join(DIR, f)).size === 0;
  } catch {
    return true;
  }
});

if (tiada.length) {
  console.error('Cache data wajib tiada dalam api/_data: ' + tiada.join(', '));
  console.error('Deploy dibatalkan supaya produksi kekal pada versi terakhir yang baik.');
  console.error(
    'Deploy melalui GitHub Actions: tab Actions > "Deploy Vercel (data + dashboard)" > Run workflow.',
  );
  process.exit(1);
}
console.log('Cache data wajib ada: ' + WAJIB.join(', '));

// Kod: tolak penanda konflik git (merge yang belum diselesaikan) dan ralat sintaks skrip pelayar.
const vm = require('node:vm');
const ROOT = path.join(__dirname, '..');
const RE_KONFLIK = /^(<<<<<<<|>>>>>>>)( |$)/m;
const senarai = (dir, ext) => {
  const out = [];
  const jalan = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) {
        if (e.name !== '_data') jalan(p);
      } else if (ext.test(e.name)) out.push(p);
    }
  };
  if (fs.existsSync(dir)) jalan(dir);
  return out;
};
const fail = [
  path.join(ROOT, 'index.html'),
  ...senarai(path.join(ROOT, 'src'), /\.(js|css|html)$/),
  ...senarai(path.join(ROOT, 'lib'), /\.js$/),
  ...senarai(path.join(ROOT, 'api'), /\.js$/),
];
const masalah = [];
for (const f of fail) {
  const isi = fs.readFileSync(f, 'utf8');
  const rel = path.relative(ROOT, f).split(path.sep).join('/');
  if (RE_KONFLIK.test(isi)) masalah.push(rel + ': penanda konflik git');
  else if (/^src\/(js|data)\/.*\.js$/.test(rel)) {
    try {
      new vm.Script(isi, { filename: rel });
    } catch (e) {
      masalah.push(rel + ': ' + e.message);
    }
  }
}
if (masalah.length) {
  console.error('Kod rosak, deploy dibatalkan:\n  ' + masalah.join('\n  '));
  process.exit(1);
}
console.log('Kod disemak: ' + fail.length + ' fail, tiada penanda konflik atau ralat sintaks.');
