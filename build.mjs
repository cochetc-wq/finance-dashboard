import { build } from 'esbuild'; import fs from 'node:fs'; import { createHash } from 'node:crypto';
const r = await build({ entryPoints: ['src/app.js'], bundle: true, minify: true, format: 'esm', platform: 'browser', target: 'es2022', write: false, legalComments: 'inline', logLevel: 'error' });
const js = r.outputFiles[0].text.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');
const demo = fs.readdirSync('demo-statements').sort().map(name => ({ name, b64: fs.readFileSync('demo-statements/' + name).toString('base64') }));
const html = fs.readFileSync('src/index.html', 'utf8').replace('/*DEMO*/', () => JSON.stringify(demo)).replace('/*APP*/', () => js);
fs.writeFileSync('finance-dashboard.html', html); 
// the same app for a web address: installable on an iPad and usable offline
fs.mkdirSync('docs', { recursive: true });
fs.writeFileSync('docs/index.html', html.replace('<style>', () => '<link rel="manifest" href="manifest.webmanifest"><link rel="apple-touch-icon" href="icon-180.png"><meta name="apple-mobile-web-app-title" content="Finances"><meta name="robots" content="noindex">\n<style>'));
fs.writeFileSync('docs/manifest.webmanifest', JSON.stringify({ name: 'Mes finances', short_name: 'Finances', lang: 'fr', start_url: './', scope: './', display: 'standalone', background_color: '#f4f5f3', theme_color: '#f4f5f3', icons: [180, 512].map(n => ({ src: `icon-${n}.png`, sizes: `${n}x${n}`, type: 'image/png' })) }));
fs.writeFileSync('docs/sw.js', `const C = 'money-${createHash('sha256').update(html).digest('hex').slice(0, 12)}', F = ['./', 'manifest.webmanifest', 'icon-180.png'];
addEventListener('install', e => { skipWaiting(); e.waitUntil(caches.open(C).then(c => c.addAll(F))); });
addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x.startsWith('money-') && x !== C).map(x => caches.delete(x)))).then(() => clients.claim())));
addEventListener('fetch', e => { if (e.request.method === 'GET' && new URL(e.request.url).origin === location.origin) e.respondWith(fetch(e.request).then(r => { if (r.ok) { const k = r.clone(); e.waitUntil(caches.open(C).then(c => c.put(e.request, k))); } return r; }).catch(() => caches.match(e.request, { ignoreSearch: true }))); });
`);
fs.writeFileSync('docs/.nojekyll', '');
console.log('finance-dashboard.html', (html.length / 1e6).toFixed(1), 'MB');
