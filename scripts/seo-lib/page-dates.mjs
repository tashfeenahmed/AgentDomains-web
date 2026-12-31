// When did the words of a page last change?
//
// One build date on every page tells a search engine nothing, and it then stops
// trusting the dates. So each page keeps its date until its own words change.
// The ledger holds, for every page, that date and a short code for each block of
// text in <main>. A block that is on many pages (a button, a sign-up line) is site
// furniture: a new wording there does not make the page new. Menus, footers,
// scripts and styles are outside the comparison.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const LEDGER = path.join(path.dirname(fileURLToPath(import.meta.url)), 'page-dates.json');

/** Text on this many pages or more belongs to the site, not to one page. */
export const SHARED_PAGES = 8;

const BLOCK = /<\/?(?:address|article|aside|blockquote|br|button|caption|dd|details|div|dl|dt|figcaption|figure|footer|form|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|summary|table|tbody|td|tfoot|th|thead|tr|ul)\b[^>]*>/gi;

const code = text => crypto.createHash('sha256').update(text).digest('base64url').slice(0, 6);

/** One short code for the title and for each block of text in <main>, without repeats. */
export function textBlocks(html) {
  const main = html.match(/<main\b[\s\S]*<\/main>/i)?.[0] ?? html.match(/<body\b[\s\S]*<\/body>/i)?.[0] ?? html;
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '';
  const blocks = main
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|svg|noscript)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(BLOCK, '\n')
    .replace(/<[^>]+>/g, ' ')
    .split('\n')
    .map(block => block.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  return [...new Set([`title: ${title.trim()}`, ...blocks].map(code))];
}

function pagesPerBlock(ledger) {
  const count = new Map();
  for (const { blocks } of Object.values(ledger)) for (const block of blocks) count.set(block, (count.get(block) ?? 0) + 1);
  return count;
}

/**
 * The ledger after a build. `pages` is a list of [path, html]. A page that is new,
 * or that gained or lost words of its own, gets `today`; every other page keeps its date.
 */
export function updateLedger(old, pages, today) {
  const next = {};
  for (const [page, html] of [...pages].sort(([a], [b]) => (a < b ? -1 : 1))) next[page] = { date: today, blocks: textBlocks(html) };
  const before = pagesPerBlock(old);
  const after = pagesPerBlock(next);
  for (const [page, entry] of Object.entries(next)) {
    const known = old[page];
    if (!known) continue;
    const was = new Set(known.blocks);
    const is = new Set(entry.blocks);
    const gained = entry.blocks.some(block => !was.has(block) && after.get(block) < SHARED_PAGES);
    const lost = known.blocks.some(block => !is.has(block) && before.get(block) < SHARED_PAGES);
    if (!gained && !lost) entry.date = known.date;
  }
  return next;
}

/** One page a line, so that a change is easy to read in git. */
export function ledgerJson(ledger) {
  return `{\n${Object.entries(ledger).map(([page, entry]) => `  ${JSON.stringify(page)}: ${JSON.stringify(entry)}`).join(',\n')}\n}\n`;
}

export function readLedger(file = LEDGER) {
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
}

export function htmlPath(publicDir, page) {
  return path.join(publicDir, page.replace(/^\/+/, ''), 'index.html');
}
