import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { fillMoment, passwordFor, selectDraw, serverNow } from '../support';

/**
 * `pnpm walkthrough` (scripts/walkthrough.mjs): the business day of docs/MANUAL_TEST.md part B,
 * driven only through the screens (clicks and typing, no API shortcuts), a screenshot after every
 * step into docs/walkthrough/, and log.txt with console errors, HTTP refusals and horizontal
 * overflow. Skipped unless WALKTHROUGH_DIR is set, so `pnpm screenshots` does not run it.
 */

test.describe.configure({ mode: 'serial' });
test.skip(!process.env.WALKTHROUGH_DIR, 'walkthrough only (pnpm walkthrough)');

const OUT = process.env.WALKTHROUGH_DIR ?? '';
const LOTTERY = 'Lotería Real';
const log: string[] = [];
let step = 0;

async function open(browser: Browser, who: string, width = 1366, height = 768): Promise<Page> {
  const context = await browser.newContext({ viewport: { width, height } });
  await context.addInitScript(() => {
    window.print = () => undefined;
  });
  const page = await context.newPage();
  page.on('console', (m) => {
    if ((m.type() === 'error' || m.type() === 'warning') && !m.text().startsWith('Failed to load resource')) log.push(`[${who}] console.${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => log.push(`[${who}] PAGE ERROR: ${e.message}`));
  page.on('response', (r) => {
    if (r.status() >= 400) log.push(`[${who}] HTTP ${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`);
  });
  return page;
}

async function snap(page: Page, name: string): Promise<void> {
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(150);
  step += 1;
  const file = `${String(step).padStart(2, '0')}-${name}.png`;
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  if (overflow > 0) log.push(`OVERFLOW ${overflow}px at ${file}`);
  log.push(`step ${file}  ${page.url().replace(/^.*#/, '#')}`);
  await page.screenshot({ path: path.join(OUT, file), fullPage: true });
}

async function login(page: Page, username: string, password = passwordFor(username)): Promise<void> {
  await page.goto('/#/login');
  await page.locator('input[name=username]').fill(username);
  await page.locator('input[name=password]').fill(password);
  await page.locator('form button[type=submit]').click();
  await expect(page.getByTestId('who')).toBeVisible();
}

const codes = { win: '', win2: '', lose: '' };

test.beforeAll(() => mkdirSync(OUT, { recursive: true }));
test.afterAll(() => writeFileSync(path.join(OUT, 'log.txt'), log.join('\n') + '\n'));

test('1 admin: login, catalogues, new draw, open, limits', async ({ browser }) => {
  test.setTimeout(180_000);
  const a = await open(browser, 'admin');
  await a.goto('/#/login');
  await snap(a, 'login');
  await a.locator('input[name=username]').fill('admin');
  await a.locator('input[name=password]').fill('wrong-password');
  await a.locator('form button[type=submit]').click();
  await expect(a.getByRole('alert')).toBeVisible();
  await snap(a, 'login-wrong-password');
  await a.locator('input[name=password]').fill(passwordFor('admin'));
  await a.locator('form button[type=submit]').click();
  await expect(a.getByTestId('who')).toBeVisible();
  await snap(a, 'admin-draws-first-login');

  await a.getByRole('link', { name: 'Loterías' }).click();
  await a.locator('input[name=name]').fill(LOTTERY);
  await a.getByRole('button', { name: 'Agregar' }).click();
  await expect(a.getByText(LOTTERY, { exact: true })).toBeVisible();
  await snap(a, 'admin-lotteries-added');

  await a.getByRole('link', { name: 'Sucursales' }).click();
  await snap(a, 'admin-branches');
  await a.getByRole('link', { name: 'Vendedores' }).click();
  await snap(a, 'admin-sellers');

  await a.getByRole('link', { name: 'Sorteos' }).click();
  await a.getByRole('link', { name: 'Nuevo sorteo' }).click();
  await snap(a, 'admin-draw-new-empty');
  await a.locator('select[name=lotteryId]').selectOption({ label: LOTTERY });
  const now = await serverNow(a);
  await fillMoment(a, 'open', now, -5);
  await fillMoment(a, 'cutoff', now, 60);
  await fillMoment(a, 'draw', now, 30);
  await a.getByRole('button', { name: 'Crear sorteo' }).click();
  await expect(a.getByRole('alert')).toBeVisible();
  await snap(a, 'admin-draw-new-invalid');
  await fillMoment(a, 'draw', now, 75);
  await a.getByRole('button', { name: 'Crear sorteo' }).click();
  await expect(a.getByText('Borrador')).toBeVisible();
  await snap(a, 'admin-draw-draft');
  await a.getByRole('button', { name: 'Abrir sorteo' }).click();
  await expect(a.getByText('Abierto', { exact: true })).toBeVisible();
  await snap(a, 'admin-draw-opened');

  await a.getByRole('link', { name: 'Límites' }).click();
  await snap(a, 'admin-limits-empty');
  await a.locator('input[name=keyNumbers]').fill('7');
  await a.locator('input[name=keyLimit]').fill('15');
  await a.locator('form').filter({ has: a.locator('input[name=keyNumbers]') }).getByRole('button', { name: 'Guardar' }).click();
  await expect(a.getByText('Límite guardado.')).toBeVisible();
  await snap(a, 'admin-limits-saved');
  await a.context().close();
});

test('2 sellers: sell, limit refusal, banner, next ticket, my sales', async ({ browser }) => {
  test.setTimeout(180_000);
  const s = await open(browser, 'vendedor.a');
  await login(s, 'vendedor.a');
  await snap(s, 'seller-sell-landing');
  await selectDraw(s, LOTTERY);
  await snap(s, 'seller-sell-draw-selected');
  await s.locator('input[name=numbers]').fill('7');
  await snap(s, 'seller-sell-typing');
  await s.locator('input[name=stake]').fill('10');
  await s.locator('input[name=stake]').press('Enter');
  await s.locator('input[name=numbers]').fill('7 12');
  await s.getByRole('button', { name: 'RD$5', exact: true }).click();
  await s.locator('input[name=stake]').press('Enter');
  await s.locator('input[name=numbers]').fill('7-12-34');
  await s.locator('input[name=stake]').fill('2');
  await s.locator('input[name=stake]').press('Enter');
  await snap(s, 'seller-sell-three-lines');
  await s.keyboard.press('F9');
  await expect(s.getByTestId('sale-banner')).toBeVisible();
  codes.win = (await s.getByTestId('ticket-code').innerText()).trim();
  await snap(s, 'seller-after-sale-banner');
  await s.keyboard.press('Enter');
  await expect(s).toHaveURL(/#\/sell/);
  await snap(s, 'seller-next-ticket');

  // 07 has RD$5 left (limit RD$15): RD$10 is refused inside the line.
  await s.locator('input[name=numbers]').fill('7');
  await s.locator('input[name=stake]').fill('10');
  await s.locator('input[name=stake]').press('Enter');
  await s.locator('section.sell button.primary').click();
  await expect(s.getByTestId('line-0')).toContainText('Disponible');
  await snap(s, 'seller-sell-limit-refused');
  await s.getByRole('button', { name: 'Quitar' }).click();
  await snap(s, 'seller-sell-line-removed');
  await s.locator('input[name=numbers]').fill('50');
  await s.locator('input[name=stake]').fill('3');
  await s.locator('input[name=stake]').press('Enter');
  await s.keyboard.press('Control+Enter');
  await expect(s.getByTestId('sale-banner')).toBeVisible();
  codes.lose = (await s.getByTestId('ticket-code').innerText()).trim();

  await s.getByRole('link', { name: 'Mis ventas' }).click();
  await snap(s, 'seller-my-sales');
  await s.context().close();

  // Seller B on a tablet.
  const b = await open(browser, 'vendedor.b', 768, 1024);
  await login(b, 'vendedor.b');
  await selectDraw(b, LOTTERY);
  await b.locator('input[name=numbers]').fill('12');
  await b.locator('input[name=stake]').fill('4');
  await b.locator('input[name=stake]').press('Enter');
  await snap(b, 'tablet-seller-sell-one-line');
  await b.locator('section.sell button.primary').click();
  await expect(b.getByTestId('sale-banner')).toBeVisible();
  codes.win2 = (await b.getByTestId('ticket-code').innerText()).trim();
  await snap(b, 'tablet-seller-after-sale');
  await b.context().close();
});

test('3 admin: close, results, winners, report, ticket lookup', async ({ browser }) => {
  test.setTimeout(180_000);
  const a = await open(browser, 'admin');
  await login(a, 'admin');
  await snap(a, 'admin-draws-with-sales');
  await a.locator('tr', { hasText: LOTTERY }).first().click();
  await snap(a, 'admin-draw-open-with-sales');
  await a.getByRole('link', { name: 'Límites' }).click();
  await snap(a, 'admin-limits-with-sales');
  await a.getByRole('link', { name: 'Resumen' }).click();
  await a.getByRole('button', { name: 'Cerrar ventas ahora' }).click();
  await snap(a, 'admin-close-confirm');
  await a.getByRole('button', { name: 'Sí' }).click();
  await expect(a.getByText('Cerrado', { exact: true })).toBeVisible();
  await snap(a, 'admin-draw-closed');
  await a.getByRole('button', { name: 'Ingresar resultados' }).click();
  await snap(a, 'admin-results-empty');
  for (const [i, v] of ['7', '12', '34'].entries()) await a.locator(`input[name=r${i + 1}]`).fill(v);
  await a.getByRole('button', { name: 'Revisar' }).click();
  await expect(a.getByTestId('preview-summary')).toBeVisible();
  await snap(a, 'admin-results-preview');
  await a.getByRole('button', { name: 'Confirmar y guardar' }).click();
  await expect(a.getByRole('status')).toBeVisible();
  await snap(a, 'admin-results-saved');
  await a.getByRole('link', { name: 'Ganadores' }).click();
  await snap(a, 'admin-winners');
  await a.getByRole('navigation', { name: 'Secciones del sorteo' }).getByRole('link', { name: 'Reporte' }).click();
  await snap(a, 'admin-draw-report');
  await a.getByRole('navigation', { name: 'Menú principal' }).getByRole('link', { name: 'Reporte' }).click();
  await snap(a, 'admin-reports-index');
  await a.getByRole('link', { name: 'Buscar ticket' }).click();
  await a.locator('input[name=code]').fill(codes.win);
  await a.locator('input[name=code]').press('Enter');
  await snap(a, 'admin-ticket-lookup');
  await a.context().close();
});

test('4 seller: pay winner, already paid, no prize, not found; English', async ({ browser }) => {
  test.setTimeout(180_000);
  const s = await open(browser, 'vendedor.b');
  await login(s, 'vendedor.b');
  await s.getByRole('link', { name: 'Pagar' }).click();
  await snap(s, 'seller-pay-empty');
  await s.locator('input[name=code]').fill(codes.win);
  await s.locator('input[name=code]').press('Enter');
  await expect(s.getByTestId('ticket-prize')).toBeVisible();
  await snap(s, 'seller-pay-winner');
  await s.getByRole('button', { name: /^Pagar RD\$/ }).click();
  await expect(s.getByRole('status')).toBeVisible();
  await snap(s, 'seller-pay-done');
  await s.locator('input[name=code]').fill(codes.win);
  await s.locator('input[name=code]').press('Enter');
  await snap(s, 'seller-pay-already-paid');
  await s.locator('input[name=code]').fill(codes.lose);
  await s.locator('input[name=code]').press('Enter');
  await snap(s, 'seller-pay-no-prize');
  await s.locator('input[name=code]').fill('ZZZZ-ZZZZ');
  await s.locator('input[name=code]').press('Enter');
  await snap(s, 'seller-pay-not-found');
  await s.locator('button[lang=en]').click();
  await s.getByRole('link', { name: 'Sell' }).click();
  await snap(s, 'seller-sell-english');
  await s.getByRole('link', { name: 'My sales' }).click();
  await snap(s, 'seller-my-sales-english');
  await s.locator('button[lang=es]').click();
  await s.getByRole('button', { name: 'Cerrar sesión' }).click();
  await snap(s, 'logged-out');
  await s.context().close();
});
