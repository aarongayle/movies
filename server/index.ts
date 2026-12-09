import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { handleApiRequest } from '../api-core/router.js';
import { setSnapshotLoader } from '../api-core/streaming.js';
import { isSnapshot } from '../api-core/snapshot.js';
import { createNodeSqliteAdapter } from './sqliteAdapter.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT || 3001);

const sqlitePath = process.env.SQLITE_PATH || path.resolve(__dirname, '../.data/movies.sqlite');
const db = createNodeSqliteAdapter(sqlitePath);

// Optional: use a locally built snapshot (npx tsx scripts/build-streaming-data.ts out.json)
const snapshotFile = process.env.STREAMING_SNAPSHOT_FILE;
if (snapshotFile) {
  setSnapshotLoader(async () => {
    const data = JSON.parse(readFileSync(snapshotFile, 'utf8'));
    return isSnapshot(data) ? data : null;
  });
  console.log(`Using streaming snapshot from ${snapshotFile}`);
}

app.use('/api', express.raw({ type: '*/*', limit: '2mb' }), async (req, res) => {
  try {
    const protocol = req.protocol || 'http';
    const host = req.get('host') || `localhost:${PORT}`;
    const fullUrl = `${protocol}://${host}${req.originalUrl}`;

    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (typeof v === 'string') headers.set(k, v);
      else if (Array.isArray(v)) headers.set(k, v.join(', '));
    }

    const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
    const rawBody = hasBody && Buffer.isBuffer(req.body) && req.body.length > 0 ? req.body : undefined;

    const webReq = new Request(fullUrl, {
      method: req.method,
      headers,
      body: rawBody ? new Uint8Array(rawBody) : undefined,
    });

    const webRes = await handleApiRequest(webReq, {
      db,
      env: {
        tmdbApiKey: process.env.TMDB_API_KEY,
        cfAccessTeamDomain: process.env.CF_ACCESS_TEAM_DOMAIN,
        cfAccessAud: process.env.CF_ACCESS_AUD,
        adminEmails: process.env.ADMIN_EMAILS || 'wyliga@gmail.com',
        devUserEmail: process.env.DEV_USER_EMAIL || 'wyliga@gmail.com',
      },
    });
    res.status(webRes.status);
    webRes.headers.forEach((value, key) => {
      res.setHeader(key, value);
    });
    const text = await webRes.text();
    res.send(text);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Internal server error' });
  }
});

if (process.env.NODE_ENV === 'production') {
  const distDir = path.resolve(__dirname, '../dist');
  app.use(express.static(distDir));
  app.get('/{*splat}', (_req, res) => {
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

app.listen(PORT, () => {
  console.log(`Movies API listening on http://localhost:${PORT} (SQLite: ${sqlitePath})`);
});
