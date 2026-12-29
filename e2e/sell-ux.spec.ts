import { expect, test, type Browser, type Page } from '@playwright/test';
import { fillMoment, isoAt, passwordFor, selectDraw, serverNow } from './support';

/**
 * Phase 8: the point-of-sale interactions. Keyboard flow (numbers, Tab, amount, Enter), the bet
 * type shown while typing, quick amounts, F9 / Ctrl+Enter to sell, the success banner with focus on
 * "Nuevo ticket" (Enter → back to the number field, same draw), and Pay keeping the code field
 * ready for the next scan.
 */

test.describe.configure({ mode: 'serial' });

const LOTTERY = 'Lotería Caja';
const PAYOUTS = {
  single: { first: '60', second: '8', third: '4' },
  pair: { firstSecond: '1000', firstThird: '1000', secondThird: '100' },
  triple: { all: '20000', twoOfThree: '100', twoOfThreeEnabled: true },
};

async function newPage(browser: Browser, username: string): Promise<Page> {
  const context = await browser.newContext();
  await context.addInitScript(() => {
    window.print = () => undefined;
  });
  const page = await context.newPage();
  await page.goto('/#/login');
  await page.locator('input[name=username]').fill(username);
  await page.locator('input[name=password]').fill(passwordFor(username));
  await page.locator('form button[type=submit]').click();
  await expect(page.getByTestId('who')).toBeVisible();
  // Every check below reads Spanish.
  expect((await page.request.put('/api/me/language', { data: { language: 'es' } })).ok()).toBe(true);
  await page.reload();
  return page;
}

let admin: Page;
const drawIds: string[] = [];

async function createDraw(cutoffMs: number): Promise<string> {
  const { lotteries } = (await (await admin.request.get('/api/lotteries')).json()) as { lotteries: { id: string; name: string }[] };
  const now = await serverNow(admin);
  const res = await admin.request.post('/api/draws', {
    data: {
      lotteryId: lotteries.find((l) => l.name === LOTTERY)!.id,
      openAt: isoAt(now, -300_000),
      cutoffAt: isoAt(now, cutoffMs),
      drawAt: isoAt(now, cutoffMs + 600_000),
      payouts: PAYOUTS,
      defaultLimits: { SINGLE: '100000', PAIR: '100000', TRIPLE: '100000' },
      totalLimit: '5000000',
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  const id = ((await res.json()) as { draw: { id: string } }).draw.id;
  expect((await admin.request.post(`/api/draws/${id}/open`)).ok()).toBe(true);
  drawIds.push(id);
  return id;
}

test.beforeAll(async ({ browser }) => {
  admin = await newPage(browser, 'admin');
  await admin.request.post('/api/lotteries', { data: { name: LOTTERY } }); // ALREADY_EXISTS on a rerun is fine
});

test.afterAll(async () => {
  for (const id of drawIds) await admin.request.post(`/api/draws/${id}/close`); // leave nothing on sale
});

test('keyboard flow, bet type while typing, quick amounts, F9 sells; Enter on "Nuevo ticket" returns to the number field', async ({ browser }) => {
  await createDraw(3_600_000);
  const seller = await newPage(browser, 'vendedor.a');
  await selectDraw(seller, LOTTERY);
  const numbers = seller.locator('input[name=numbers]');
  const stake = seller.locator('input[name=stake]');

  // Empty ticket: a hint, and the sell button says why it is disabled.
  await expect(seller.locator('.ticket-empty')).toHaveText('Agregue una jugada');
  await expect(seller.locator('section.sell button.primary')).toBeDisabled();
  await expect(seller.locator('#sell-disabled-why')).toHaveText('Agregue al menos una jugada.');

  // The bet type follows what is typed.
  await numbers.click();
  await seller.keyboard.type('12');
  await expect(seller.getByTestId('typed-bet')).toHaveText('Quiniela');
  await seller.keyboard.type(' 34');
  await expect(seller.getByTestId('typed-bet')).toHaveText('Palé');
  await seller.keyboard.type(' 56');
  await expect(seller.getByTestId('typed-bet')).toHaveText('Tripleta');

  // Numbers, Tab, amount, Enter: the line is added and the cursor is back on the numbers.
  await seller.keyboard.press('Tab');
  await expect(stake).toBeFocused();
  await seller.keyboard.type('3');
  await seller.keyboard.press('Enter');
  await expect(seller.getByTestId('line-0')).toContainText('12-34-56');
  await expect(seller.getByTestId('line-0')).toContainText('RD$3');
  await expect(numbers).toBeFocused();

  // A quick amount fills the amount field and focuses it; Enter adds the line.
  await seller.keyboard.type('7');
  await seller.getByRole('button', { name: 'RD$20', exact: true }).click();
  await expect(stake).toHaveValue('20');
  await expect(stake).toBeFocused();
  await seller.keyboard.press('Enter');
  await expect(seller.getByTestId('line-1')).toContainText('07');
  await expect(seller.getByTestId('sell-total')).toHaveText('RD$23');
  await expect(seller.locator('section.sell button.primary')).toContainText('F9');

  // F9 sells: the ticket page opens with the success banner and the code in large type.
  await seller.keyboard.press('F9');
  await expect(seller).toHaveURL(/#\/tickets\/[0-9A-Z]{10}$/);
  const code = (await seller.getByTestId('ticket-code').innerText()).trim();
  await expect(seller.getByTestId('sale-banner')).toContainText('Ticket vendido');
  await expect(seller.getByTestId('sale-banner')).toContainText(code);
  await expect(seller.getByTestId('sale-banner').getByTestId('print-button')).toHaveText('Reimprimir (copia)');

  // "Nuevo ticket" has the focus: Enter goes back to the sale screen, number field focused, same draw chosen.
  const next = seller.getByRole('button', { name: 'Nuevo ticket' });
  await expect(next).toBeFocused();
  await seller.keyboard.press('Enter');
  await expect(seller).toHaveURL(/#\/sell$/);
  await expect(numbers).toBeFocused();
  await expect(seller.locator('.draw-card.selected')).toContainText(LOTTERY);

  // Ctrl+Enter sells too.
  await seller.keyboard.type('45');
  await seller.keyboard.press('Tab');
  await seller.keyboard.type('2');
  await seller.keyboard.press('Enter');
  await seller.keyboard.press('Control+Enter');
  await expect(seller).toHaveURL(/#\/tickets\/[0-9A-Z]{10}$/);
  await expect(seller.getByTestId('sale-banner')).toBeVisible();
  await seller.context().close();
});

test('countdown colours: amber from 10 minutes, red from 2 minutes', async ({ browser }) => {
  const soon = await createDraw(9 * 60_000);
  const urgent = await createDraw(100_000);
  const seller = await newPage(browser, 'vendedor.a');
  const card = (id: string) => seller.locator('.draw-card').filter({ has: seller.locator(`input[value="${id}"]`) });
  await expect(card(soon)).toHaveClass(/\bsoon\b/);
  await expect(card(soon).locator('.countdown')).toHaveClass(/\bsoon\b/);
  await expect(card(urgent)).toHaveClass(/\burgent\b/);
  await expect(card(urgent).locator('.countdown')).toHaveClass(/\burgent\b/);
  await seller.context().close();
});

test('prizes if it wins (D87): per RD$1 until there is an amount, then for that amount; the typed bet type is highlighted', async ({ browser }) => {
  await createDraw(3_600_000);
  const seller = await newPage(browser, 'vendedor.a');
  await selectDraw(seller, LOTTERY);
  const prizes = seller.getByTestId('prize-preview');
  await expect(prizes).toContainText('por cada RD$1');
  await expect(prizes.getByTestId('prize-SINGLE')).toContainText('1ra: RD$60 · 2da: RD$8 · 3ra: RD$4');
  await expect(prizes.getByTestId('prize-PAIR')).toContainText('1ra+2da: RD$1,000 · 1ra+3ra: RD$1,000 · 2da+3ra: RD$100');
  await expect(prizes.getByTestId('prize-TRIPLE')).toContainText('Los tres: RD$20,000 · Dos de tres: RD$100');

  await seller.locator('input[name=numbers]').fill('12 34');
  await expect(prizes.getByTestId('prize-PAIR')).toHaveAttribute('aria-current', 'true');
  await expect(prizes.getByTestId('prize-SINGLE')).not.toHaveAttribute('aria-current', 'true');
  await seller.locator('input[name=stake]').fill('10');
  await expect(prizes).toContainText('jugando RD$10');
  await expect(prizes.getByTestId('prize-SINGLE')).toContainText('Hasta RD$600');
  await expect(prizes.getByTestId('prize-PAIR')).toContainText('Hasta RD$10,000');
  await expect(prizes.getByTestId('prize-PAIR')).toContainText('1ra+2da: RD$10,000 · 1ra+3ra: RD$10,000 · 2da+3ra: RD$1,000');

  // The line added carries the same figures.
  await seller.locator('input[name=stake]').press('Enter');
  await expect(seller.getByTestId('line-0')).toContainText('1ra+2da: RD$10,000');
  await seller.context().close();
});

test('pay: the code field has the focus, the result is one card, and focus returns after paying', async ({ browser }) => {
  // A winning ticket: sold, then results once the cut-off has passed. The seller logs in first, so
  // the 6 s sale window only has to cover the sale request, not a page load.
  const seller = await newPage(browser, 'vendedor.b');
  const drawId = await createDraw(6_000);
  const sold = await seller.request.post('/api/tickets', {
    data: { drawId, idempotencyKey: crypto.randomUUID(), lines: [{ betType: 'SINGLE', numbers: [7], stake: '1000' }] },
  });
  expect(sold.status(), await sold.text()).toBe(201);
  const code = ((await sold.json()) as { ticket: { code: string } }).ticket.code;
  await expect
    .poll(async () => (await admin.request.put(`/api/draws/${drawId}/results`, { data: { results: [7, 12, 34] } })).status(), { timeout: 30_000, intervals: [1_000] })
    .toBe(200);

  await seller.getByRole('link', { name: 'Pagar' }).click();
  const field = seller.locator('input[name=code]');
  await expect(field).toBeFocused();
  await seller.keyboard.type(code);
  await seller.keyboard.press('Enter');
  const win = seller.locator('.result-card.win');
  await expect(win).toContainText('Premio: RD$600');
  await expect(win.locator('.breakdown')).toContainText('07');
  await win.getByRole('button', { name: 'Pagar RD$600' }).click();
  await expect(seller.locator('.result-card.done[role=status]')).toHaveText('Premio pagado: RD$600');
  await expect(field).toBeFocused();

  // The same code again: amber "already paid", with who.
  await seller.keyboard.press('Enter');
  await expect(seller.locator('.result-card.paid-card')).toContainText('Este ticket ya fue pagado por Vendedor B el');
  // An unknown code: red "not found".
  await field.fill('ZZZZZZZZZZ');
  await field.press('Enter');
  await expect(seller.locator('.result-card.missing[role=alert]')).toContainText('No encontrado');
  await seller.context().close();
});

test('an opened draw before its opening time is listed under "Próximos sorteos" with a countdown, then moves to the sale cards when it opens', async ({ browser }) => {
  // Its own lottery, so the other tests' draw cards stay unambiguous.
  const lottery = 'Lotería Alba';
  await admin.request.post('/api/lotteries', { data: { name: lottery } }); // ALREADY_EXISTS on a rerun is fine
  const { lotteries } = (await (await admin.request.get('/api/lotteries')).json()) as { lotteries: { id: string; name: string }[] };
  const now = await serverNow(admin);
  const res = await admin.request.post('/api/draws', {
    data: {
      lotteryId: lotteries.find((l) => l.name === lottery)!.id,
      openAt: isoAt(now, 20_000),
      cutoffAt: isoAt(now, 3_600_000),
      drawAt: isoAt(now, 4_200_000),
      payouts: PAYOUTS,
      defaultLimits: { SINGLE: '100000', PAIR: '100000', TRIPLE: '100000' },
      totalLimit: '5000000',
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  const id = ((await res.json()) as { draw: { id: string } }).draw.id;
  expect((await admin.request.post(`/api/draws/${id}/open`)).ok()).toBe(true);
  drawIds.push(id);

  const seller = await newPage(browser, 'vendedor.a');
  const upcoming = seller.getByTestId('upcoming-draws');
  await expect(upcoming.getByRole('heading', { name: 'Próximos sorteos' })).toBeVisible();
  const card = upcoming.locator('li', { hasText: lottery });
  await expect(card).toContainText('Abre en');
  await expect(card.locator('.countdown')).toHaveText(/^0:\d\d$/);
  // Not offered for sale yet.
  await expect(seller.locator('.draw-picker label', { hasText: lottery })).toHaveCount(0);

  // When the countdown ends the list reloads: the draw leaves "Próximos sorteos" and can be sold.
  await expect(seller.locator('.draw-picker label', { hasText: lottery })).toBeVisible({ timeout: 40_000 });
  await expect(seller.getByTestId('upcoming-draws').locator('li', { hasText: lottery })).toHaveCount(0);
  await selectDraw(seller, lottery);
  await seller.locator('input[name=numbers]').fill('9');
  await seller.locator('input[name=stake]').fill('1');
  await seller.locator('input[name=numbers]').press('Enter');
  await seller.keyboard.press('F9');
  await expect(seller.getByText('Ticket vendido')).toBeVisible();
});

test('D-8: the admin can move an opened draw\'s opening time until sales start; the draw then goes on sale', async ({ browser }) => {
  const lottery = 'Lotería Cielo';
  await admin.request.post('/api/lotteries', { data: { name: lottery } }); // ALREADY_EXISTS on a rerun is fine
  const { lotteries } = (await (await admin.request.get('/api/lotteries')).json()) as { lotteries: { id: string; name: string }[] };
  const now = await serverNow(admin);
  const res = await admin.request.post('/api/draws', {
    data: {
      lotteryId: lotteries.find((l) => l.name === lottery)!.id,
      openAt: isoAt(now, 3 * 3_600_000),
      cutoffAt: isoAt(now, 4 * 3_600_000),
      drawAt: isoAt(now, 4 * 3_600_000 + 600_000),
      payouts: PAYOUTS,
      defaultLimits: { SINGLE: '100000', PAIR: '100000', TRIPLE: '100000' },
      totalLimit: '5000000',
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  const id = ((await res.json()) as { draw: { id: string } }).draw.id;
  expect((await admin.request.post(`/api/draws/${id}/open`)).ok()).toBe(true);
  drawIds.push(id);

  await admin.goto(`/#/admin/draws/${id}`);
  const box = admin.getByTestId('not-on-sale');
  await expect(box).toContainText('Todavía no está a la venta');
  await box.getByRole('button', { name: 'Editar horas' }).click();
  // Opening time: the current minute (already reached), so sales start at once.
  await fillMoment(box, 'open', await serverNow(admin), 0);
  await box.getByRole('button', { name: 'Guardar horas' }).click();
  await expect(admin.getByRole('status').filter({ hasText: 'Horas guardadas.' })).toBeVisible();
  await expect(admin.getByTestId('not-on-sale')).toHaveCount(0);

  const seller = await newPage(browser, 'vendedor.a');
  await expect(seller.locator('.draw-picker label', { hasText: lottery })).toBeVisible();

  // Sales have started: the times are locked again.
  const locked = await admin.request.put(`/api/draws/${id}/schedule`, {
    data: { openAt: isoAt(now, 3 * 3_600_000), cutoffAt: isoAt(now, 4 * 3_600_000), drawAt: isoAt(now, 4 * 3_600_000 + 600_000) },
  });
  expect(await locked.json()).toEqual({ error: { code: 'SCHEDULE_LOCKED' } });
});
