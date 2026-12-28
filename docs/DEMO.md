# Guion de la demostración (15 minutos)

*English version below.*

Datos de ejemplo únicamente. Todas las horas se muestran en hora de Santo Domingo.

## Antes de empezar (10 minutos antes)

1. En el servidor: `deploy/demo.sh backup` (copia de seguridad) y luego `deploy/demo.sh reset`.
   El reset imprime **una sola vez** la contraseña de `admin`, `vendedor.a` y `vendedor.b`: anótelas.
   Deja abierto el sorteo **Lotería Demo** (cierra en 4 horas, límite RD$20 por número y por tipo de jugada).
2. Abra tres ventanas, cada una con su propia sesión:
   - **Admin**: Chrome normal → inicie sesión como `admin`.
   - **Vendedor A**: Chrome incógnito → `vendedor.a`.
   - **Vendedor B**: otro navegador (Edge) o un segundo perfil de Chrome → `vendedor.b`.
3. Sorteo para el cierre: en la ventana Admin, **Sorteos → Nuevo sorteo**, lotería *Lotería Demo*,
   apertura = ahora, **cierre de ventas = dentro de 9 minutos**, hora del sorteo = 10 minutos
   después del cierre. Deje pagos y límites como vienen → **Crear sorteo** → **Abrir sorteo**.
   Empiece la presentación enseguida.
4. Idioma: todo en **ES** (botón arriba a la derecha).
5. Impresora: impresora térmica de 80 mm como predeterminada, o «Guardar como PDF» en el diálogo.

Resultado del guion: ganan **07** (1ra), **12** (2da) y **34** (3ra).

## 1. Vender (2 min) — Vendedor A

- **Clic:** *Vender* → elija la tarjeta **Lotería Demo** (el sorteo de 4 horas) → Números `07`, Tab, Monto `18`, Enter →
  Números `12 34`, Tab, Monto `5`, Enter → **Vender ticket** (o F9).
- **El cliente ve:** dos jugadas (quiniela y palé) con su posible premio, total RD$23. Al vender se abre
  el ticket con el aviso «Ticket vendido» y el diálogo de impresión: **imprímalo** (es el original). **Nuevo ticket** (o Enter) vuelve a Vender.
- **Diga:** «El vendedor escribe los números; el sistema reconoce quiniela, palé o tripleta y calcula el premio posible antes de vender.»

## 2. Límite: «Disponible: RD$2» (1,5 min) — Vendedor B

- **Clic:** *Vender* → **Lotería Demo** → `07`, Monto `5` → **Vender ticket**.
- **El cliente ve:** el ticket **no** se vende; la jugada queda marcada con
  «Límite alcanzado. Disponible: RD$2». Cambie el monto a `2` → **Vender ticket** → se vende.
  En el diálogo de impresión pulse **Cancelar**: la venta sigue hecha.
- **Diga:** «El límite por número se controla en tiempo real entre todas las sucursales: nadie puede vender por encima de lo que la banca acepta.»

## 3. Imprimir y reimprimir (COPIA) (2 min) — Vendedor A y Admin

- **Clic:** muestre el ticket impreso en el paso 1 (o el PDF). Luego, en Vendedor A: *Mis ventas* →
  abra el ticket → **Reimprimir (copia)**.
- **El cliente ve:** el original sin marca, con código grande y código de barras; la reimpresión dice
  **COPIA** y la hora de reimpresión. En Admin: *Buscar ticket* → mismo código → sección
  **Impresiones** con quién imprimió y cuándo.
- **Diga:** «Solo la primera impresión es el original; cada copia queda marcada y registrada, así se evita el fraude con tickets duplicados.»

## 4. Cierre de ventas (2 min) — Vendedor A

- **Clic:** *Vender* → elija el sorteo corto (el que cierra en pocos minutos) y muestre el contador
  **Cierra en**. Si faltan más de 2 minutos, en Admin abra ese sorteo → **Cerrar ventas ahora**.
- **El cliente ve:** al llegar a cero aparece «Este sorteo cerró. Elija otro.» y el sorteo desaparece
  de la lista; si intenta vender, el servidor lo rechaza.
- **Diga:** «A la hora de cierre el servidor deja de aceptar ventas, aunque la pantalla del vendedor esté atrasada.»

## 5. Resultados (2 min) — Admin

- **Clic:** *Sorteos* → fila de **Lotería Demo** (4 horas) → **Cerrar ventas ahora** (arriba a la derecha; confirmar) →
  **Ingresar resultados** → 1ra `07`, 2da `12`, 3ra `34` → **Revisar** → **Confirmar y guardar**.
- **El cliente ve:** antes de guardar, «Tickets ganadores: 2 de 2 · Total a pagar: RD$1,700».
  Pestaña **Ganadores**: ticket de A RD$1,580 (07 ×60 = RD$1,080 + palé 2da+3ra ×100 = RD$500) y ticket de B RD$120.
- **Diga:** «El administrador ve cuánto va a pagar antes de confirmar; los premios se calculan solos para todos los tickets.»

## 6. Pagar y rechazo de doble pago (2,5 min) — Vendedor B y Vendedor A

- **Clic:** copie el código del ticket de A (está en *Mis ventas* de A o en *Ganadores*). En **ambas**
  ventanas de vendedor: *Pagar* → pegue o escanee el código → **Buscar**: las dos muestran
  «Pagar RD$1,580». En Vendedor B pulse **Pagar RD$1,580**. Después, en Vendedor A, pulse **Pagar RD$1,580**.
- **El cliente ve:** B: «Premio pagado: RD$1,580». A: «Este ticket ya fue pagado por Vendedor B el …» con fecha y hora.
- **Diga:** «Dos cajeros con el mismo ticket al mismo tiempo: solo uno puede pagarlo, y el otro ve quién lo pagó y cuándo.»

## 7. Reporte (2 min) — Admin

- **Clic:** el sorteo → pestaña **Reporte**; luego menú **Reporte** (todos los sorteos del día).
- **El cliente ve:** por vendedor y por sucursal: ventas RD$25, premios RD$1,700, pagados RD$1,580, neto;
  y «Los totales por vendedor y por sucursal coinciden.»
- **Diga:** «Al cierre del día la banca sabe cuánto vendió y pagó cada vendedor y cada sucursal, y los totales siempre cuadran.»

## Si algo sale mal

| Problema | Qué hacer |
| --- | --- |
| No entra con la contraseña | Use la anotada en el reset. Si se perdió: `deploy/demo.sh reset` (borra todo y da contraseñas nuevas). Tras 5 intentos fallidos espere 1 minuto. |
| «No hay sorteos abiertos ahora» | `deploy/demo.sh reset` crea de nuevo el sorteo abierto (anote las contraseñas). |
| El sorteo corto ya cerró antes del paso 4 | Muestre la lista sin él y el mensaje; o cree otro con cierre en 2 minutos. |
| El diálogo de impresión no aparece | Botón **Imprimir** en la página del ticket. Si la impresora corta el borde, use «Guardar como PDF». |
| El vendedor B vendió por error más de RD$2 en el 07 | No es posible: el límite lo impide. Si se vendió otro número, siga con el guion; los montos del reporte cambian. |
| La página no carga | Recargue (F5). En el servidor: `deploy/demo.sh status`, luego `deploy/demo.sh logs`. |
| Datos mezclados de un ensayo | `deploy/demo.sh reset` y repita *Antes de empezar*. Para volver a la copia de seguridad: `deploy/demo.sh restore backups/<archivo>.dump`. |

---

# Demo script (15 minutes) — English

Sample data only. All times are shown in Santo Domingo time.

## Before you start (10 minutes ahead)

1. On the server: `deploy/demo.sh backup`, then `deploy/demo.sh reset`. The reset prints the
   passwords of `admin`, `vendedor.a` and `vendedor.b` **once**: write them down. It leaves the
   **Lotería Demo** draw open (cut-off in 4 hours; limit RD$20 per number and bet type).
2. Open three windows, each with its own session:
   - **Admin**: normal Chrome → log in as `admin`.
   - **Seller A**: Chrome incognito → `vendedor.a`.
   - **Seller B**: another browser (Edge) or a second Chrome profile → `vendedor.b`.
3. Draw for the cut-off: in Admin, **Sorteos → Nuevo sorteo**, lottery *Lotería Demo*, open = now,
   **cut-off = 9 minutes from now**, draw time = 10 minutes after the cut-off. Keep the payouts and
   limits as given → **Crear sorteo** → **Abrir sorteo**. Start the presentation right away.
4. Language: everything in **ES** (button at the top right).
5. Printer: the 80 mm thermal printer as default, or "Save as PDF" in the dialog.

Script outcome: **07** (1st), **12** (2nd) and **34** (3rd) win.

## 1. Sell (2 min) — Seller A

- **Click:** *Vender* → choose the **Lotería Demo** card (the 4-hour draw) → Numbers `07`, Tab, Amount `18`, Enter →
  Numbers `12 34`, Tab, Amount `5`, Enter → **Vender ticket** (or F9).
- **The client sees:** two lines (quiniela and palé) with their potential prize, total RD$23. After the
  sale the ticket opens with the "Ticket vendido" banner and the print dialog: **print it** (this is the original). **Nuevo ticket** (or Enter) goes back to Sell.
- **Say:** "The seller types the numbers; the system recognises quiniela, palé or tripleta and shows the potential prize before selling."

## 2. Limit: "Disponible: RD$2" (1.5 min) — Seller B

- **Click:** *Vender* → **Lotería Demo** → `07`, Amount `5` → **Vender ticket**.
- **The client sees:** the ticket is **not** sold; the line is marked "Límite alcanzado. Disponible: RD$2".
  Change the amount to `2` → **Vender ticket** → sold. In the print dialog press **Cancel**: the sale stands.
- **Say:** "The per-number limit is enforced in real time across all branches: nobody can sell more than the operator accepts."

## 3. Print and reprint (COPIA) (2 min) — Seller A and Admin

- **Click:** show the ticket printed in step 1 (or the PDF). Then in Seller A: *Mis ventas* → open the
  ticket → **Reimprimir (copia)**.
- **The client sees:** the original is unmarked, with the large code and barcode; the reprint says
  **COPIA** with the reprint time. In Admin: *Buscar ticket* → same code → **Impresiones** section
  showing who printed and when.
- **Say:** "Only the first print is the original; every copy is marked and logged, which stops fraud with duplicate tickets."

## 4. Cut-off (2 min) — Seller A

- **Click:** *Vender* → choose the short draw (closing in a few minutes) and show the **Cierra en**
  countdown. If more than 2 minutes remain, in Admin open that draw → **Cerrar ventas ahora**.
- **The client sees:** at zero, "Este sorteo cerró. Elija otro." appears and the draw leaves the list;
  any attempt to sell is refused by the server.
- **Say:** "At the cut-off the server stops accepting sales, even if a seller's screen is behind."

## 5. Results (2 min) — Admin

- **Click:** *Sorteos* → the **Lotería Demo** row (4-hour) → **Cerrar ventas ahora** (top right; confirm) →
  **Ingresar resultados** → 1st `07`, 2nd `12`, 3rd `34` → **Revisar** → **Confirmar y guardar**.
- **The client sees:** before saving, "Tickets ganadores: 2 de 2 · Total a pagar: RD$1,700".
  **Ganadores** tab: A's ticket RD$1,580 (07 ×60 = RD$1,080 + palé 2nd+3rd ×100 = RD$500), B's ticket RD$120.
- **Say:** "The administrator sees the total payout before confirming; prizes are computed for every ticket automatically."

## 6. Pay, then the double-pay refusal (2.5 min) — Seller B and Seller A

- **Click:** copy A's ticket code (from A's *Mis ventas* or *Ganadores*). In **both** seller windows:
  *Pagar* → paste or scan the code → **Buscar**: both show "Pagar RD$1,580". In Seller B press
  **Pagar RD$1,580**. Then in Seller A press **Pagar RD$1,580**.
- **The client sees:** B: "Premio pagado: RD$1,580". A: "Este ticket ya fue pagado por Vendedor B el …" with date and time.
- **Say:** "Two cashiers with the same ticket at the same moment: only one can pay it, and the other sees who paid and when."

## 7. Report (2 min) — Admin

- **Click:** the draw → **Reporte** tab; then the **Reporte** menu (all of the day's draws).
- **The client sees:** by seller and by branch: sales RD$25, prizes RD$1,700, paid RD$1,580, net;
  and "Los totales por vendedor y por sucursal coinciden."
- **Say:** "At the end of the day the operator knows what each seller and branch sold and paid, and the totals always agree."

## If something goes wrong

| Problem | What to do |
| --- | --- |
| A password does not work | Use the one written down at reset. If lost: `deploy/demo.sh reset` (wipes everything, new passwords). After 5 failed attempts wait 1 minute. |
| "No hay sorteos abiertos ahora" | `deploy/demo.sh reset` re-creates the open draw (write down the passwords). |
| The short draw closed before step 4 | Show the list without it and the message; or create another with a 2-minute cut-off. |
| The print dialog does not appear | **Imprimir** button on the ticket page. If the printer cuts the edge, use "Save as PDF". |
| Seller B sold a different number by mistake | Carry on; the report amounts change accordingly. (Selling more than RD$2 on 07 is impossible.) |
| A page does not load | Reload (F5). On the server: `deploy/demo.sh status`, then `deploy/demo.sh logs`. |
| Leftover data from a rehearsal | `deploy/demo.sh reset` and repeat *Before you start*. To go back to the backup: `deploy/demo.sh restore backups/<file>.dump`. |
