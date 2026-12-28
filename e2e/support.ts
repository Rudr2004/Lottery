import type { Locator, Page } from '@playwright/test';

/**
 * Local runs (default): their own API, web server and database (lottery_e2e), reset every run.
 * Remote runs (E2E_BASE_URL=https://…): against a deployed demo, right after `deploy/demo.sh reset`;
 * the passwords printed by that reset go in E2E_PASSWORDS ("admin=…,vendedor.a=…,vendedor.b=…").
 * Run the reset again afterwards: the journeys leave their data behind.
 */
export const REMOTE_URL = process.env.E2E_BASE_URL;

const LOCAL_PASSWORD = 'demo1234';

function remotePasswords(): Map<string, string> {
  const raw = process.env.E2E_PASSWORDS ?? '';
  return new Map(
    raw
      .split(',')
      .map((pair) => pair.trim())
      .filter(Boolean)
      .map((pair) => {
        const at = pair.indexOf('=');
        return [pair.slice(0, at).trim(), pair.slice(at + 1).trim()] as [string, string];
      }),
  );
}

/** The seeded accounts' password: demo1234 locally, from E2E_PASSWORDS on a remote demo. */
export function passwordFor(username: string): string {
  if (!REMOTE_URL) return LOCAL_PASSWORD;
  const password = remotePasswords().get(username);
  if (!password) throw new Error(`E2E_PASSWORDS has no password for ${username} (copy them from the output of deploy/demo.sh reset).`);
  return password;
}

/** The server's clock (HTTP Date header, whole seconds): the test machine's clock may differ. */
export async function serverNow(page: Page): Promise<number> {
  const response = await page.request.get('/api/me');
  const date = response.headers()['date'];
  if (!date) throw new Error('No Date header from the API');
  return Date.parse(date);
}

/** "YYYY-MM-DDTHH:MM" in Santo Domingo (UTC−4, no DST), `minutes` after the instant `at`. */
export function sdLocalInput(at: number, minutes: number): string {
  return new Date(at + minutes * 60_000 - 4 * 3_600_000).toISOString().slice(0, 16);
}

/** Whole-second ISO instant (API rule), `ms` after `at`. */
export function isoAt(at: number, ms: number): string {
  return new Date(Math.floor((at + ms) / 1000) * 1000).toISOString();
}

/** Chooses the open draw of `lottery` on the sale screen (a demo database has other draws on sale). */
export async function selectDraw(page: Page, lottery: string): Promise<void> {
  await page.locator('.draw-picker label', { hasText: lottery }).first().click();
}

/** Fills one schedule step (open / cutoff / draw) of the draw form with the Santo Domingo time `minutes` after `at`. */
export async function fillMoment(scope: Page | Locator, moment: 'open' | 'cutoff' | 'draw', at: number, minutes: number): Promise<void> {
  const value = sdLocalInput(at, minutes);
  await scope.getByTestId(`${moment}-date`).fill(value.slice(0, 10));
  await scope.getByTestId(`${moment}-time`).fill(value.slice(11, 16));
}
