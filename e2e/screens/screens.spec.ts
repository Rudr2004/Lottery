import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type APIRequestContext, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { isoAt, passwordFor, selectDraw } from '../support';

/**
 * `pnpm screenshots [before|after]`: every screen, as admin and as seller, in Spanish, at
 * 1366×768 (branch PC) and 768×1024 (tablet), full page, into docs/screenshots/<set>/. Each
 * capture also fails if the page scrolls horizontally at that width.
 * Runs against its own reset database (lottery_e2e), like `pnpm e2e`. Not part of `pnpm e2e`.
 *
 * The data is built through the API first: a draw on sale for 90 minutes with sales near the
 * limits, one closing in 9 minutes (amber countdown), one with results, winners and a payment,
 * and a draft. A draw closing in under 2 minutes (red countdown) is created right before each
 * sale-screen capture.
 */

test.describe.configure({ mode: 'serial' });

const OUT = process.env.SCREENSHOTS_DIR ?? path.resolve(__dirname, '../../docs/screenshots/after');
const VIEWPORTS = [
  { name: 'desktop', width: 1366, height: 768 },
  { name: 'tablet', width: 768, height: 1024 },
] as const;

const PAYOUTS = {
  single: { first: '60', second: '8', third: '4' },
  pair: { firstSecond: '1000', firstThird: '1000', secondThird: '100' },
  triple: { all: '20000', twoOfThree: '100', twoOfThreeEnabled: true },
};

interface Data {
  lotteries: Map<string, string>;
  onSale: string;
  soon: string;
  results: string;
  draft: string;
  /** On the results draw: A's ticket (paid by B), B's two winners (paid one per viewport), a loser. */
  ticketA: string;
  winnersB: string[];
  loser: string;
}
const data: Data = { lotteries: new Map(), onSale: '', soon: '', results: '', draft: '', ticketA: '', winnersB: [], loser: '' };

async function apiLogin(browser: Browser, username: string): Promise<BrowserContext> {
  const context = await browser.newContext();
  await context.addInitScript(() => {
    window.print = () => undefined; // the print dialog would block; the layout is not what is shown here
  });
  const res = await context.request.post('/api/auth/login', { data: { username, password: passwordFor(username) } });
  expect(res.ok(), await res.text()).toBe(true);
  // Every screen in Spanish, whatever a previous run left.
  expect((await context.request.put('/api/me/language', { data: { language: 'es' } })).ok()).toBe(true);
  return context;
}

async function createDraw(api: APIRequestContext, lottery: string, openMs: number, cutoffMs: number, open = true): Promise<string> {
  const now = Date.parse((await api.get('/api/me')).headers()['date']!);
  const res = await api.post('/api/draws', {
    data: {
      lotteryId: data.lotteries.get(lottery),
      openAt: isoAt(now, openMs),
      cutoffAt: isoAt(now, cutoffMs),
      drawAt: isoAt(now, cutoffMs + 600_000),
      payouts: PAYOUTS,
      defaultLimits: { SINGLE: '2000', PAIR: '2000', TRIPLE: '2000' },
      totalLimit: '5000000',
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  const id = ((await res.json()) as { draw: { id: string } }).draw.id;
  if (open) expect((await api.post(`/api/draws/${id}/open`)).ok()).toBe(true);
  return id;
}

async function sell(api: APIRequestContext, drawId: string, lines: [number[], number][]): Promise<string> {
  const res = await api.post('/api/tickets', {
    data: {
      drawId,
      idempotencyKey: crypto.randomUUID(),
      lines: lines.map(([numbers, pesos]) => ({ betType: ['SINGLE', 'PAIR', 'TRIPLE'][numbers.length - 1], numbers, stake: String(pesos * 100) })),
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  return ((await res.json()) as { ticket: { code: string } }).ticket.code;
}

async function shot(page: Page, viewport: string, name: string): Promise<void> {
  await page.waitForLoadState('networkidle');
  await expect(page.getByText('Cargando…')).toHaveCount(0);
  // No horizontal scroll at this width.
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, `${viewport}-${name} scrolls horizontally by ${overflow}px`).toBeLessThanOrEqual(0);
  await page.screenshot({ path: path.join(OUT, `${viewport}-${name}.png`), fullPage: true });
}

let admin: BrowserContext;
let sellerA: BrowserContext;
let sellerB: BrowserContext;

test.beforeAll(async ({ browser }) => {
  mkdirSync(OUT, { recursive: true });
  admin = await apiLogin(browser, 'admin');
  sellerA = await apiLogin(browser, 'vendedor.a');
  sellerB = await apiLogin(browser, 'vendedor.b');
  const api = admin.request;
  for (const name of ['Lotería Mañana', 'Lotería Tarde', 'Lotería Noche']) await api.post('/api/lotteries', { data: { name } });
  const { lotteries } = (await (await api.get('/api/lotteries')).json()) as { lotteries: { id: string; name: string }[] };
  for (const l of lotteries) data.lotteries.set(l.name, l.id);

  data.onSale = await createDraw(api, 'Lotería Tarde', -600_000, 90 * 60_000);
  data.soon = await createDraw(api, 'Lotería Mañana', -600_000, 9 * 60_000);
  data.results = await createDraw(api, 'Lotería Noche', -600_000, 12_000);
  data.draft = await createDraw(api, 'Lotería Mañana', 3_600_000, 5 * 3_600_000, false);

  // Usage near the limits (RD$20 per number): 07 at 90 %, 12 at 100 %, 25 at 25 %.
  await sell(sellerA.request, data.onSale, [[[7], 18], [[12, 34], 5], [[25], 5]]);
  await sell(sellerB.request, data.onSale, [[[12], 20], [[3, 6, 9], 2]]);

  data.ticketA = await sell(sellerA.request, data.results, [[[7], 10], [[12, 34], 5]]);
  data.winnersB = [await sell(sellerB.request, data.results, [[[7], 2]]), await sell(sellerB.request, data.results, [[[12], 1]])];
  data.loser = await sell(sellerB.request, data.results, [[[50], 3]]);

  // Results once the short draw's cut-off has passed (server clock), then B pays A's ticket.
  await expect
    .poll(async () => (await api.put(`/api/draws/${data.results}/results`, { data: { results: [7, 12, 34] } })).status(), { timeout: 30_000, intervals: [1_000] })
    .toBe(200);
  expect((await sellerB.request.post(`/api/tickets/${data.ticketA}/pay`)).ok()).toBe(true);
});

test.afterAll(async () => {
  await admin?.close();
  await sellerA?.close();
  await sellerB?.close();
});

for (const vp of VIEWPORTS) {
  test(`login, admin and seller screens at ${vp.width}×${vp.height}`, async ({ browser }) => {
    test.setTimeout(300_000);
    const size = { width: vp.width, height: vp.height };

    // Login (no session).
    const anon = await browser.newContext({ viewport: size });
    const login = await anon.newPage();
    await login.goto('/#/login');
    await expect(login.locator('input[name=username]')).toBeVisible();
    await shot(login, vp.name, 'login');
    await anon.close();

    // Admin.
    const a = await admin.newPage();
    await a.setViewportSize(size);
    const adminScreens: [string, string][] = [
      ['admin-draws', '/admin/draws'],
      ['admin-draw-new', '/admin/draws/new'],
      ['admin-draw-open', `/admin/draws/${data.onSale}`],
      ['admin-draw-open-limits', `/admin/draws/${data.onSale}/limits`],
      ['admin-draw-open-results', `/admin/draws/${data.onSale}/results`],
      ['admin-draw-open-report', `/admin/draws/${data.onSale}/report`],
      ['admin-draw-draft', `/admin/draws/${data.draft}`],
      ['admin-draw-draft-edit', `/admin/draws/${data.draft}/edit`],
      ['admin-draw-results', `/admin/draws/${data.results}`],
      ['admin-draw-results-results', `/admin/draws/${data.results}/results`],
      ['admin-draw-results-winners', `/admin/draws/${data.results}/winners`],
      ['admin-draw-results-report', `/admin/draws/${data.results}/report`],
      ['admin-report', '/admin/report'],
      ['admin-ticket-lookup', '/admin/tickets'],
      ['admin-ticket', `/tickets/${data.ticketA}`],
      ['admin-lotteries', '/admin/lotteries'],
      ['admin-branches', '/admin/branches'],
      ['admin-sellers', '/admin/sellers'],
    ];
    for (const [name, route] of adminScreens) {
      await a.goto(`/#${route}`);
      await expect(a.getByTestId('who')).toBeVisible();
      await shot(a, vp.name, name);
    }
    // Draws list, empty state: a day without draws.
    await a.goto('/#/admin/draws');
    await a.locator('input[type=date]').fill('2030-01-15');
    await shot(a, vp.name, 'admin-draws-empty');
    await a.close();

    // Seller A: the sale screen with three draws on sale (normal, amber, red countdowns).
    await createDraw(admin.request, 'Lotería Noche', -60_000, 100_000);
    const s = await sellerA.newPage();
    await s.setViewportSize(size);
    await s.goto('/#/sell');
    await expect(s.locator('.draw-picker')).toContainText('Lotería Tarde');
    await selectDraw(s, 'Lotería Tarde');
    await shot(s, vp.name, 'seller-sell-empty');
    for (const [numbers, pesos] of [['7', '5'], ['45', '10'], ['12 34', '5'], ['1 2 3', '2']] as const) {
      await s.locator('input[name=numbers]').fill(numbers);
      await s.locator('input[name=stake]').fill(pesos);
      await s.locator('input[name=stake]').press('Enter');
    }
    await shot(s, vp.name, 'seller-sell-lines');
    await s.locator('section.sell button.primary').click(); // 07 RD$5: only RD$2 left
    await expect(s.getByTestId('line-0')).toContainText('Disponible: RD$2');
    await shot(s, vp.name, 'seller-sell-refused');
    await s.getByTestId('line-0').getByRole('button').click();
    await s.locator('section.sell button.primary').click();
    await expect(s).toHaveURL(/#\/tickets\/[0-9A-Z]{10}$/);
    await expect(s.getByTestId('ticket-code')).toBeVisible();
    await shot(s, vp.name, 'seller-ticket-after-sale');

    await s.goto('/#/my-sales');
    await shot(s, vp.name, 'seller-my-sales');

    // Pay: empty, then each kind of result.
    await s.goto('/#/pay');
    await shot(s, vp.name, 'seller-pay');
    const lookup = async (code: string, name: string) => {
      await s.locator('input[name=code]').fill(code);
      await s.locator('input[name=code]').press('Enter');
      await expect(s.locator('section [data-testid=pay-result]')).toBeVisible();
      await shot(s, vp.name, name);
    };
    const winner = vp.name === 'desktop' ? data.winnersB[0]! : data.winnersB[1]!;
    await lookup(winner, 'seller-pay-winner');
    await s.getByRole('button', { name: /^Pagar RD\$/ }).click();
    await expect(s.getByRole('status')).toContainText('Premio pagado');
    await shot(s, vp.name, 'seller-pay-done');
    await lookup(data.ticketA, 'seller-pay-already-paid');
    await lookup(data.loser, 'seller-pay-no-prize');
    await lookup('ZZZZZZZZZZ', 'seller-pay-not-found');
    await s.close();
  });
}
