const express = require('express');
const { Pool } = require('pg');
const { Rcon } = require('rcon-client');

const app = express();
app.use(express.json());

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const PUBLIC_MC_IP = process.env.PUBLIC_MC_IP || 'localhost:25565';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';

async function initDb() {
  for (let i = 0; i < 15; i++) {
    try {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS players (
          id SERIAL PRIMARY KEY,
          ign VARCHAR(16) UNIQUE NOT NULL,
          discord VARCHAR(50),
          status VARCHAR(20) DEFAULT 'whitelisted',
          registered_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
      `);
      console.log('Connected to PostgreSQL and verified schema.');
      return;
    } catch (err) {
      console.log('Waiting for PostgreSQL...', err.message);
      await new Promise(r => setTimeout(r, 3000));
    }
  }
}

async function sendRcon(command) {
  const rcon = await Rcon.connect({
    host: process.env.RCON_HOST || 'mc',
    port: Number(process.env.RCON_PORT || 25575),
    password: process.env.RCON_PASSWORD
  });
  const reply = await rcon.send(command);
  await rcon.end();
  return reply;
}

app.get('/api/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', database: 'connected', serverIp: PUBLIC_MC_IP });
  } catch (err) {
    res.status(500).json({ status: 'error', database: err.message });
  }
});

app.post('/api/register', async (req, res) => {
  const ign = (req.body.ign || '').trim();
  const discord = (req.body.discord || '').trim();

  if (!/^[a-zA-Z0-9_]{3,16}$/.test(ign)) {
    return res.status(400).json({ error: 'Invalid Minecraft username (3-16 chars, letters/numbers/_ only).' });
  }

  try {
    const existing = await pool.query('SELECT * FROM players WHERE LOWER(ign) = LOWER($1)', [ign]);
    if (existing.rows.length > 0) {
      return res.json({ message: `${ign} is already whitelisted!`, serverIp: PUBLIC_MC_IP });
    }

    await sendRcon(`whitelist add ${ign}`);
    await pool.query('INSERT INTO players (ign, discord) VALUES ($1, $2)', [ign, discord || 'N/A']);

    res.json({
      message: `Success! ${ign} added to whitelist and saved to PostgreSQL.`,
      serverIp: PUBLIC_MC_IP
    });
  } catch (err) {
    res.status(500).json({ error: 'Minecraft server is still booting up (takes ~1-2 mins on first launch). Try again shortly.' });
  }
});

function requireAdmin(req, res, next) {
  if (req.headers['x-admin-password'] !== ADMIN_PASSWORD) {
    return res.status(401).json({ error: 'Invalid admin password' });
  }
  next();
}

app.get('/api/admin/players', requireAdmin, async (req, res) => {
  const result = await pool.query('SELECT * FROM players ORDER BY registered_at DESC');
  res.json(result.rows);
});

app.post('/api/admin/rcon', requireAdmin, async (req, res) => {
  const command = (req.body.command || '').trim();
  if (!command) {
    return res.status(400).json({ error: 'Command cannot be empty.' });
  }

  try {
    const reply = await sendRcon(command);
    res.json({ reply: reply || '(no output)' });
  } catch (err) {
    res.status(500).json({ error: `RCON error: ${err.message}` });
  }
});

app.post('/api/admin/players/:ign/manage', requireAdmin, async (req, res) => {
  const ign = req.params.ign;
  const { action, reason } = req.body || {};

  if (!/^[a-zA-Z0-9_]{3,16}$/.test(ign)) {
    return res.status(400).json({ error: 'Invalid Minecraft username.' });
  }

  try {
    let reply = '';
    switch (action) {
      case 'kick': {
        const msg = (reason || 'Kicked by server administrator').trim();
        reply = await sendRcon(`kick ${ign} ${msg}`);
        break;
      }
      case 'ban': {
        const msg = (reason || 'Banned by server administrator').trim();
        reply = await sendRcon(`ban ${ign} ${msg}`);
        await pool.query("UPDATE players SET status = 'banned' WHERE LOWER(ign) = LOWER($1)", [ign]);
        break;
      }
      case 'unban': {
        reply = await sendRcon(`pardon ${ign}`);
        await pool.query("UPDATE players SET status = 'whitelisted' WHERE LOWER(ign) = LOWER($1)", [ign]);
        break;
      }
      case 'op': {
        reply = await sendRcon(`op ${ign}`);
        break;
      }
      case 'deop': {
        reply = await sendRcon(`deop ${ign}`);
        break;
      }
      case 'remove': {
        try {
          await sendRcon(`whitelist remove ${ign}`);
          reply = await sendRcon(`kick ${ign} Removed from whitelist by administrator`);
        } catch (_) {}
        await pool.query('DELETE FROM players WHERE LOWER(ign) = LOWER($1)', [ign]);
        break;
      }
      default:
        return res.status(400).json({ error: 'Unsupported player action.' });
    }

    res.json({ ok: true, reply: reply || 'Action completed.' });
  } catch (err) {
    res.status(500).json({ error: `Failed to execute "${action}": ${err.message}` });
  }
});

app.delete('/api/admin/players/:ign', requireAdmin, async (req, res) => {
  const ign = req.params.ign;
  try {
    await sendRcon(`whitelist remove ${ign}`);
    await sendRcon(`kick ${ign} Removed by server administrator`);
  } catch (_) {}

  await pool.query('DELETE FROM players WHERE LOWER(ign) = LOWER($1)', [ign]);
  res.json({ ok: true });
});

initDb().then(() => {
  app.listen(3000, () => console.log('Backend running on port 3000'));
});