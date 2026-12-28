// `pnpm demo:data`: fills the LOCAL development database with a realistic business day, through the
// real API (every entry passes the same rules as a click in the app), and checks what it adds.
//
// Adds: 4 lotteries, 3 branches, 4 sellers, 5 draws (one with results and payments, two on sale, one
// closed early, one draft) and 26 tickets across 6 sellers. Checks as it goes: every create succeeds;
// the refusals that must happen do (duplicate name, short password, number limit, sale after cut-off,
// sale on a closed draw, paying twice, paying a losing ticket, correcting results after a payment);
// the totals agree (draw list, winners, report by seller and branch, a seller's own sales); and the
// quiniela prizes match the payout table worked out by hand. Exits 1 on any failed check.
//
// Local only: refuses an API that is not on this machine. Uses the local development password, which
// never exists on the demo server (Phase 7: every demo account there has its own random password).
// Running it again adds another day's worth of draws and tickets; lotteries, branches and sellers that
// already exist are reused.

const BASE = process.env.API_URL ?? 'http://localhost:3000';
const host = new URL(BASE).hostname;
if (!['localhost', '127.0.0.1', '::1'].includes(host)) {
  console.error(`Refusing: ${host} is not this machine. demo:data only fills a local development database.`);
  process.exit(1);
}
const PASSWORD = 'demo1234'; // local development accounts only

const PAYOUTS = {
  single: { first: '60', second: '8', third: '4' },
  pair: { firstSecond: '1000', firstThird: '1000', secondThird: '100' },
  triple: { all: '20000', twoOfThree: '100', twoOfThreeEnabled: true },
};
const BET = ['SINGLE', 'PAIR', 'TRIPLE'];
const cents = (pesos) => String(BigInt(pesos) * 100n);
const rd = (c) => `RD$${(BigInt(c) / 100n).toLocaleString('en-US')}`;

let passed = 0;
let failed = 0;
function check(ok, what, detail = '') {
  if (ok) passed += 1;
  else failed += 1;
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}${detail ? ` (${detail})` : ''}`);
}

/** One logged-in user with its own session cookie. */
class Session {
  constructor(username) {
    this.username = username;
    this.cookie = '';
    this.serverNow = Date.now();
  }
  async call(method, path, body) {
    const res = await fetch(BASE + path, {
      method,
      headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(this.cookie ? { cookie: this.cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) this.cookie = setCookie.split(';')[0];
    const date = res.headers.get('date');
    if (date) this.serverNow = Date.parse(date);
    const text = await res.text();
    const json = text ? JSON.parse(text) : null;
    return { status: res.status, json, code: json?.error?.code };
  }
  static async login(username) {
    const s = new Session(username);
    const r = await s.call('POST', '/api/auth/login', { username, password: PASSWORD });
    if (r.status !== 200) throw new Error(`login ${username}: HTTP ${r.status} ${r.code ?? ''}`);
    return s;
  }
}

/** Creates a record, or reuses the existing one on a second run (ALREADY_EXISTS). */
async function ensure(label, create, find) {
  const r = await create();
  if (r.status === 201) {
    check(true, `created ${label}`);
    return r.json;
  }
  if (r.status === 409 && r.code === 'ALREADY_EXISTS') {
    console.log(`  --   ${label} already there, reused`);
    return find();
  }
  check(false, `created ${label}`, `HTTP ${r.status} ${r.code ?? ''}`);
  throw new Error(`cannot continue without ${label}`);
}

const iso = (ms) => new Date(ms).toISOString();
/** The Santo Domingo calendar date of an instant (the draw list groups draws by their opening date). */
const drDate = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santo_Domingo' }).format(new Date(ms));
/** Start of today in Santo Domingo (UTC−4 all year, no daylight saving). */
const startOfToday = (now) => Date.parse(`${drDate(now)}T00:00:00-04:00`);

async function createDraw(admin, lotteryId, { openIn, cutoffIn, drawIn, totalLimit = cents(200000), open = true }) {
  const now = admin.serverNow;
  // Opened "hours ago", but never before today's midnight, so a run just after midnight still fills today.
  const openAt = Math.max(now + openIn, startOfToday(now) + MIN);
  const r = await admin.call('POST', '/api/draws', {
    lotteryId,
    openAt: iso(openAt),
    cutoffAt: iso(now + cutoffIn),
    drawAt: iso(now + drawIn),
    payouts: PAYOUTS,
    defaultLimits: { SINGLE: cents(1000), PAIR: cents(500), TRIPLE: cents(200) },
    totalLimit,
  });
  check(r.status === 201, 'draw created', `HTTP ${r.status} ${r.code ?? ''}`);
  const id = r.json.draw.id;
  if (open) {
    const o = await admin.call('POST', `/api/draws/${id}/open`);
    check(o.status === 200, 'draw opened', `HTTP ${o.status} ${o.code ?? ''}`);
  }
  return id;
}

/** Sells a ticket; lines are [numbers, pesos]. Records the stake so the totals can be checked later. */
const ledger = []; // { drawId, seller, code, stake (centavos bigint), lines }
async function sell(seller, drawId, lines) {
  const r = await seller.call('POST', '/api/tickets', {
    drawId,
    idempotencyKey: crypto.randomUUID(),
    lines: lines.map(([numbers, pesos]) => ({ betType: BET[numbers.length - 1], numbers, stake: cents(pesos) })),
  });
  const stake = lines.reduce((sum, [, pesos]) => sum + BigInt(cents(pesos)), 0n);
  const shown = lines.map(([n, p]) => `${n.map((x) => String(x).padStart(2, '0')).join('-')}/${p}`).join(' ');
  check(r.status === 201, `${seller.username} sells ${shown}`, r.status === 201 ? `${r.json.ticket.code}, ${rd(stake)}` : `HTTP ${r.status} ${r.code ?? ''}`);
  if (r.status !== 201) return null;
  ledger.push({ drawId, seller: seller.username, code: r.json.ticket.code, stake, lines });
  return r.json.ticket.code;
}

async function refused(what, expectedCode, call) {
  const r = await call();
  check(r.status >= 400 && r.status < 500 && (!expectedCode || r.code === expectedCode), `refused: ${what}`, `HTTP ${r.status} ${r.code ?? ''}`);
  return r;
}

const sum = (rows) => rows.reduce((a, t) => a + t.stake, 0n);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const MIN = 60_000;

// ---------------------------------------------------------------------------------------------------
console.log(`demo:data against ${BASE}`);
const admin = await Session.login('admin');

console.log('\nDirectory');
const LOTTERIES = ['Lotería Aurora', 'Lotería Brisa', 'Lotería Coral', 'Lotería Estrella'];
const lotteryId = {};
const listLotteries = async () => (await admin.call('GET', '/api/lotteries')).json.lotteries;
for (const name of LOTTERIES) {
  await ensure(`lottery ${name}`, () => admin.call('POST', '/api/lotteries', { name }), async () => (await listLotteries()).find((l) => l.name === name));
}
for (const l of await listLotteries()) lotteryId[l.name] = l.id;
await refused('a second lottery with the same name', 'ALREADY_EXISTS', () => admin.call('POST', '/api/lotteries', { name: 'Lotería Aurora' }));

const BRANCHES = [
  ['SUC-02', 'Santiago Centro'],
  ['SUC-03', 'La Romana'],
  ['SUC-04', 'Punta Cana'],
];
const listBranches = async () => (await admin.call('GET', '/api/branches')).json.branches;
for (const [code, name] of BRANCHES) {
  await ensure(`branch ${code} ${name}`, () => admin.call('POST', '/api/branches', { code, name }), async () => (await listBranches()).find((b) => b.code === code));
}
const branchId = {};
for (const b of await listBranches()) branchId[b.code] = b.id;

const SELLERS = [
  ['María Pérez', 'maria.perez', 'SUC-02'],
  ['José Rodríguez', 'jose.rodriguez', 'SUC-02'],
  ['Ana Martínez', 'ana.martinez', 'SUC-03'],
  ['Luis Gómez', 'luis.gomez', 'SUC-04'],
];
for (const [displayName, username, code] of SELLERS) {
  await ensure(
    `seller ${username} (${code})`,
    () => admin.call('POST', '/api/sellers', { displayName, username, password: PASSWORD, branchId: branchId[code] }),
    async () => (await admin.call('GET', '/api/sellers')).json.sellers.find((s) => s.username === username),
  );
}
await refused('a seller with a 7-character password', 'INVALID_REQUEST', () =>
  admin.call('POST', '/api/sellers', { displayName: 'Prueba Corta', username: 'prueba.corta', password: 'abc1234', branchId: branchId['SUC-02'] }),
);

const s = {};
for (const u of ['vendedor.a', 'vendedor.b', ...SELLERS.map((x) => x[1])]) s[u] = await Session.login(u);
const [maria, jose, ana, luis, va, vb] = ['maria.perez', 'jose.rodriguez', 'ana.martinez', 'luis.gomez', 'vendedor.a', 'vendedor.b'].map((u) => s[u]);

// Aurora first: its cut-off is two minutes away, so its tickets are sold now and its results entered
// at the end, once the cut-off has passed.
console.log('\nLotería Aurora: on sale for two minutes, then results 23-45-07');
const aurora = await createDraw(admin, lotteryId['Lotería Aurora'], { openIn: -120 * MIN, cutoffIn: 2 * MIN, drawIn: 3 * MIN });
const a1 = await sell(maria, aurora, [[[23], 10], [[50], 5]]);
const a2 = await sell(jose, aurora, [[[45], 5]]);
const a3 = await sell(ana, aurora, [[[7], 20]]);
await sell(luis, aurora, [[[23, 45], 5], [[11], 10]]);
await sell(va, aurora, [[[23, 45, 7], 2]]);
const lost = await sell(vb, aurora, [[[88], 10], [[13, 31], 5]]);
await sell(maria, aurora, [[[99], 20]]);
await sell(jose, aurora, [[[45, 7], 3], [[23], 5]]);
await sell(ana, aurora, [[[1], 10], [[64], 10]]); // numbers run 1–99 (RULES B-4)
await sell(luis, aurora, [[[7], 15], [[19, 91], 4]]);

console.log('\nLotería Brisa: on sale for eight hours; 07 limited to RD$300 and sold to 90 %');
const brisa = await createDraw(admin, lotteryId['Lotería Brisa'], { openIn: -90 * MIN, cutoffIn: 8 * 60 * MIN, drawIn: 8 * 60 * MIN + 10 * MIN });
const kl = await admin.call('PUT', `/api/draws/${brisa}/limits/keys`, { betType: 'SINGLE', numbers: [7], limit: cents(300) });
check(kl.status === 200, 'limit for quiniela 07 set to RD$300', `HTTP ${kl.status} ${kl.code ?? ''}`);
await sell(maria, brisa, [[[7], 100], [[12, 34], 10]]);
await sell(jose, brisa, [[[7], 100], [[21], 25]]);
await sell(ana, brisa, [[[7], 70]]);
await sell(luis, brisa, [[[33], 50], [[5, 15, 25], 3]]);
await sell(va, brisa, [[[68], 40], [[68, 86], 10]]);
await sell(vb, brisa, [[[12], 30]]);
await sell(maria, brisa, [[[44], 20], [[1, 2], 5]]);
await sell(jose, brisa, [[[90], 15], [[9], 15]]);
const before = sum(ledger.filter((t) => t.drawId === brisa));
await refused('RD$50 more on 07 (only RD$30 left)', 'LIMIT_EXCEEDED', () =>
  ana.call('POST', '/api/tickets', { drawId: brisa, idempotencyKey: crypto.randomUUID(), lines: [{ betType: 'SINGLE', numbers: [7], stake: cents(50) }] }),
);

console.log('\nLotería Coral: on sale for three hours, total limit RD$1,000');
const coral = await createDraw(admin, lotteryId['Lotería Coral'], { openIn: -60 * MIN, cutoffIn: 3 * 60 * MIN, drawIn: 3 * 60 * MIN + 10 * MIN, totalLimit: cents(1000) });
await sell(vb, coral, [[[17], 100], [[17, 71], 20]]);
await sell(va, coral, [[[3], 150]]);
await sell(luis, coral, [[[56], 80], [[2, 4, 6], 5]]);
await sell(ana, coral, [[[29], 60]]);
await sell(maria, coral, [[[81], 100], [[81, 18], 25]]);

console.log('\nLotería Estrella: sold, then sales closed early (waiting for results)');
const estrella = await createDraw(admin, lotteryId['Lotería Estrella'], { openIn: -60 * MIN, cutoffIn: 8 * 60 * MIN, drawIn: 8 * 60 * MIN + 10 * MIN });
await sell(jose, estrella, [[[14], 25]]);
await sell(vb, estrella, [[[38], 40], [[38, 83], 10]]);
await sell(luis, estrella, [[[60], 30]]);
const closed = await admin.call('POST', `/api/draws/${estrella}/close`);
check(closed.status === 200 && closed.json?.draw?.status === 'CLOSED', 'sales closed early', `HTTP ${closed.status} ${closed.json?.draw?.status ?? closed.code ?? ''}`);
await refused('a sale on the closed draw', undefined, () =>
  luis.call('POST', '/api/tickets', { drawId: estrella, idempotencyKey: crypto.randomUUID(), lines: [{ betType: 'SINGLE', numbers: [1], stake: cents(5) }] }),
);

console.log('\nLotería Coral (second draw): draft for later, not open yet');
await createDraw(admin, lotteryId['Lotería Coral'], { openIn: 9 * 60 * MIN, cutoffIn: 12 * 60 * MIN, drawIn: 12 * 60 * MIN + 10 * MIN, open: false });

// --- Aurora results, once its cut-off has passed ------------------------------------------------------
console.log('\nLotería Aurora: waiting for the cut-off, then results');
const auroraDraw = (await admin.call('GET', `/api/draws/${aurora}`)).json.draw;
const wait = Date.parse(auroraDraw.cutoffAt) - admin.serverNow + 1500;
if (wait > 0) {
  console.log(`  ..   ${Math.ceil(wait / 1000)} s to the cut-off`);
  await sleep(wait);
}
await refused('a sale after the cut-off', 'CUTOFF_PASSED', () =>
  maria.call('POST', '/api/tickets', { drawId: aurora, idempotencyKey: crypto.randomUUID(), lines: [{ betType: 'SINGLE', numbers: [5], stake: cents(5) }] }),
);
const preview = await admin.call('POST', `/api/draws/${aurora}/results/preview`, { results: [23, 45, 7] });
if (preview.status === 200) preview.json = preview.json.preview;
check(preview.status === 200, 'results preview', preview.status === 200 ? `${preview.json.winningTickets} of ${preview.json.tickets} win, ${rd(preview.json.totalPayout)}` : `HTTP ${preview.status} ${preview.code ?? ''}`);
const saved = await admin.call('PUT', `/api/draws/${aurora}/results`, { results: [23, 45, 7] });
check(saved.status === 200, 'results saved', `HTTP ${saved.status} ${saved.code ?? ''}`);

console.log('\nPayments');
const prizeOf = async (code) => (await admin.call('GET', `/api/tickets/${code}`)).json.ticket.prize;
// Worked out by hand from the payout table: quiniela pays ×60 / ×8 / ×4 for 1st / 2nd / 3rd.
check((await prizeOf(a1)) === cents(600), 'prize of 23 at RD$10 is RD$600 (1st ×60; 50 loses)');
check((await prizeOf(a2)) === cents(40), 'prize of 45 at RD$5 is RD$40 (2nd ×8)');
check((await prizeOf(a3)) === cents(80), 'prize of 07 at RD$20 is RD$80 (3rd ×4)');
const paid = [];
for (const [who, code] of [
  [maria, a1],
  [ana, a3],
  [admin, a2],
]) {
  const r = await who.call('POST', `/api/tickets/${code}/pay`);
  check(r.status === 200, `${who.username} pays ${code}`, `HTTP ${r.status} ${r.code ?? ''}`);
  if (r.status === 200) paid.push(BigInt(await prizeOf(code)));
}
await refused('paying the same ticket twice', 'ALREADY_PAID', () => jose.call('POST', `/api/tickets/${a1}/pay`));
await refused('paying a losing ticket', 'NOT_A_WINNER', () => vb.call('POST', `/api/tickets/${lost}/pay`));
await refused('correcting results after a payment', 'RESULTS_LOCKED_PAID', () => admin.call('PUT', `/api/draws/${aurora}/results`, { results: [1, 2, 3] }));

// --- Totals agree everywhere -------------------------------------------------------------------------
console.log('\nTotals');
for (const [name, id] of [
  ['Aurora', aurora],
  ['Brisa', brisa],
  ['Coral', coral],
  ['Estrella', estrella],
]) {
  const date = drDate(Date.parse((await admin.call('GET', `/api/draws/${id}`)).json.draw.openAt));
  const d = (await admin.call('GET', `/api/draws?date=${date}`)).json.draws.find((x) => x.id === id);
  const mine = sum(ledger.filter((t) => t.drawId === id));
  check(d !== undefined && BigInt(d.total.consumed) === mine, `draw list ${date}: ${name} sold ${rd(mine)}`, d ? `listed ${rd(d.total.consumed)}` : 'not in the list');
}
check(sum(ledger.filter((t) => t.drawId === brisa)) === before, 'the refused sale added nothing to Brisa');
const brisaLimits = (await admin.call('GET', `/api/draws/${brisa}/limits`)).json;
const k07 = JSON.stringify(brisaLimits).match(/"numbers":\[7\][^}]*"consumed":"(\d+)"/);
check(k07 !== null && k07[1] === cents(270), 'Brisa: 07 used RD$270 of RD$300', k07 ? rd(k07[1]) : 'not found');

const winners = (await admin.call('GET', `/api/draws/${aurora}/winners`)).json.totals;
check(winners.winningTickets === preview.json.winningTickets, `winners: ${winners.winningTickets} tickets, as in the preview`);
check(winners.totalPayout === preview.json.totalPayout, `winners: total ${rd(winners.totalPayout)}, as in the preview`);
const paidSum = paid.reduce((a, b) => a + b, 0n);
check(BigInt(winners.paid) === paidSum, `winners: paid ${rd(winners.paid)}`, `expected ${rd(paidSum)}`);
check(BigInt(winners.paid) + BigInt(winners.unpaid) === BigInt(winners.totalPayout), 'winners: paid + pending = total');

const report = (await admin.call('GET', `/api/draws/${aurora}/report`)).json;
const auroraTickets = ledger.filter((t) => t.drawId === aurora);
check(report.total.tickets === auroraTickets.length, `report: ${report.total.tickets} tickets`, `expected ${auroraTickets.length}`);
check(BigInt(report.total.sales) === sum(auroraTickets), `report: sales ${rd(report.total.sales)}`, `expected ${rd(sum(auroraTickets))}`);
check(report.total.prizes === winners.totalPayout && report.total.prizesPaid === winners.paid, 'report: prizes and prizes paid match the winners');
check(BigInt(report.total.net) === BigInt(report.total.sales) - BigInt(report.total.prizes), `report: net ${report.total.net.startsWith('-') ? '−' : ''}${rd(report.total.net.replace('-', ''))} = sales − prizes`);
check(report.totalsAgree === true, 'report: seller and branch totals agree');
const bySellerSales = {};
for (const t of auroraTickets) bySellerSales[t.seller] = (bySellerSales[t.seller] ?? 0n) + t.stake;
const displayOf = { 'maria.perez': 'María Pérez', 'jose.rodriguez': 'José Rodríguez', 'ana.martinez': 'Ana Martínez', 'luis.gomez': 'Luis Gómez', 'vendedor.a': 'Vendedor A', 'vendedor.b': 'Vendedor B' };
for (const [u, amount] of Object.entries(bySellerSales)) {
  const row = report.bySeller.find((r) => r.sellerName === displayOf[u]);
  check(row !== undefined && BigInt(row.sales) === amount, `report: ${displayOf[u]} sold ${rd(amount)}`, row ? `report says ${rd(row.sales)}` : 'row missing');
}

const mySales = (await maria.call('GET', `/api/my/tickets?drawId=${brisa}`)).json.totals;
const mariaBrisa = ledger.filter((t) => t.drawId === brisa && t.seller === 'maria.perez');
check(mySales.tickets === mariaBrisa.length && BigInt(mySales.totalStake) === sum(mariaBrisa), `María's own sales on Brisa: ${mySales.tickets} tickets, ${rd(mySales.totalStake)}`);

console.log(`\n${ledger.length} tickets sold. Checks: ${passed} passed, ${failed} failed.`);
process.exit(failed === 0 ? 0 : 1);
