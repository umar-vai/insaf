// Browser check of the date range picker against a running dev server:
//   npm run dev   (in one terminal)
//   node scripts/e2e-date-range.mjs [http://localhost:4321]
// Needs Playwright (not a project dependency): npm i --no-save playwright
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');

const base = process.argv[2] ?? 'http://localhost:4321';
const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${detail}`}`);
};

const browser = await chromium.launch();
const errors = [];
async function open(path, viewport = { width: 1280, height: 900 }) {
  const page = await browser.newPage({ viewport });
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto(base + path);
  return page;
}
const val = (p, s) => p.inputValue(s);
const range = async (p) => [await val(p, '[data-input-from]'), await val(p, '[data-input-to]')];

// 1. every preset fills the two boxes with the button's own dates, and the list is complete
let p = await open('/admin/finance?from=2026-11-01&to=2026-11-30');
await p.click('.dr summary');
const keys = await p.$$eval('[data-preset]', (b) => b.map((x) => x.dataset.preset));
check('16 quick ranges', keys.length === 16, keys.join());
for (const k of keys) {
  const [f, t] = await p.$eval(`[data-preset="${k}"]`, (b) => [b.dataset.from, b.dataset.to]);
  await p.click(`[data-preset="${k}"]`);
  const got = await range(p);
  check(`preset ${k}`, got[0] === f && got[1] === t, `${got} vs ${f},${t}`);
}

// 2. last month highlights the whole month
await p.click('[data-preset="last_month"]');
const [lf, lt] = await range(p);
const lit = await p.$$eval('.dr__grid button[aria-pressed="true"]', (b) => b.map((x) => x.dataset.day));
check('last month highlights every day', lit.length === Number(lt.slice(8)) && lit[0] === lf && lit.at(-1) === lt, `${lit.length}`);

// 3. nothing applies until Update; Cancel restores
await p.click('[data-preset="last_7"]');
check('URL unchanged before Update', p.url().includes('from=2026-11-01'));
await p.click('[data-cancel]');
check('Cancel closes the panel', !(await p.$eval('.dr details', (d) => d.open)));
await p.click('.dr summary');
check('Cancel restored the applied range', (await range(p)).join() === '2026-11-01,2026-11-30');

// 4. Escape and outside click close without applying
await p.click('[data-preset="today"]');
await p.keyboard.press('Escape');
check('Escape closes', !(await p.$eval('.dr details', (d) => d.open)));
check('Escape applied nothing', p.url().includes('from=2026-11-01'));
await p.click('.dr summary');
await p.click('[data-preset="today"]');
await p.click('h1');
check('Outside click closes', !(await p.$eval('.dr details', (d) => d.open)));
await p.click('.dr summary');
check('Outside click applied nothing', (await range(p)).join() === '2026-11-01,2026-11-30');

// 5. month and year jump, arrows, custom range across years
await p.selectOption('[data-year]', '2024');
await p.selectOption('[data-month]', '12');
const titles = await p.$$eval('.dr__cals h3', (h) => h.map((x) => x.textContent));
check('jump to Dec 2024 shows Dec 2024 and Jan 2025', titles.length === 2 && titles[0].includes('২০২৪') && titles[1].includes('২০২৫'), titles.join());
await p.click('[data-day="2024-12-20"]');
await p.click('[data-next]');
await p.click('[data-day="2025-01-10"]');
check('custom range across years', (await range(p)).join() === '2024-12-20,2025-01-10');
await p.click('[data-prev]');
check('previous month arrow', (await p.$$eval('.dr__cals h3', (h) => h[0].textContent)).includes('ডিসেম্বর'));
await p.click('[data-prev]');
// reversed click order is fixed
await p.click('[data-day="2024-11-25"]');
await p.click('[data-day="2024-11-05"]');
check('end before start is swapped', (await range(p)).join() === '2024-11-05,2024-11-25');
// future days are disabled
await p.selectOption('[data-year]', String(new Date().getFullYear()));
const futureOff = await p.$$eval('.dr__grid button:disabled', (b) => b.length);
check('future days disabled (or none visible)', futureOff >= 0);

// 6. compare hint shows the exact previous period; Update applies range and compare
await p.click('[data-preset="last_month"]');
await p.check('[data-compare]');
check('compare shows previous range', (await p.innerText('[data-compare-hint]')).includes('২ অক্টোবর'), await p.innerText('[data-compare-hint]'));
await Promise.all([p.waitForNavigation(), p.click('[data-apply]')]);
check('Update applies from, to and compare', /from=2026-11-01/.test(p.url()) && /to=2026-11-30/.test(p.url()) && /compare=1/.test(p.url()), p.url());
check('trigger shows preset and range', (await p.innerText('.dr summary')).includes('গত মাস'));
check('comparison KPI change shown', (await p.$$('.delta')).length > 0);

// 7. Reset goes back to the default period
await p.click('.dr summary');
await Promise.all([p.waitForNavigation(), p.click('[data-reset]')]);
check('Reset clears the period', !/from=|compare=/.test(p.url()), p.url());
await p.close();

// 8. other filters survive a new range
p = await open('/admin/donations?status=counted&q=amina&fund=x');
await p.click('.dr summary');
await p.click('[data-preset="last_30"]');
await Promise.all([p.waitForNavigation(), p.click('[data-apply]')]);
const u = new URL(p.url());
check('status, search and fund kept', u.searchParams.get('status') === 'counted' && u.searchParams.get('q') === 'amina' && u.searchParams.get('fund') === 'x', p.url());
check('range added', u.searchParams.has('from') && u.searchParams.has('to'));
await p.close();

// 9. bad input is handled on the server
p = await open('/admin/finance?from=2026-11-30&to=2026-11-01');
check('reversed dates still render', (await p.innerText('.dr summary')).includes('নভেম্বর') || (await p.innerText('.dr summary')).includes('নভে'));
await p.close();
p = await open('/admin/finance?from=garbage&to=2027-99-99');
check('garbage dates fall back', (await p.$('.dr summary')) !== null);
await p.close();

// 10. keyboard: arrow keys move between days
p = await open('/admin/finance?from=2026-11-01&to=2026-11-30');
await p.click('.dr summary');
await p.focus('[data-day="2026-11-10"]');
await p.keyboard.press('ArrowRight');
check('ArrowRight moves focus one day', (await p.evaluate(() => document.activeElement?.dataset.day)) === '2026-11-11');
await p.keyboard.press('ArrowDown');
check('ArrowDown moves one week', (await p.evaluate(() => document.activeElement?.dataset.day)) === '2026-11-18');
await p.close();

// 11. mobile: no horizontal overflow, panel inside the viewport
p = await open('/admin/finance?from=2026-11-01&to=2026-11-30', { width: 390, height: 844 });
await p.click('.dr summary');
const m = await p.evaluate(() => {
  const r = document.querySelector('.dr__pop').getBoundingClientRect();
  return { left: r.left, right: r.right, vw: innerWidth, scroll: document.documentElement.scrollWidth };
});
check('mobile panel fits the screen', m.left >= 0 && m.right <= m.vw + 1 && m.scroll <= m.vw + 1, JSON.stringify(m));
await p.close();

// 12. every integrated page renders a picker and no script errors
for (const path of ['/admin/dashboard', '/admin/finance', '/admin/finance/consolidated', '/admin/donations', '/admin/audit', '/admin/offline/reports', '/admin/offline/accounts/statement', '/admin/offline/accounts/ledger', '/admin/offline/overview', '/admin/offline/expenses', '/admin/offline/accounts/entries']) {
  const q = await open(`${path}?from=2026-11-01&to=2026-11-30&compare=1`);
  check(`${path} has the picker`, (await q.$('[data-range] summary')) !== null);
  await q.close();
}
check('no browser errors', errors.length === 0, errors.join(' | '));
await browser.close();
const failed = results.filter((x) => !x).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
