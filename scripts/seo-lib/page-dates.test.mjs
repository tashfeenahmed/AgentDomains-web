import assert from 'node:assert/strict';
import test from 'node:test';
import { SHARED_PAGES, updateLedger } from './page-dates.mjs';

const page = (title, body, { nav = 'Menu', cta = 'Sign up' } = {}) =>
  `<html><head><title>${title}</title></head><body><nav>${nav}</nav><main><h1>${title}</h1><p>${body}</p><a href="/x">${cta}</a><script>var a=1</script></main><footer>2026</footer></body></html>`;
const site = opts => Array.from({ length: SHARED_PAGES + 2 }, (_, i) => [`/p${i}`, page(`Page ${i}`, `Words of page ${i}`, opts)]);
const first = updateLedger({}, site(), '2026-01-01');

test('a build with no new words keeps every date', () => {
  const next = updateLedger(first, site(), '2026-02-02');
  assert.deepEqual(next, first);
});

test('only the page whose words changed gets the new date', () => {
  const pages = site();
  pages[3][1] = page('Page 3', 'Different words');
  const next = updateLedger(first, pages, '2026-02-02');
  assert.deepEqual(Object.keys(next).filter(p => next[p].date === '2026-02-02'), ['/p3']);
});

test('a page that only lost its own words counts as changed', () => {
  const pages = site();
  pages[4][1] = pages[4][1].replace('<p>Words of page 4</p>', '');
  assert.equal(updateLedger(first, pages, '2026-02-02')['/p4'].date, '2026-02-02');
});

test('a new menu, button or script on every page changes no date', () => {
  const pages = site({ nav: 'New menu', cta: 'Start free' }).map(([p, html]) => [p, html.replace('var a=1', 'var a=2')]);
  const next = updateLedger(first, pages, '2026-02-02');
  assert.ok(Object.values(next).every(entry => entry.date === '2026-01-01'));
});

test('a new page gets the day it was added, a removed page is forgotten', () => {
  const pages = [...site().slice(1), ['/new', page('New', 'New words')]];
  const next = updateLedger(first, pages, '2026-02-02');
  assert.equal(next['/new'].date, '2026-02-02');
  assert.equal(next['/p0'], undefined);
  assert.equal(next['/p5'].date, '2026-01-01');
});
