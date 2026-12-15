const http = require('http');
const { Client } = require('pg');

const port = process.env.PORT || 3000;

const server = http.createServer(async (req, res) => {
  if (req.url === '/healthz') {
    try {
      const c = new Client({ connectionString: process.env.DATABASE_URL });
      await c.connect();
      const r = await c.query('select current_database() as db, now() as t');
      await c.end();
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, db: r.rows[0].db, at: r.rows[0].t }));
    } catch (e) {
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: e.message }));
    }
    return;
  }
  res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
  res.end('placeholder\n');
});

server.listen(port, '0.0.0.0', () => console.log('listening on ' + port));
