import fs from 'node:fs';
import path from 'node:path';
import { SITE } from './layout.mjs';

function xmlEsc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** `dates` is the ledger of page-dates.mjs. Returns the newest date in the file. */
export function writeUrlSet(publicDir, filename, entries, dates) {
  const body = entries
    .map((e) => {
      const loc = e.path === '/' ? `${SITE}/` : `${SITE}${e.path}`;
      return `  <url>
    <loc>${xmlEsc(loc)}</loc>
    <lastmod>${dates[e.path].date}</lastmod>
    <changefreq>${e.changefreq || 'monthly'}</changefreq>
    <priority>${e.priority || '0.7'}</priority>
  </url>`;
    })
    .join('\n');
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${body}
</urlset>
`;
  fs.writeFileSync(path.join(publicDir, filename), xml, 'utf8');
  return entries.map((e) => dates[e.path].date).sort().at(-1);
}

/** `files` maps each sitemap file to the newest date in it. */
export function writeSitemapIndex(publicDir, files) {
  const body = Object.entries(files)
    .map(
      ([f, lastmod]) => `  <sitemap>
    <loc>${xmlEsc(`${SITE}/${f}`)}</loc>
    <lastmod>${lastmod}</lastmod>
  </sitemap>`
    )
    .join('\n');
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${body}
</sitemapindex>
`;
  fs.writeFileSync(path.join(publicDir, 'sitemap.xml'), xml, 'utf8');
}
