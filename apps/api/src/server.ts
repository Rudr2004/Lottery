import { buildApp } from './app';
import { loadConfig } from './config';
import { createDb, createPool } from './db/connection';
import { migrate } from './db/migrate';

async function main(): Promise<void> {
  const config = loadConfig(process.env);
  const pool = createPool(config.databaseUrl, { max: 20 });
  if (config.migrateOnStart) {
    // Production start-up: bring the schema up to date first. The seed never runs here.
    const ran = await migrate(pool);
    console.log(ran.length ? `Migrations applied: ${ran.join(', ')}` : 'Database schema is up to date.');
  }
  const db = createDb(pool);
  const app = buildApp({ db, logger: true, cookieSecure: config.cookieSecure, trustProxy: config.trustProxy, businessName: config.businessName, moneyUnit: config.moneyUnit });
  app.addHook('onClose', () => db.destroy());
  await app.listen({ host: config.host, port: config.port });
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
