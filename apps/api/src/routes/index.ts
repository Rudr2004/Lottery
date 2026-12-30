import type { RulesSettings } from '@lottery/rules-core';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type { Database } from '../db/schema';
import { clearSessionCookie, currentUser, requireRole, SESSION_COOKIE, setSessionCookie } from '../http/auth-plugin';
import { loginGuard, ticketCodeGuard, type RateLimits } from '../http/rate-limits';
import {
  betTypeParams,
  branchBody,
  cancelBody,
  codeParams,
  drawBody,
  scheduleBody,
  drawListQuery,
  idParams,
  keyLimitBody,
  languageBody,
  limitBody,
  loginBody,
  lotteryBody,
  managerBody,
  managerPatchBody,
  myTicketsQuery,
  parse,
  resultsBody,
  saleBody,
  sellerBody,
  sellerPatchBody,
  teamQuery,
} from '../http/schemas';
import { login, logout, setLanguage } from '../services/auth';
import { createBranch, createLottery, createManager, createSeller, listBranches, listLotteries, listManagers, listSellers, setManagerActive, updateSeller } from '../services/directory';
import { cancelTicket } from '../services/cancel';
import { teamOverview } from '../services/team';
import { changeDrawStatus, createDraw, deleteDraw, drawsOpenForSale, getDraw, listDraws, sellerDraws, updateDraw, updateDrawSchedule } from '../services/draws';
import { limitUsage, setDefaultLimit, setKeyLimit, setTotalLimit } from '../services/limits';
import { payTicket } from '../services/payment';
import { drawNumberExposure, drawReport, drawWatch, drawWinners } from '../services/report';
import { enterResults, previewResults, resultsSummary } from '../services/results';
import { sellTicket } from '../services/sale';
import { printTicket, ticketPrints } from '../services/prints';
import { sellerTickets, ticketByCode } from '../services/tickets';

export interface RouteDeps {
  readonly db: Kysely<Database>;
  readonly settings: RulesSettings;
  readonly cookieSecure: boolean;
  readonly rateLimits: RateLimits;
  readonly businessName: string;
}

const ADMIN = requireRole('ADMIN');
const SELLER = requireRole('SELLER');
const MANAGER = requireRole('MANAGER');
/** Any signed-in user, for their own session. */
const ANY_USER = requireRole('ADMIN', 'SELLER', 'MANAGER');
/** Who looks tickets up and pays them: an admin or a seller (managers only view and cancel). */
const DESK = requireRole('ADMIN', 'SELLER');

/**
 * Every endpoint, with the roles allowed to call it (the permission matrix). The server enforces
 * each one; hiding a button in the UI is never the only protection.
 */
export function registerRoutes(app: FastifyInstance, { db, settings, cookieSecure, rateLimits, businessName }: RouteDeps): void {
  const guardLogin = loginGuard(app, rateLimits);
  const guardTicketCode = ticketCodeGuard(app, rateLimits);

  // --- Session (C1, C2) -------------------------------------------------------------------------
  app.post('/api/auth/login', async (request, reply) => {
    const body = parse(loginBody, request.body);
    const { token, user } = await guardLogin(request, () => login(db, body.username, body.password));
    setSessionCookie(reply, token, cookieSecure);
    return { user };
  });
  app.post('/api/auth/logout', async (request, reply) => {
    const token = request.cookies[SESSION_COOKIE];
    if (token) await logout(db, token);
    clearSessionCookie(reply);
    return { ok: true };
  });
  app.get('/api/me', { preHandler: ANY_USER }, (request) => Promise.resolve({ user: currentUser(request) }));
  app.put('/api/me/language', { preHandler: ANY_USER }, async (request) => {
    const { language } = parse(languageBody, request.body);
    await setLanguage(db, currentUser(request).id, language);
    return { language };
  });

  // --- Directory: lotteries, branches, sellers (A1, A4, A5) -------------------------------------
  app.get('/api/lotteries', { preHandler: ADMIN }, async () => ({ lotteries: await listLotteries(db) }));
  app.post('/api/lotteries', { preHandler: ADMIN }, async (request, reply) => {
    const { name } = parse(lotteryBody, request.body);
    return reply.code(201).send({ lottery: await createLottery(db, name) });
  });
  app.get('/api/branches', { preHandler: ADMIN }, async () => ({ branches: await listBranches(db) }));
  app.post('/api/branches', { preHandler: ADMIN }, async (request, reply) => {
    const { code, name } = parse(branchBody, request.body);
    return reply.code(201).send({ branch: await createBranch(db, code, name) });
  });
  app.get('/api/sellers', { preHandler: ADMIN }, async () => ({ sellers: await listSellers(db) }));
  app.post('/api/sellers', { preHandler: ADMIN }, async (request, reply) => {
    const body = parse(sellerBody, request.body);
    return reply.code(201).send({ seller: await createSeller(db, body) });
  });
  app.patch('/api/sellers/:id', { preHandler: ADMIN }, async (request) => {
    const { id } = parse(idParams, request.params);
    return { seller: await updateSeller(db, id, parse(sellerPatchBody, request.body)) };
  });
  app.get('/api/managers', { preHandler: ADMIN }, async () => ({ managers: await listManagers(db) }));
  app.post('/api/managers', { preHandler: ADMIN }, async (request, reply) => {
    return reply.code(201).send({ manager: await createManager(db, parse(managerBody, request.body)) });
  });
  app.patch('/api/managers/:id', { preHandler: ADMIN }, async (request) => {
    const { id } = parse(idParams, request.params);
    const { active } = parse(managerPatchBody, request.body);
    return { manager: await setManagerActive(db, id, active) };
  });

  // --- Draws (A2) ---------------------------------------------------------------------------------
  app.get('/api/draws', { preHandler: ADMIN }, async (request) => {
    const { date } = parse(drawListQuery, request.query);
    return { draws: await listDraws(db, date) };
  });
  app.post('/api/draws', { preHandler: ADMIN }, async (request, reply) => {
    const body = parse(drawBody, request.body);
    return reply.code(201).send({ draw: await createDraw(db, body) });
  });
  app.get('/api/draws/:id', { preHandler: ADMIN }, async (request) => {
    const { id } = parse(idParams, request.params);
    return { draw: await getDraw(db, id) };
  });
  app.put('/api/draws/:id', { preHandler: ADMIN }, async (request) => {
    const { id } = parse(idParams, request.params);
    return { draw: await updateDraw(db, id, parse(drawBody, request.body)) };
  });
  // D-9: a DRAFT draw only.
  app.delete('/api/draws/:id', { preHandler: ADMIN }, async (request, reply) => {
    const { id } = parse(idParams, request.params);
    await deleteDraw(db, id);
    return reply.code(204).send();
  });
  // D-8: times only; an opened draw until its opening time.
  app.put('/api/draws/:id/schedule', { preHandler: ADMIN }, async (request) => {
    const { id } = parse(idParams, request.params);
    return { draw: await updateDrawSchedule(db, id, parse(scheduleBody, request.body)) };
  });
  app.post('/api/draws/:id/open', { preHandler: ADMIN }, async (request) => {
    const { id } = parse(idParams, request.params);
    return { draw: await changeDrawStatus(db, id, 'OPEN') };
  });
  app.post('/api/draws/:id/close', { preHandler: ADMIN }, async (request) => {
    const { id } = parse(idParams, request.params);
    return { draw: await changeDrawStatus(db, id, 'CLOSE') };
  });

  // --- Limits (A3) --------------------------------------------------------------------------------
  app.get('/api/draws/:id/limits', { preHandler: ADMIN }, async (request) => {
    const { id } = parse(idParams, request.params);
    return limitUsage(db, id);
  });
  app.put('/api/draws/:id/limits/keys', { preHandler: ADMIN }, async (request) => {
    const { id } = parse(idParams, request.params);
    const body = parse(keyLimitBody, request.body);
    return setKeyLimit(db, id, body.betType, body.numbers, body.limit, settings);
  });
  app.put('/api/draws/:id/limits/defaults/:betType', { preHandler: ADMIN }, async (request) => {
    const { id, betType } = parse(betTypeParams, request.params);
    const { limit } = parse(limitBody, request.body);
    return setDefaultLimit(db, id, betType, limit, settings);
  });
  app.put('/api/draws/:id/limits/total', { preHandler: ADMIN }, async (request) => {
    const { id } = parse(idParams, request.params);
    const { limit } = parse(limitBody, request.body);
    return setTotalLimit(db, id, limit, settings);
  });

  // --- Results, winners, report (A6, A7, A8) ----------------------------------------------------
  app.post('/api/draws/:id/results/preview', { preHandler: ADMIN }, async (request) => {
    const { id } = parse(idParams, request.params);
    const { results } = parse(resultsBody, request.body);
    return { preview: await previewResults(db, id, results, settings) };
  });
  app.put('/api/draws/:id/results', { preHandler: ADMIN }, async (request) => {
    const { id } = parse(idParams, request.params);
    const { results } = parse(resultsBody, request.body);
    return enterResults(db, id, results, settings);
  });
  // Sales, prizes, profit or loss and bets by type for the results already entered (null before).
  app.get('/api/draws/:id/results/summary', { preHandler: ADMIN }, async (request) => {
    const { id } = parse(idParams, request.params);
    return { summary: await resultsSummary(db, id, settings) };
  });
  app.get('/api/draws/:id/winners', { preHandler: ADMIN }, async (request) => {
    const { id } = parse(idParams, request.params);
    return drawWinners(db, id, settings);
  });
  // D86: how much is bet on each number, for the admin entering results.
  app.get('/api/draws/:id/numbers', { preHandler: ADMIN }, async (request) => {
    const { id } = parse(idParams, request.params);
    return drawNumberExposure(db, id);
  });
  // D88: the owner's live watch screen, every number and combination across all shops.
  app.get('/api/draws/:id/watch', { preHandler: ADMIN }, async (request) => {
    const { id } = parse(idParams, request.params);
    return drawWatch(db, id, settings);
  });
  app.get('/api/draws/:id/report', { preHandler: ADMIN }, async (request) => {
    const { id } = parse(idParams, request.params);
    return drawReport(db, id);
  });

  // --- Selling (S1, S3) ---------------------------------------------------------------------------
  app.get('/api/sell/draws', { preHandler: SELLER }, () => drawsOpenForSale(db));
  app.post('/api/tickets', { preHandler: SELLER }, async (request, reply) => {
    const body = parse(saleBody, request.body);
    const { ticket, tickets, replayed } = await sellTicket(db, currentUser(request), body, settings);
    return reply.code(replayed ? 200 : 201).send({ ticket, tickets, replayed });
  });
  app.get('/api/my/draws', { preHandler: SELLER }, async (request) => ({ draws: await sellerDraws(db, currentUser(request).id) }));
  app.get('/api/my/tickets', { preHandler: SELLER }, async (request) => {
    const { drawId } = parse(myTicketsQuery, request.query);
    return sellerTickets(db, currentUser(request).id, drawId, settings);
  });

  // --- Tickets: view and pay (A9, S2, S4) -------------------------------------------------------
  app.get('/api/tickets/:code', { preHandler: ANY_USER }, async (request) => {
    const { code } = parse(codeParams, request.params);
    return { ticket: await guardTicketCode(request, () => ticketByCode(db, code, settings)) };
  });
  app.post('/api/tickets/:code/pay', { preHandler: DESK }, async (request) => {
    const { code } = parse(codeParams, request.params);
    return { ticket: await guardTicketCode(request, () => payTicket(db, currentUser(request), code, settings)) };
  });

  // --- Tickets: print and reprint (Phase 6) -------------------------------------------------------
  // The ticket's own seller or an admin; the first print is the original, every later one a copy.
  app.post('/api/tickets/:code/print', { preHandler: DESK }, async (request) => {
    const { code } = parse(codeParams, request.params);
    const printed = await guardTicketCode(request, () => printTicket(db, currentUser(request), code, settings));
    return { ...printed, business: { name: businessName } };
  });
  app.get('/api/tickets/:code/prints', { preHandler: ADMIN }, async (request) => {
    const { code } = parse(codeParams, request.params);
    return guardTicketCode(request, () => ticketPrints(db, code, settings));
  });

  // --- Cancel a ticket (C-10) and the manager's team (C-12) ---------------------------------------
  // A seller: their own ticket, within 10 minutes. A manager: their team's. An admin: any. Only while
  // the draw is still selling, never once paid; the stake goes back to the limits.
  app.post('/api/tickets/:code/cancel', { preHandler: ANY_USER }, async (request) => {
    const { code } = parse(codeParams, request.params);
    const body = parse(cancelBody, request.body ?? undefined);
    return { ticket: await guardTicketCode(request, () => cancelTicket(db, currentUser(request), code, body?.reason || null, settings)) };
  });
  app.get('/api/team', { preHandler: MANAGER }, async (request) => {
    const { drawId } = parse(teamQuery, request.query);
    return teamOverview(db, currentUser(request), drawId, settings);
  });
}
