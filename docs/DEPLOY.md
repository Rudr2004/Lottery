# Demo server: from a fresh server to a working URL

One Linux server runs everything with Docker Compose ([deploy/compose.yml](../deploy/compose.yml)):

| Service | What | Reachable from outside |
| --- | --- | --- |
| `db` | PostgreSQL 16, data in the `pgdata` volume | **No**: no published port; only `api` reaches it |
| `api` | Fastify API; runs pending migrations on start; **never seeds** | No: only Caddy reaches it |
| `web` | Caddy: serves the built web app, proxies `/api`, automatic HTTPS (Let's Encrypt) | Ports 80 and 443 |

Day-to-day commands go through [deploy/demo.sh](../deploy/demo.sh) (`up`, `reset`, `backup`,
`restore`, `check`, `status`, `logs`).

> Caveat: the Docker images and the Caddyfile were written for this phase but could not be built or
> run on the development machine (no virtualization). The same API, settings and web build were
> rehearsed natively (production settings, remote-mode e2e 10/10, `db:check` OK). The first `up` on
> the server is the first real build: run the smoke test (step 8) before the presentation.

## What you need

- A Linux VPS: **Ubuntu 24.04 LTS**, 2 GB RAM (1 GB is not enough to build), 1–2 vCPU, 20 GB disk.
- A domain or sub-domain, e.g. `demo.example.com`, and access to its DNS.
- SSH access to the server as a user with `sudo`.

## 1. DNS

Create an **A record**: `demo.example.com` → the server's public IPv4 address (and an AAAA record if
the server has IPv6). Wait until `nslookup demo.example.com` returns that address: Caddy needs it to
obtain the HTTPS certificate.

## 2. Firewall (only SSH, HTTP, HTTPS)

```sh
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw allow 443/udp
sudo ufw enable
```

If the provider has its own firewall (security group), open the same ports there. Note that Docker
bypasses `ufw` for published ports; that is why only `web` publishes ports (80/443) and `db` and
`api` publish none.

## 3. Docker

```sh
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker "$USER"
exit   # log in again so the group applies
docker compose version   # must print v2.x
```

## 4. The code

```sh
git clone <your repository URL> lottery-poc
cd lottery-poc
```

(Without a git host: from your PC, `scp -r lottery-poc user@server:` — skip `node_modules`.)

## 5. Settings: `deploy/.env` (never committed)

```sh
cp deploy/env.example deploy/.env
openssl rand -hex 24          # copy the output into POSTGRES_PASSWORD
nano deploy/.env              # set DOMAIN, POSTGRES_PASSWORD, BUSINESS_NAME
chmod 600 deploy/.env
```

`deploy/.env` is in `.gitignore`. Fixed in `compose.yml`, no action needed:

- **`COOKIE_SECURE=1`**: the session cookie is only sent over HTTPS.
- **`TRUST_PROXY=1`**: the API takes the client IP from Caddy's `X-Forwarded-For`. This is safe only
  because the API has no published port. Without it every request would carry Caddy's IP and the
  login limit (5 failures per minute per username + IP) would let anyone lock a seller out. Never
  set it where the API is directly reachable: clients could forge the header.
- **`MIGRATE_ON_START=1`**: pending SQL migrations run when the API starts.
- **`DEMO_DATABASE=1`**: marks this database as sample data, which allows `deploy/demo.sh reset`.
- **`BUSINESS_NAME`**: printed at the top of every ticket (1–40 characters; default "Banca Demo").

## 6. Start

```sh
deploy/demo.sh up
```

The first build takes a few minutes. `deploy/demo.sh logs` should show
`Migrations applied: 0001_schema, …` from `api` and a certificate obtained for your domain from `web`.

## 7. Demo data and passwords

```sh
deploy/demo.sh reset
```

Creates the accounts `admin`, `vendedor.a`, `vendedor.b`, each with **its own random password,
printed once** (write them down; run `reset` again for new ones), and a **Lotería Demo** draw on
sale now with its cut-off in 4 hours (`deploy/demo.sh reset 90` for 90 minutes). It wipes all data:
run it between rehearsals and right before the presentation. Open `https://demo.example.com` and log
in as `admin`.

## 8. Smoke test against the deployed URL

From your PC, in the repository (with `pnpm install` done and Chrome installed). It creates extra
sample data, so reset afterwards.

1. On the server: `deploy/demo.sh reset` and note the three passwords.
2. On your PC:

   PowerShell:
   ```powershell
   $env:E2E_BASE_URL = 'https://demo.example.com'
   $env:E2E_PASSWORDS = 'admin=PASS1,vendedor.a=PASS2,vendedor.b=PASS3'
   pnpm e2e
   Remove-Item Env:E2E_BASE_URL, Env:E2E_PASSWORDS
   ```
   bash:
   ```sh
   E2E_BASE_URL=https://demo.example.com E2E_PASSWORDS='admin=PASS1,vendedor.a=PASS2,vendedor.b=PASS3' pnpm e2e
   ```
   Expected: `10 passed`. In remote mode no local servers are started, the test times follow the
   server's clock, and the local `db:check` is skipped (step 3 does it on the server).
3. On the server: `deploy/demo.sh check` → `Invariants 1-7: OK`.
4. On the server: `deploy/demo.sh reset` (new passwords; the test data is gone).

## 9. Backup before the presentation

```sh
deploy/demo.sh backup                       # → backups/lottery-<UTC time>.dump
scp user@server:lottery-poc/backups/*.dump .   # optional: keep a copy off the server
deploy/demo.sh restore backups/lottery-20261228-130000.dump   # replaces all data with the dump
```

## 10. Update to a new version

```sh
git pull
deploy/demo.sh up        # rebuilds; new migrations run on start; data is kept
```

## Printer setup (80 mm thermal printer)

- Install the printer driver with an 80 mm roll paper size and make it the default printer.
- In Chrome's print dialog choose that printer, margins "None" or "Default", scale 100 %. The app
  sets the page to 80 mm × the ticket's height and zero margins, so Chrome prints no header or footer.
- **The printed content is exactly 72 mm wide (80 mm minus 4 mm on each side).** If a printer cuts
  off the right edge, increase the side margins.
- For a counter without the dialog, Chrome can be started with `--kiosk-printing` (prints straight to
  the default printer); not used in the POC.
- Sample output: [docs/print-samples/](print-samples/).

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Browser shows a certificate error | DNS must point at the server and ports 80/443 must be open; then `docker compose -f deploy/compose.yml restart web` and read `deploy/demo.sh logs`. |
| `set POSTGRES_PASSWORD in deploy/.env` | `deploy/.env` is missing or the value is empty. |
| `reset` says "Refusing" | It runs inside the `api` container, where `DEMO_DATABASE=1`; use `deploy/demo.sh reset`, not a bare `pnpm`. |
| Changed `POSTGRES_PASSWORD` after the first start | The database keeps the first password. For a demo server: `docker compose -f deploy/compose.yml down -v` (deletes all data), then `up` and `reset`. |
| Build stops with "Killed" | Not enough memory: use 2 GB RAM or add swap. |
