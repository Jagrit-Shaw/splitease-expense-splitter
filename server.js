import { createDatabase } from './src/db/database.js';
import { seedDemoData } from './src/db/seed.js';
import { createApp } from './src/app.js';

const PORT = Number(process.env.PORT) || 3001;
const db = createDatabase();

// Ensure demo workspace is ready on fresh start
const userCount = db.prepare('SELECT COUNT(*) AS count FROM users').get().count;
if (userCount === 0) {
  seedDemoData(db);
}

const app = createApp({ db });

const server = app.listen(PORT, () => {
  console.log(`SplitEase running at http://localhost:${PORT}`);
});

process.on('SIGINT', () => {
  server.close(() => {
    db.close();
    process.exit(0);
  });
});
