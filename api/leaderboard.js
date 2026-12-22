// Zero-dependency Vercel Serverless API for ORBIT SNAP Global Top 15 Leaderboard
// Keys each entry by unique per-browser playerId so renaming updates in-place with zero duplicates.

const VALID_CATEGORIES = ['endless', 'timed_30', 'timed_60', 'timed_120', 'daily'];
const VALID_SET = new Set(VALID_CATEGORIES);
const TOP_LIMIT = 15;

function getRedisConfig() {
  const url = (process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '').replace(/\/+$/, '');
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '';
  return { url, token };
}

async function redisCmd(args) {
  const { url, token } = getRedisConfig();
  if (!url || !token) {
    throw new Error('Redis environment variables not configured');
  }
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(args)
  });
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Redis error (${res.status}): ${txt}`);
  }
  const data = await res.json();
  return data.result;
}

function sanitizePlayerId(raw) {
  return String(raw || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
}

function parseHashToSortedList(flat) {
  const rows = [];
  if (Array.isArray(flat)) {
    for (let i = 0; i < flat.length; i += 2) {
      const fieldKey = flat[i];
      const rawVal = flat[i + 1];
      try {
        const obj = JSON.parse(rawVal);
        if (obj && typeof obj.score === 'number') {
          rows.push({
            playerId: obj.playerId || fieldKey,
            name: String(obj.name || 'Player').trim().slice(0, 16),
            score: obj.score,
            snaps: obj.snaps || 0,
            maxStreak: obj.maxStreak || 0
          });
        }
      } catch (e) {
        // Skip malformed entries
      }
    }
  }
  rows.sort((a, b) => b.score - a.score || (b.snaps || 0) - (a.snaps || 0));
  return rows;
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const adminPin = process.env.ADMIN_PIN || '2468';

  const { url, token } = getRedisConfig();
  if (!url || !token) {
    return res.status(503).json({
      ok: false,
      error: 'Global leaderboard database not connected yet.'
    });
  }

  try {
    // GET /api/leaderboard?category=endless -> Top 15
    if (req.method === 'GET') {
      const cat = String((req.query && req.query.category) || 'endless');
      if (!VALID_SET.has(cat)) {
        return res.status(400).json({ ok: false, error: 'Invalid category' });
      }
      const flat = await redisCmd(['HGETALL', `orbit_snap:lb:${cat}`]);
      const entries = parseHashToSortedList(flat).slice(0, TOP_LIMIT);
      return res.status(200).json({ ok: true, category: cat, entries });
    }

    // POST /api/leaderboard (verify_pin | rename | submit score)
    if (req.method === 'POST') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});

      if (body.action === 'verify_pin') {
        const provided = String(req.headers['x-admin-pin'] || '');
        if (provided && provided === adminPin) {
          return res.status(200).json({ ok: true });
        }
        return res.status(401).json({ ok: false, error: 'Invalid Admin PIN' });
      }

      if (body.action === 'rename') {
        const pid = sanitizePlayerId(body.playerId);
        const newName = String(body.name || '').trim().slice(0, 16);
        if (!pid || !newName) {
          return res.status(400).json({ ok: false, error: 'Missing playerId or name' });
        }
        // Update this device's name in-place across all 5 categories
        for (const cat of VALID_CATEGORIES) {
          const key = `orbit_snap:lb:${cat}`;
          const existingRaw = await redisCmd(['HGET', key, pid]);
          if (existingRaw) {
            try {
              const existing = JSON.parse(existingRaw);
              existing.name = newName;
              existing.playerId = pid;
              await redisCmd(['HSET', key, pid, JSON.stringify(existing)]);
            } catch (e) {
              // Ignore malformed record
            }
          }
        }
        return res.status(200).json({ ok: true, name: newName });
      }

      const cat = String(body.category || 'endless');
      if (!VALID_SET.has(cat)) {
        return res.status(400).json({ ok: false, error: 'Invalid category' });
      }

      const name = String(body.name || 'Player').trim().slice(0, 16) || 'Player';
      const pid = sanitizePlayerId(body.playerId) || name.toLowerCase().replace(/[^a-z0-9_-]/g, '_');
      const score = Math.max(0, Math.min(1000000, Math.floor(Number(body.score) || 0)));
      const snaps = Math.max(0, Math.min(10000, Math.floor(Number(body.snaps) || 0)));
      const maxStreak = Math.max(0, Math.min(10000, Math.floor(Number(body.maxStreak) || 0)));

      if (score <= 0) {
        return res.status(400).json({ ok: false, error: 'Score must be greater than 0' });
      }

      const key = `orbit_snap:lb:${cat}`;
      const existingRaw = await redisCmd(['HGET', key, pid]);
      let existing = null;
      if (existingRaw) {
        try { existing = JSON.parse(existingRaw); } catch (e) { existing = null; }
      }

      let improved = false;
      if (!existing || score > existing.score || (score === existing.score && snaps > (existing.snaps || 0))) {
        const record = { playerId: pid, name, score, snaps, maxStreak, updatedAt: Date.now() };
        await redisCmd(['HSET', key, pid, JSON.stringify(record)]);
        improved = true;
      } else if (existing.name !== name) {
        // Keep best score, sync updated player name
        existing.name = name;
        existing.playerId = pid;
        await redisCmd(['HSET', key, pid, JSON.stringify(existing)]);
      }

      const flat = await redisCmd(['HGETALL', key]);
      const allEntries = parseHashToSortedList(flat);
      const rankIdx = allEntries.findIndex((r) => r.playerId === pid);

      return res.status(200).json({
        ok: true,
        improved,
        rank: rankIdx >= 0 ? rankIdx + 1 : null,
        bestScore: rankIdx >= 0 ? allEntries[rankIdx].score : score,
        entries: allEntries.slice(0, TOP_LIMIT)
      });
    }

    // DELETE /api/leaderboard?category=endless OR ?all=1 (Owner PIN required)
    if (req.method === 'DELETE') {
      const provided = String(req.headers['x-admin-pin'] || '');
      if (!provided || provided !== adminPin) {
        return res.status(401).json({ ok: false, error: 'Unauthorized' });
      }

      if (req.query && req.query.all === '1') {
        const keys = VALID_CATEGORIES.map((c) => `orbit_snap:lb:${c}`);
        await redisCmd(['DEL', ...keys]);
        return res.status(200).json({ ok: true, cleared: 'all' });
      }

      const cat = String((req.query && req.query.category) || 'endless');
      if (!VALID_SET.has(cat)) {
        return res.status(400).json({ ok: false, error: 'Invalid category' });
      }
      await redisCmd(['DEL', `orbit_snap:lb:${cat}`]);
      return res.status(200).json({ ok: true, cleared: cat });
    }

    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message || 'Server error' });
  }
};
