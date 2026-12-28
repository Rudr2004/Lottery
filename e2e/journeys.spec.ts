import { execSync } from 'node:child_process';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { fillMoment, isoAt, passwordFor, REMOTE_URL, selectDraw, serverNow } from './support';

/**
 * Journeys J1–J7 (brief), run as one story the way the demo runs:
 * J1 admin setup → J2 shared limit, with J7 (language switch) in the middle → J4 results →
 * J5 payment → J6 report → J3 cut-off. Screens are driven in Spanish, and in English where the
 * user switches language, so both languages are exercised.
 *
 * Every assertion on a refusal checks the sentence the user reads, never an error code.
 */

test.describe.configure({ mode: 'serial' });

const NEW_SELLER = { displayName: 'Vendedora Norte', username: 'norte.1', password: 'norte-pass-1' };
const NEW_BRANCH = { code: 'SUC-02', name: 'Sucursal Norte' };
const LOTTERY = 'Lotería E2E';

async function login(page: Page, username: string, password = passwordFor(username)): Promise<void> {
  await page.goto('/#/login');
  await page.locator('input[name=username]').fill(username);
  await page.locator('input[name=password]').fill(password);
  await page.locator('form button[type=submit]').click();
  await expect(page.getByTestId('who')).toBeVisible();
}

async function newPage(browser: Browser, username: string, password = passwordFor(username)): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await login(page, username, password);
  return page;
}

async function addLine(page: Page, numbers: string, pesos: string): Promise<void> {
  await page.locator('input[name=numbers]').fill(numbers);
  await page.locator('input[name=stake]').fill(pesos);
  await page.locator('input[name=stake]').press('Enter');
}

/** Sells the lines on the sale screen and returns the ticket code from the ticket page. */
async function sell(page: Page): Promise<string> {
  await page.locator('section.sell button.primary').click();
  await expect(page).toHaveURL(/#\/tickets\//);
  return (await page.getByTestId('ticket-code').innerText()).trim();
}

const story = { drawId: '', ticketA: '', ticketB: '', loser: '' };
let admin: Page;

test.beforeAll(async ({ browser }) => {
  admin = await newPage(browser, 'admin');
});

// After the story, the database must still satisfy invariants 1–7 (the Phase 4 checker).
test.afterAll(() => {
  if (REMOTE_URL) {
    console.log('Remote run: check the invariants on the server with deploy/demo.sh check, then deploy/demo.sh reset.');
    return;
  }
  const output = execSync('pnpm --silent --filter @lottery/api db:check', {
    env: { ...process.env, DATABASE_URL: process.env.E2E_DATABASE_URL ?? 'postgres://lottery:lottery@localhost:5433/lottery_e2e' },
    encoding: 'utf8',
  });
  expect(output).toContain('OK');
});

test('J1 admin setup: branch, seller, lottery, draw with payouts and limits, open it', async ({ browser }) => {
  // C1: admin lands on Draws.
  await expect(admin).toHaveURL(/#\/admin\/draws/);
  await expect(admin.getByRole('heading', { name: 'Sorteos' })).toBeVisible();

  // A4 branch.
  await admin.getByRole('link', { name: 'Sucursales' }).click();
  await admin.locator('input[name=code]').fill(NEW_BRANCH.code);
  await admin.locator('input[name=name]').fill(NEW_BRANCH.name);
  await admin.getByRole('button', { name: 'Agregar' }).click();
  await expect(admin.getByRole('cell', { name: NEW_BRANCH.name })).toBeVisible();

  // A5 seller in that branch.
  await admin.getByRole('link', { name: 'Vendedores' }).click();
  await admin.locator('input[name=displayName]').fill(NEW_SELLER.displayName);
  await admin.locator('input[name=username]').fill(NEW_SELLER.username);
  await admin.locator('input[name=password]').fill(NEW_SELLER.password);
  await admin.locator('select[name=branchId]').selectOption({ label: `${NEW_BRANCH.code} — ${NEW_BRANCH.name}` });
  await admin.getByRole('button', { name: 'Agregar' }).click();
  await expect(admin.getByRole('cell', { name: NEW_SELLER.displayName })).toBeVisible();

  // A1 lottery.
  await admin.getByRole('link', { name: 'Loterías' }).click();
  await admin.locator('input[name=name]').fill(LOTTERY);
  await admin.getByRole('button', { name: 'Agregar' }).click();
  await expect(admin.getByText(LOTTERY, { exact: true })).toBeVisible();

  // A2 draw: validation first (cut-off after draw time is refused on screen).
  await admin.getByRole('link', { name: 'Sorteos' }).click();
  await admin.getByRole('link', { name: 'Nuevo sorteo' }).click();
  await admin.locator('select[name=lotteryId]').selectOption({ label: LOTTERY });
  const now = await serverNow(admin); // the form takes Santo Domingo times; use the server's clock
  await fillMoment(admin, 'open', now, -5);
  await fillMoment(admin, 'cutoff', now, 40);
  await fillMoment(admin, 'draw', now, 30);
  await admin.getByRole('button', { name: 'Crear sorteo' }).click();
  await expect(admin.getByRole('alert')).toContainText('apertura < cierre ≤ sorteo');

  await fillMoment(admin, 'cutoff', now, 30);
  await fillMoment(admin, 'draw', now, 40);
  await expect(admin.locator('input[name=singleFirst]')).toHaveValue('60');
  await expect(admin.locator('input[name=limitSingle]')).toHaveValue('20');
  await admin.getByRole('button', { name: 'Crear sorteo' }).click();
  await expect(admin).toHaveURL(/#\/admin\/draws\/[0-9a-f-]{36}$/);
  story.drawId = /draws\/([0-9a-f-]{36})/.exec(admin.url())![1]!;
  await expect(admin.getByText('Borrador')).toBeVisible();

  // Open it.
  await admin.getByRole('button', { name: 'Abrir sorteo' }).click();
  await expect(admin.getByText('Abierto', { exact: true })).toBeVisible();

  // A3: an override for one number (raise), visible as "own" limit once sold.
  await admin.getByRole('link', { name: 'Límites' }).click();
  await admin.locator('input[name=keyNumbers]').fill('45');
  await admin.locator('input[name=keyLimit]').fill('50');
  await admin.locator('form').filter({ has: admin.locator('input[name=keyNumbers]') }).getByRole('button', { name: 'Guardar' }).click();
  await expect(admin.getByText('Límite guardado.')).toBeVisible();

  // The new seller can log in and lands on Sell, with name, role and branch in the header.
  const norte = await newPage(browser, NEW_SELLER.username, NEW_SELLER.password);
  await expect(norte).toHaveURL(/#\/sell/);
  await expect(norte.getByTestId('who')).toContainText(`${NEW_SELLER.displayName} · Vendedor · ${NEW_BRANCH.name}`);
  await norte.context().close();
});

test('J2 + J7: shared limit across sellers; "Disponible: RD$2", switch to English mid-journey, RD$2 sells', async ({ browser }) => {
  // Seller A (Sucursal Principal) sells RD$18 on 07 (default limit per number: RD$20).
  const a = await newPage(browser, 'vendedor.a');
  await expect(a.getByText(LOTTERY)).toBeVisible();
  await selectDraw(a, LOTTERY);
  await addLine(a, '7', '18');
  await expect(a.getByTestId('line-0')).toContainText('Quiniela');
  await expect(a.getByTestId('line-0')).toContainText('RD$1,080'); // potential winnings, 1st position ×60
  await expect(a.getByTestId('sell-total')).toHaveText('RD$18');
  story.ticketA = await sell(a);
  await expect(a.getByTestId('ticket-total')).toHaveText('RD$18');

  // Seller in another branch: RD$5 on 07 is refused, whole ticket, with what is left.
  const n = await newPage(browser, NEW_SELLER.username, NEW_SELLER.password);
  await selectDraw(n, LOTTERY);
  await addLine(n, '7', '5');
  await n.locator('section.sell button.primary').click();
  await expect(n.getByTestId('line-0')).toContainText('Límite alcanzado. Disponible: RD$2');
  await expect(n.getByRole('alert').first()).toBeVisible();
  await expect(n.locator('body')).not.toContainText('LIMIT_EXCEEDED');
  await expect(n).toHaveURL(/#\/sell/);

  // J7: switch to English with the refusal on screen; the same refusal now reads in English.
  await n.locator('button[lang=en]').click();
  await expect(n.getByTestId('line-0')).toContainText('Limit reached. Available: RD$2');
  await expect(n.getByRole('heading', { name: 'Sell' })).toBeVisible();

  // Remove the line, sell RD$2: accepted.
  await n.getByRole('button', { name: 'Remove' }).click();
  await addLine(n, '7', '2');
  story.ticketB = await sell(n);
  await expect(n.getByTestId('ticket-total')).toHaveText('RD$2');

  // A losing ticket for J5.
  await n.getByRole('link', { name: 'Sell' }).click();
  await selectDraw(n, LOTTERY);
  await addLine(n, '99', '3');
  story.loser = await sell(n);

  // The language choice is saved per user: a new login comes back in English.
  const again = await newPage(browser, NEW_SELLER.username, NEW_SELLER.password);
  await expect(again.getByRole('heading', { name: 'Sell' })).toBeVisible();
  await again.context().close();

  // Admin usage: 07 is at RD$20 / RD$20, 100%; lowering it below what is sold is refused clearly.
  await admin.goto(`/#/admin/draws/${story.drawId}/limits`);
  await admin.reload();
  const row = admin.getByTestId('usage-table').getByRole('row').filter({ hasText: '07' });
  await expect(row).toContainText('100%');
  await expect(row.getByRole('cell')).toHaveText([/07/, 'RD$20', 'RD$20', 'RD$0', '100%']);
  await admin.locator('input[name=keyNumbers]').fill('7');
  await admin.locator('input[name=keyLimit]').fill('10');
  await admin.locator('form').filter({ has: admin.locator('input[name=keyNumbers]') }).getByRole('button', { name: 'Guardar' }).click();
  await expect(admin.getByRole('alert')).toContainText('no puede ser menor que lo ya vendido (RD$20)');

  await a.context().close();
  await n.context().close();
});

test('J4 results: refused before close, preview with winners and payout, confirm', async () => {
  await admin.goto(`/#/admin/draws/${story.drawId}/results`);
  for (const [i, v] of ['7', '33', '50'].entries()) await admin.locator(`input[name=r${i + 1}]`).fill(v);
  await admin.getByRole('button', { name: 'Revisar' }).click();
  await expect(admin.getByRole('alert')).toContainText('después del cierre');

  // Close early (with confirmation), then enter results.
  await admin.getByRole('link', { name: 'Resumen' }).click();
  await admin.getByRole('button', { name: 'Cerrar ventas ahora' }).click();
  await expect(admin.getByText('No se puede deshacer')).toBeVisible();
  await admin.getByRole('button', { name: 'Sí' }).click();
  await expect(admin.getByText('Cerrado', { exact: true })).toBeVisible();

  await admin.getByRole('link', { name: 'Resultados' }).click();
  for (const [i, v] of ['7', '33', '50'].entries()) await admin.locator(`input[name=r${i + 1}]`).fill(v);
  await admin.getByRole('button', { name: 'Revisar' }).click();
  await expect(admin.getByTestId('preview-summary')).toContainText('Tickets ganadores: 2 de 3');
  await expect(admin.getByTestId('preview-summary')).toContainText('RD$1,200');
  await admin.getByRole('button', { name: 'Confirmar y guardar' }).click();
  await expect(admin.getByRole('status')).toContainText('Tickets ganadores: 2 · Total a pagar: RD$1,200');

  await admin.getByRole('link', { name: 'Ganadores' }).click();
  await expect(admin.getByTestId('winner-totals')).toContainText('Total: RD$1,200 · Pagado: RD$0 · Pendiente: RD$1,200');
});

test('J5 payment: any seller pays once; second payment shows who and when; loser refused; correction locked', async ({ browser }) => {
  const a = await newPage(browser, 'vendedor.a');
  const n = await newPage(browser, NEW_SELLER.username, NEW_SELLER.password); // in English since J7

  // Seller A has its own winning ticket on screen, ready to pay.
  await a.getByRole('link', { name: 'Pagar' }).click();
  await a.locator('input[name=code]').fill(story.ticketA);
  await a.getByRole('button', { name: 'Buscar' }).click();
  await expect(a.getByTestId('ticket-prize')).toContainText('RD$1,080');

  // The seller from the other branch pays it first.
  await n.getByRole('link', { name: 'Pay' }).click();
  await n.locator('input[name=code]').fill(story.ticketA);
  await n.getByRole('button', { name: 'Find' }).click();
  await n.getByRole('button', { name: 'Pay RD$1,080' }).click();
  await expect(n.getByRole('status')).toContainText('Prize paid: RD$1,080');
  await expect(n.getByTestId('ticket-paid')).toContainText(NEW_SELLER.displayName);

  // Seller A presses pay on the same ticket: refused, saying who paid and when.
  await a.getByRole('button', { name: 'Pagar RD$1,080' }).click();
  await expect(a.getByRole('alert')).toContainText(`Este ticket ya fue pagado por ${NEW_SELLER.displayName} el`);

  // A losing ticket cannot be paid.
  await a.locator('input[name=code]').fill(story.loser);
  await a.getByRole('button', { name: 'Buscar' }).click();
  await expect(a.getByTestId('ticket-prize')).toContainText('Sin premio');
  await a.getByRole('button', { name: 'Pagar', exact: true }).click();
  await expect(a.getByRole('alert')).toContainText('Este ticket no tiene premio.');

  // Admin: results can no longer be corrected, and the screen says why.
  await admin.goto(`/#/admin/draws/${story.drawId}/results`);
  await expect(admin.getByTestId('results-locked')).toContainText('ya se pagó 1 ticket (RD$1,080)');
  await expect(admin.locator('input[name=r1]')).toHaveCount(0);
  await admin.getByRole('link', { name: 'Ganadores' }).click();
  await expect(admin.getByTestId('winner-totals')).toContainText('Pagado: RD$1,080 · Pendiente: RD$120');

  await a.context().close();
  await n.context().close();
});

test('J6 report (English): by seller and by branch, totals agree', async () => {
  await admin.locator('button[lang=en]').click();
  await admin.goto(`/#/admin/draws/${story.drawId}/report`);
  const bySeller = admin.getByTestId('report-by-seller');
  await expect(bySeller.getByRole('row').filter({ hasText: 'Vendedor A' })).toContainText('RD$18');
  await expect(bySeller.getByRole('row').filter({ hasText: NEW_SELLER.displayName })).toContainText('RD$5');
  const byBranch = admin.getByTestId('report-by-branch');
  await expect(byBranch.getByRole('row').filter({ hasText: 'Sucursal Principal' })).toContainText('RD$18');
  await expect(byBranch.getByRole('row').filter({ hasText: NEW_BRANCH.name })).toContainText('RD$5');
  for (const table of [bySeller, byBranch]) {
    await expect(table.locator('tfoot')).toContainText('RD$23');
    await expect(table.locator('tfoot')).toContainText('RD$1,200');
  }
  await expect(admin.getByTestId('totals-agree')).toHaveText('Seller and branch totals agree.');
});

test('J3 cut-off: the countdown removes the draw; a sale sent after the cut-off is refused on screen', async ({ browser }) => {
  // A draw whose cut-off is 30 s away (created through the API: the form works in whole minutes).
  const lotteries = (await (await admin.request.get('/api/lotteries')).json()) as { lotteries: { id: string; name: string }[] };
  const lotteryId = lotteries.lotteries.find((l) => l.name === LOTTERY)!.id;
  const now = await serverNow(admin);
  const offset = now - Date.now(); // server clock minus this machine's
  const iso = (ms: number) => isoAt(now, ms);
  const created = await admin.request.post('/api/draws', {
    data: {
      lotteryId,
      openAt: iso(-120_000),
      cutoffAt: iso(30_000),
      drawAt: iso(600_000),
      payouts: { single: { first: '60', second: '8', third: '4' }, pair: { firstSecond: '1000', firstThird: '1000', secondThird: '100' }, triple: { all: '20000', twoOfThree: '100', twoOfThreeEnabled: true } },
      defaultLimits: { SINGLE: '2000', PAIR: '2000', TRIPLE: '2000' },
      totalLimit: '5000000',
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  const { draw } = (await created.json()) as { draw: { id: string; cutoffAt: string } };
  expect((await admin.request.post(`/api/draws/${draw.id}/open`)).ok()).toBe(true);
  const cutoff = new Date(draw.cutoffAt).getTime();

  // Seller A watches the countdown with a normal clock.
  const a = await newPage(browser, 'vendedor.a');
  await expect(a.locator('.draw-picker')).toContainText(LOTTERY);
  await selectDraw(a, LOTTERY);
  await addLine(a, '15', '1');

  // The other seller's screen does not tick (frozen browser clock): it still offers the draw after the cut-off.
  const context = await browser.newContext();
  const n = await context.newPage();
  await n.clock.install();
  await login(n, NEW_SELLER.username, NEW_SELLER.password);
  await expect(n.locator('.draw-picker')).toContainText(LOTTERY);
  await selectDraw(n, LOTTERY);
  await addLine(n, '16', '1');
  await n.clock.pauseAt(Date.now() + 1_000);

  // Countdown reaches zero: notice, and no open draws left.
  await expect(a.getByText('Este sorteo cerró. Elija otro.')).toBeVisible({ timeout: cutoff - (Date.now() + offset) + 15_000 });
  await expect(a.locator('.draw-picker')).not.toContainText(LOTTERY);

  // The frozen screen sends the sale after the cut-off: the server refuses it and the reason stays on screen.
  expect(await serverNow(admin)).toBeGreaterThanOrEqual(cutoff); // Date header is whole seconds; cut-off too
  await n.locator('section.sell button.primary').click();
  await expect(n.getByRole('alert')).toContainText('The cut-off time for this draw has passed.');
  await expect(n.locator('.draw-picker')).not.toContainText(LOTTERY);

  await a.context().close();
  await context.close();
});
