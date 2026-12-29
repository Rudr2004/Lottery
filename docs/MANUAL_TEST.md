# Manual test script

How to test the app by hand: **part A** checks every page on its own; **part B** runs one complete business day across the admin and two sellers, with the exact amounts you should see. Part B is also recorded automatically: `pnpm walkthrough` drives the same steps through the screens and writes one screenshot per step plus a log to `docs/walkthrough/`.

## Before you start

- Local: `pnpm demo:reset` (wipes the dev database and seeds one draw open now), then `pnpm dev:api` and `pnpm dev:web`, and open <http://localhost:5173>.
- Accounts (local only): `admin`, `vendedor.a`, `vendedor.b`, password `demo1234`. On the demo server, use the passwords printed by `deploy/demo.sh reset`.
- Use two browser windows (or one normal and one private) so the admin and a seller are logged in at the same time.
- Test at 1366×768 (branch PC) and 768×1024 (tablet). At either size, no page should scroll sideways.
- Everything shown in the UI is in Spanish; switch to EN once (A14) to check the English side.

Mark each check ✅ or ❌, and note the screen and what you saw for every ❌.

---

## Part A — page by page

### A1 Login (`#/login`)
| # | Do | Expect |
|---|----|--------|
| 1 | Open the app logged out | Centred card with the business name ("Banca Demo"), Usuario and Contraseña fields, a large **Entrar** button; the cursor is already in Usuario |
| 2 | Wrong password, Entrar | Red box "Usuario o contraseña incorrectos."; you stay on the page |
| 3 | 5 wrong attempts within a minute | "Demasiados intentos fallidos. Espere n segundos e intente de nuevo." |
| 4 | Correct password | Admin lands on **Sorteos**; a seller lands on **Vender** |
| 5 | ES / EN under the card | The login page switches language |

### A2 Header (every page)
| # | Do | Expect |
|---|----|--------|
| 1 | Look at the top bar | Business name on the left; menu as pills with the current page filled blue; on the right the user ("Vendedor A · Vendedor · Sucursal Principal", or just "Administrador"), ES/EN and **Cerrar sesión** |
| 2 | Press Tab repeatedly | Every link and button gets a clearly visible blue focus ring |
| 3 | Cerrar sesión | Back to the login page; Back in the browser does not show private pages |

### A3 Admin · Sorteos (`#/admin/draws`)
| # | Do | Expect |
|---|----|--------|
| 1 | Open | Table for today's date: lottery, open, cut-off and draw times, a coloured status label, "Vendido RD$x / RD$y" with a bar |
| 2 | Change the date to a day with no draws | "No hay sorteos en esta fecha." card with a **Nuevo sorteo** button |
| 3 | Click anywhere on a row | Opens that draw |

### A4 Admin · Nuevo sorteo / Editar (`#/admin/draws/new`)
| # | Do | Expect |
|---|----|--------|
| 1 | Open | Defaults filled: payouts ×60 / ×8 / ×4, ×1000 / ×1000 / ×100, ×20000 / ×100; limits RD$20 per number per type; draw total RD$50,000. Times are Santo Domingo time |
| 2 | Draw time earlier than cut-off, Crear sorteo | Red box "Las horas deben cumplir: apertura < cierre ≤ sorteo." |
| 3 | Valid times, Crear sorteo | Draw page with a grey **Borrador** label and **Editar** + **Abrir sorteo** on the right |

### A5 Admin · Draw summary (`#/admin/draws/<id>`)
| # | Do | Expect |
|---|----|--------|
| 1 | Draft | Borrador label; Editar and **Abrir sorteo** at top right |
| 2 | Abrir sorteo | Label turns green **Abierto**; button becomes red-outlined **Cerrar ventas ahora**; cut-off shows "(Cierra en mm:ss)" counting down |
| 3 | Vendido card | "RD$x / RD$y (n%)"; with a small sale it reads "(<1%)" and the bar shows a sliver |
| 4 | Pagos table | Three rows (Quiniela, Palé, Tripleta) with the multipliers; note that payouts and times cannot change after opening |
| 5 | Cerrar ventas ahora | Confirmation "¿Cerrar las ventas de este sorteo ahora? No se puede deshacer." with **Sí** / **No**; No does nothing; Sí turns the label amber **Cerrado** and shows **Ingresar resultados** |

### A6 Admin · Límites tab
| # | Do | Expect |
|---|----|--------|
| 1 | Open | Draw total card with bar and "Nuevo límite"; three per-type limits side by side; "Límite para un número" card; "Uso por número" table |
| 2 | Set number 7 to RD$15 | Green "Límite guardado."; row "Quiniela 07 · propio" appears |
| 3 | After sales | Each row: limit, sold, available, % with a bar; amber from 80 %, red at 100 %; click "Número" or "% usado" to sort |
| 4 | Lower a limit below what is sold | Red box "… no puede ser menor que lo ya vendido (RD$x)" |
| 5 | Closed draw | Inputs disabled; note "Los límites ya no se pueden cambiar: las ventas de este sorteo terminaron." |

### A7 Admin · Resultados tab
| # | Do | Expect |
|---|----|--------|
| 1 | While still open, enter numbers, Revisar | Red box: results only after the cut-off |
| 2 | After closing: 1ra, 2da, 3ra, Revisar | Blue "Confirme los resultados" box: "Tickets ganadores: x de y · Total a pagar: RD$z"; nothing is saved yet |
| 3 | Confirmar y guardar | Green notice with winners and total; label **Con resultados**; a "Corregir resultados" form remains |
| 4 | After any prize is paid | Amber box: results can no longer be corrected (1 ticket paid, RD$x); no inputs |
| 5 | Any time (D86) | "Números más jugados" card under the form: numbers by total bet, highest first, with Jugadas, Quiniela / Palé / Tripleta, Total jugado (gold bar) and "Quiniela paga si sale 1ra"; top 10, "Ver todos (n)" for the rest; "Todavía no hay jugadas…" with no sales |
| 6 | Revisar some results | The numbers in them are marked green "En los resultados" in that card; after saving, the entered results stay marked |

### A8 Admin · Ganadores tab
| # | Do | Expect |
|---|----|--------|
| 1 | Open | Line "Tickets ganadores: n · Total: … · Pagado: … · Pendiente: …"; table of codes (monospace links), seller, prize, payment |
| 2 | Marcar pagado / after a seller pays | The row shows "Pagado por NAME el DATE"; Pagado and Pendiente update |

### A9 Admin · Reporte (menu) and Reporte tab
| # | Do | Expect |
|---|----|--------|
| 1 | Menu **Reporte** | Table of the day's draws; click a row to open its report |
| 2 | Draw report | "Por vendedor" and "Por sucursal" tables, amounts right-aligned, bold Total row; green line "Los totales por vendedor y por sucursal coinciden." |

### A10 Admin · Buscar ticket
| # | Do | Expect |
|---|----|--------|
| 1 | Type a code, Enter | Ticket page in a card: lottery, draw and status, sold at, seller; lines with possible prize; after results, a Premio column and the outcome line |
| 2 | Reimprimir (copia) | The print dialog opens; the "Impresiones" table gains a "Copia" row |
| 3 | The menu | **Buscar ticket** stays highlighted on the ticket page |

### A11 Admin · Loterías, Sucursales, Vendedores
| # | Do | Expect |
|---|----|--------|
| 1 | Add a lottery | "Guardado."; it appears in the table |
| 2 | Add a branch with code and name | Appears in the table; a duplicate code is refused: "Ya existe un registro con ese nombre o código." |
| 3 | Add a seller (password ≥ 8) | Appears with a green **Activo** label |
| 4 | Desactivar (red outline) | Label grey **Inactivo**; that seller can no longer log in; Activar restores |

### A12 Seller · Vender (`#/sell`)
| # | Do | Expect |
|---|----|--------|
| 1 | Open | Draw cards: lottery, draw time, large "CIERRA EN" countdown; amber under 10 min, red under 2 min |
| 2 | Click a card | Card turns blue; entry and the ticket panel appear; cursor in Números; panel says "Escribe un número y un monto"; **Vender ticket** disabled with "Agregue al menos una jugada." |
| 3 | Type `7` | A **QUINIELA** tag appears by the label; `7 12` → PALÉ, `7-12-34` → TRIPLETA |
| 4 | Tab, type an amount, Enter | Line added on the right: type, numbers in bold monospace, amount, possible prize per position, ✕; cursor back in Números |
| 5 | Quick amounts RD$5…RD$100 | Fill the amount field (they do not add a line by themselves) |
| 5a | Look under the quick amounts (D87) | **Premios si gana, por cada RD$1 jugado**: Quiniela, Palé, Tripleta, each with "Hasta RD$x" and the prize per position. Type an amount → the title says "jugando RD$x" and every prize is for that amount. Type `12 34` → the Palé box is outlined in gold |
| 6 | F9 or Ctrl+Enter | Sells (the button shows the F9 key) |
| 7 | A line over the limit | The line turns red with "Límite alcanzado. **Disponible: RD$x**"; nothing is sold; ✕ removes it |
| 8 | Wait for the countdown to reach 0 | The card greys out, then disappears; "Este sorteo cerró. Elija otro." |
| 9 | Tablet width | Draws, entry, then the ticket panel stacked; nothing scrolls sideways |

### A13 Seller · after a sale, Mis ventas, Pagar
| # | Do | Expect |
|---|----|--------|
| 1 | After selling | Print dialog; green banner "✓ Ticket vendido" with the code in large type, **Reimprimir (copia)** and **Nuevo ticket** (focused) |
| 2 | Enter | Back to Vender, same draw selected, cursor in Números |
| 3 | Mis ventas | Draw selector, totals line, table of own tickets (codes in monospace) with total, prize and status |
| 4 | Pagar | Large code field already focused |
| 5 | Winning code, Enter | Green card "Premio: RD$x" with the breakdown and a large **Pagar RD$x**; the ticket details beside it (below on a tablet) |
| 6 | Pagar RD$x | Green "Premio pagado: RD$x"; the code is selected, ready for the next one |
| 7 | Same code again | Amber "Ya fue pagado" — "Este ticket ya fue pagado por NAME el DATE" |
| 8 | Losing code | Grey "Sin premio" |
| 9 | Code from a draw without results | Grey "Esperando resultados" |
| 10 | Unknown code | Red "No encontrado"; repeated unknown codes are rate-limited |

### A14 Language
| # | Do | Expect |
|---|----|--------|
| 1 | Click EN on any page | The whole page, messages included, switches to English immediately |
| 2 | Log out and in again | The language is remembered per user |

---

## Part B — one business day (the workflow)

Start from `pnpm demo:reset`. Amounts below assume the default payouts and limits.

| Step | Who | Do | Expect |
|------|-----|----|--------|
| B1 | admin | Loterías → add **Lotería Real** | In the table |
| B2 | admin | Sorteos → Nuevo sorteo → Lotería Real, opens now, cut-off in 60 min, draw in 75 min → Crear sorteo | Borrador |
| B3 | admin | Abrir sorteo | Abierto, countdown on the cut-off |
| B4 | admin | Límites → number `7`, RD$15 → Guardar | "Quiniela 07 · propio", RD$15 |
| B5 | vendedor.a | Vender → Lotería Real → `7` RD$10, `7 12` RD$5 (quick amount), `7-12-34` RD$2 → F9 | Ticket 1, total **RD$17**; banner with the code; **write the code down** |
| B6 | vendedor.a | Enter (Nuevo ticket) → `7` RD$10 → Vender | Refused in the line: "Límite alcanzado. **Disponible: RD$5**" |
| B7 | vendedor.a | ✕ → `50` RD$3 → Ctrl+Enter | Ticket 2 (a loser later), RD$3; write the code down |
| B8 | vendedor.b (tablet) | Vender → Lotería Real → `12` RD$4 → Vender ticket | Ticket 3, RD$4 |
| B9 | admin | Sorteos | Lotería Real "RD$24 / RD$50,000" |
| B10 | admin | Draw → Límites | 07: RD$10 of RD$15 (66.66 %); 07-12 25 %; 12 20 %; 50 15 %; 07-12-34 10 % |
| B11 | admin | Resumen → Cerrar ventas ahora → Sí | Cerrado; on the sellers' screens the draw card disappears |
| B12 | admin | Ingresar resultados → 7, 12, 34 → Revisar | "Tickets ganadores: 2 de 3 · Total a pagar: **RD$45,632**" |
| B13 | admin | Confirmar y guardar | Con resultados |
| B14 | admin | Ganadores | Ticket 1 **RD$45,600** (600 + 5,000 + 40,000), ticket 3 **RD$32** (2da ×8); Pendiente RD$45,632 |
| B15 | admin | Reporte tab | Vendedor A: 2 tickets, RD$20, prizes RD$45,600; Vendedor B: 1, RD$4, RD$32; Total RD$24 / RD$45,632 / neto −RD$45,608; "Los totales … coinciden." |
| B16 | vendedor.b | Pagar → ticket 1 → **Pagar RD$45,600** | "Premio pagado: RD$45,600" (any seller can pay any ticket) |
| B17 | vendedor.b | Ticket 1 again | Amber: already paid by Vendedor B, with the time |
| B18 | vendedor.b | Ticket 2 | Grey "Sin premio" |
| B19 | vendedor.b | `ZZZZ-ZZZZ` | Red "No encontrado" |
| B20 | admin | Ganadores / Resultados | Ticket 1 paid; Pagado RD$45,600 · Pendiente RD$32; results can no longer be corrected |
| B21 | admin | Buscar ticket → ticket 1 | Paid line, Premio column, print history (original by Vendedor A) |
| B22 | vendedor.b | EN → Sell, My sales → ES → Cerrar sesión | English everywhere, then back; login page |

## Recording of part B

`pnpm walkthrough` (about 40 s; do not run it at the same time as `pnpm e2e`) produces `docs/walkthrough/01-login.png` … `44-logged-out.png` and `log.txt`. In a clean run the log lists only the expected refusals: the wrong password (401), the limit refusal (409) and the unknown code (404); `401 GET /api/me` lines are the session check before login. Any `PAGE ERROR`, `console.error` or `OVERFLOW` line is a bug.
