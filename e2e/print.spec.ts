import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { BitArray, Code128Reader } from '@zxing/library';
import { isoAt, passwordFor, selectDraw, serverNow } from './support';

/**
 * Phase 6: the 80 mm ticket. The browser's print dialog is replaced by a counter
 * (`window.__prints`); returning from it is what "Cancel" does, so these tests also show that
 * cancelling never cancels the sale.
 *
 * With PRINT_SAMPLES_DIR set (`pnpm print:samples`), the print view is also saved as PDFs from
 * Chrome at 80 mm: es and en, original and copy.
 */

test.describe.configure({ mode: 'serial' });

/** Its own lottery, so its draw is never confused with another draw on sale (e.g. the demo seed's). */
const LOTTERY = 'Lotería Impresión';
const SAMPLES = process.env.PRINT_SAMPLES_DIR;

declare global {
  interface Window {
    __prints?: number;
  }
}

async function newPage(browser: Browser, username: string, deviceScaleFactor = 1): Promise<Page> {
  const context = await browser.newContext({ deviceScaleFactor });
  await context.addInitScript(() => {
    window.__prints = 0;
    window.print = () => {
      window.__prints = (window.__prints ?? 0) + 1;
    };
  });
  const page = await context.newPage();
  await page.goto('/#/login');
  await page.locator('input[name=username]').fill(username);
  await page.locator('input[name=password]').fill(passwordFor(username));
  await page.locator('form button[type=submit]').click();
  await expect(page.getByTestId('who')).toBeVisible();
  return page;
}

const prints = (page: Page) => page.evaluate(() => window.__prints ?? 0);

async function sellLines(page: Page, lines: [string, string][]): Promise<string> {
  await page.getByRole('link', { name: /^(Vender|Sell)$/ }).click();
  await selectDraw(page, LOTTERY);
  for (const [numbers, pesos] of lines) {
    await page.locator('input[name=numbers]').fill(numbers);
    await page.locator('input[name=stake]').fill(pesos);
    await page.locator('input[name=stake]').press('Enter');
  }
  await page.locator('section.sell button.primary').click();
  await expect(page).toHaveURL(/#\/tickets\/[0-9A-Z]{10}$/); // the ?print=1 flag is dropped
  return (await page.getByTestId('ticket-code').innerText()).trim();
}

/** The print view as the printer gets it. */
async function printView(page: Page) {
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('#root')).toBeHidden();
  const root = page.getByTestId('print-root');
  await expect(root).toBeVisible();
  return root;
}

async function savePdf(page: Page, name: string): Promise<void> {
  if (!SAMPLES) return;
  mkdirSync(SAMPLES, { recursive: true });
  await page.emulateMedia({ media: 'print' });
  const pdf = await page.pdf({ path: path.join(SAMPLES, `${name}.pdf`), preferCSSPageSize: true, printBackground: true });
  // One page, 80 mm wide (the page size the app sets for printing).
  const boxes = [...pdf.toString('latin1').matchAll(/MediaBox\s*\[([^\]]+)\]/g)].map((m) => m[1]!.trim().split(/\s+/).map(Number));
  expect(boxes).toHaveLength(1);
  expect(Math.round((boxes[0]![2]! / 72) * 25.4)).toBe(80);
}

/** Reads the barcode from a screenshot of it as Chrome rendered it (the middle pixel row), with ZXing. */
async function scanBarcode(page: Page): Promise<string> {
  const png = await page.getByTestId('print-barcode').screenshot();
  const dark = await page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const data = ctx.getImageData(0, Math.floor(img.height / 2), img.width, 1).data;
    return Array.from({ length: img.width }, (_, i) => data[i * 4]! < 128);
  }, png.toString('base64'));
  const row = new BitArray(dark.length);
  dark.forEach((isBar, i) => {
    if (isBar) row.set(i);
  });
  return new Code128Reader().decodeRow(0, row, new Map()).getText();
}

let admin: Page;
let drawId = '';
const story = { es: '', en: '' };

test.beforeAll(async ({ browser }) => {
  admin = await newPage(browser, 'admin');
  // Language is saved per user and the journeys leave the admin in English: start in Spanish.
  expect((await admin.request.put('/api/me/language', { data: { language: 'es' } })).ok()).toBe(true);
  await admin.reload();
  await expect(admin.getByRole('heading', { name: 'Sorteos' })).toBeVisible();
  // A draw on sale for an hour in this spec's own lottery (times by the server's clock, whole seconds).
  await admin.request.post('/api/lotteries', { data: { name: LOTTERY } }); // ALREADY_EXISTS on a rerun is fine
  const { lotteries } = (await (await admin.request.get('/api/lotteries')).json()) as { lotteries: { id: string; name: string }[] };
  const now = await serverNow(admin);
  const iso = (ms: number) => isoAt(now, ms);
  const created = await admin.request.post('/api/draws', {
    data: {
      lotteryId: lotteries.find((l) => l.name === LOTTERY)!.id,
      openAt: iso(-300_000),
      cutoffAt: iso(3_600_000),
      drawAt: iso(4_200_000),
      payouts: { single: { first: '60', second: '8', third: '4' }, pair: { firstSecond: '1000', firstThird: '1000', secondThird: '100' }, triple: { all: '20000', twoOfThree: '100', twoOfThreeEnabled: true } },
      defaultLimits: { SINGLE: '100000', PAIR: '100000', TRIPLE: '100000' },
      totalLimit: '5000000',
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  drawId = ((await created.json()) as { draw: { id: string } }).draw.id;
  expect((await admin.request.post(`/api/draws/${drawId}/open`)).ok()).toBe(true);
});

test.afterAll(async () => {
  // Leave no draw on sale for other specs.
  await admin.request.post(`/api/draws/${drawId}/close`);
});

test('after a sale the print dialog opens with the 80 mm ticket: code, lines, total, barcode; no copy mark', async ({ browser }) => {
  const seller = await newPage(browser, 'vendedor.a', 4); // 4× pixels so the barcode screenshot is sharp
  story.es = await sellLines(seller, [
    ['7', '18'],
    ['12 34', '5'],
    ['1 2 3', '3'],
  ]);
  await expect.poll(() => prints(seller)).toBe(1);

  const view = await printView(seller);
  await expect(view.locator('.pt-business')).toHaveText('Banca Demo');
  await expect(view.getByTestId('print-code')).toHaveText(story.es);
  await expect(view.getByTestId('print-barcode')).toHaveAttribute('data-code', story.es);
  expect(await scanBarcode(seller)).toBe(story.es); // the rendered barcode scans as the code
  await expect(view.getByTestId('print-total')).toHaveText('TotalRD$26');
  await expect(view.getByTestId('print-line-0')).toContainText('Quiniela');
  await expect(view.getByTestId('print-line-0')).toContainText('07');
  await expect(view.getByTestId('print-line-0')).toContainText('RD$18');
  // Every prize the line can win, printed at the sale: 1st, 2nd and 3rd for a quiniela.
  await expect(view.getByTestId('print-line-0')).toContainText(/Posible premio:\s*1ra\s*RD\$1,080\s*2da\s*RD\$144\s*3ra\s*RD\$72/);
  await expect(view.getByTestId('print-line-1')).toContainText(/1ra\+2da\s*RD\$5,000\s*1ra\+3ra\s*RD\$5,000\s*2da\+3ra\s*RD\$500/);
  await expect(view.getByTestId('print-line-1')).toContainText('12-34');
  await expect(view.getByTestId('print-line-2')).toContainText('Tripleta');
  await expect(view).toContainText('Sucursal Principal');
  await expect(view).toContainText('Vendedor A');
  await expect(view.getByTestId('print-copy')).toHaveCount(0);
  await savePdf(seller, 'ticket-es-original');

  // "Cancel" (print() returned): the sale stands.
  await seller.emulateMedia({ media: 'screen' });
  const lookup = await seller.request.get(`/api/tickets/${story.es}`);
  expect(lookup.status()).toBe(200);
  await seller.reload();
  await expect(seller.getByTestId('ticket-code')).toHaveText(story.es);
  expect(await prints(seller)).toBe(0); // a reload does not print again (fresh page, flag dropped)
  await seller.context().close();
});

test('a reprint is marked COPIA with its time; admins see every print; another seller cannot reprint', async ({ browser }) => {
  const seller = await newPage(browser, 'vendedor.a');
  await seller.goto(`/#/tickets/${story.es}`);
  await seller.getByTestId('print-button').filter({ hasText: 'Reimprimir (copia)' }).click();
  await expect.poll(() => prints(seller)).toBe(1);
  const view = await printView(seller);
  await expect(view.getByTestId('print-copy')).toContainText('COPIA');
  await expect(view.getByTestId('print-copy')).toContainText(/Reimpreso: \d+ \w+\.? \d{4}/);
  await expect(view.getByTestId('print-code')).toHaveText(story.es);
  await expect(view.getByTestId('print-total')).toHaveText('TotalRD$26');
  await expect(view.getByTestId('print-line-0')).toContainText('RD$18');
  await savePdf(seller, 'ticket-es-copy');
  await seller.context().close();

  // Admin: history shows the original and the copy, with who; an admin reprint adds a copy.
  await admin.goto(`/#/tickets/${story.es}`);
  const history = admin.getByTestId('print-history');
  await expect(history.getByRole('row')).toHaveCount(3);
  await expect(history.getByRole('row').nth(1)).toContainText('Original');
  await expect(history.getByRole('row').nth(1)).toContainText('Vendedor A');
  await expect(history.getByRole('row').nth(2)).toContainText('Copia');
  const before = await prints(admin); // the admin page stays loaded across tests: count from here
  await admin.getByTestId('print-button').click();
  await expect.poll(() => prints(admin)).toBe(before + 1);
  await expect(history.getByRole('row')).toHaveCount(4);
  await expect(history.getByRole('row').nth(3)).toContainText('Administrador');

  // Another seller can view the ticket (to pay it) but has no print button, and the API refuses.
  const other = await newPage(browser, 'vendedor.b');
  await other.goto(`/#/tickets/${story.es}`);
  await expect(other.getByTestId('ticket-code')).toHaveText(story.es);
  await expect(other.getByTestId('print-button')).toHaveCount(0);
  const refused = await other.request.post(`/api/tickets/${story.es}/print`);
  expect(refused.status()).toBe(403);
  await other.context().close();
});

test('an English seller\'s ticket prints in English, also when a Spanish admin reprints it', async ({ browser }) => {
  const seller = await newPage(browser, 'vendedor.b');
  await seller.locator('button[lang=en]').click();
  story.en = await sellLines(seller, [
    ['45', '10'],
    ['8 15', '2'],
    ['3 6 9', '1'],
  ]);
  await expect.poll(() => prints(seller)).toBe(1);
  const view = await printView(seller);
  await expect(view).toContainText('Branch');
  await expect(view).toContainText('Seller');
  await expect(view.getByTestId('print-line-0')).toContainText('Single');
  await expect(view.getByTestId('print-line-0')).toContainText(/Potential winnings:\s*1st\s*RD\$600\s*2nd\s*RD\$80\s*3rd\s*RD\$40/);
  await expect(view.getByTestId('print-total')).toHaveText('TotalRD$13');
  await savePdf(seller, 'ticket-en-original');
  await seller.context().close();

  await admin.emulateMedia({ media: 'screen' });
  await admin.goto(`/#/tickets/${story.en}`);
  await expect(admin.getByRole('heading', { name: /Código/ })).toBeVisible(); // the admin's screen stays Spanish
  const before = await prints(admin); // the admin page stays loaded across tests: count from here
  await admin.getByTestId('print-button').click();
  await expect.poll(() => prints(admin)).toBe(before + 1);
  const copy = await printView(admin);
  await expect(copy.getByTestId('print-copy')).toContainText('COPY');
  await expect(copy.getByTestId('print-copy')).toContainText('Reprinted:');
  await expect(copy).toContainText('Branch');
  await expect(copy.getByTestId('print-line-1')).toContainText('Pair');
  await savePdf(admin, 'ticket-en-copy');
  await admin.emulateMedia({ media: 'screen' });
});

test('scanned codes: a scanner types the code and Enter, in lookup and in pay', async ({ browser }) => {
  // Lookup (admin).
  await admin.getByRole('link', { name: 'Buscar ticket' }).click();
  await admin.locator('input[name=code]').click();
  await admin.keyboard.type(story.en);
  await admin.keyboard.press('Enter');
  await expect(admin.getByTestId('ticket-code')).toHaveText(story.en);

  // Pay (seller): two scans in a row; the second replaces the first.
  const seller = await newPage(browser, 'vendedor.a');
  await seller.getByRole('link', { name: 'Pagar' }).click();
  await seller.keyboard.type(story.es);
  await seller.keyboard.press('Enter');
  await expect(seller.getByTestId('ticket-code')).toHaveText(story.es);
  await seller.keyboard.type(story.en);
  await seller.keyboard.press('Enter');
  await expect(seller.getByTestId('ticket-code')).toHaveText(story.en);
  await seller.context().close();
});
