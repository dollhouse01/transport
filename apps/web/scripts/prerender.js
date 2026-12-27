// Writes finished HTML for the public pages, so search engines and slow phones get the words first.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, render, STATIC_PATHS } from '../.prerender/prerender.js';

const site = (process.env.VITE_SITE_URL ?? '').replace(/\/+$/, '');
const text = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const shell = readFileSync('dist/index.html', 'utf8');

// Every other address gets this one, without another page's words in it.
writeFileSync('dist/app.html', shell.replace('<!--head-->', '<meta name="robots" content="noindex" />'));
for (const path of STATIC_PATHS) {
  const [title, about] = describe(path);
  const head = `<meta property="og:title" content="${text(title)}" /><meta property="og:description" content="${text(about)}" /><meta property="og:type" content="website" />${site ? `<link rel="canonical" href="${site}${path}" />` : ''}`;
  const html = shell
    .replace(/<title>.*?<\/title>/, () => `<title>${text(title)}</title>`)
    .replace(/(<meta name="description" content=").*?"/, (_, a) => `${a}${text(about)}"`)
    .replace('<!--head-->', () => head)
    .replace('<!--app-->', () => render(path));
  const file = path === '/' ? 'dist/index.html' : join('dist', `${path}.html`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, html);
}
if (site) {
  writeFileSync('dist/sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${STATIC_PATHS.map((p) => `<url><loc>${site}${p}</loc></url>`).join('')}</urlset>`);
  writeFileSync('dist/robots.txt', `User-agent: *\nAllow: /\nSitemap: ${site}/sitemap.xml\n`);
}
rmSync('.prerender', { recursive: true });
console.log(`Wrote ${STATIC_PATHS.length} pages`);
