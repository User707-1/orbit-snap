// Zero-dependency Vercel Serverless API for ORBIT SNAP Global Leaderboard
// Powered by Upstash Redis (connect via Vercel Storage -> Upstash Redis)

const VALID_CATEGORIES = new Set(['endless', 'timed_30', 'timed_60', 'timed_120', 'daily']);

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

function normalizePlayerKey(name) {
  return String(name || 'You').trim().toLowerCase().slice(0, 16) || 'you';
}

function parseHashToSortedList(flat) {
  const rows = [];
  if (Array.isArray(flat)) {
    for (let i = 1; i < flat.length; i += 2) {
      try {
        const obj = JSON.parse(flat[i]);
        if (obj && typeof obj.score === 'number') {
          rows.push(obj);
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
      error: 'Global leaderboard database not connected yet. Connect Upstash Redis in Vercel Storage.'
    });
  }

  try {
    // GET /api/leaderboard?category=endless
    if (req.method === 'GET') {
      const cat = String((req.query && req.query.category) || 'endless');
      if (!VALID_CATEGORIES.has(cat)) {
        return res.status(400).json({ ok: false, error: 'Invalid category' });
      }
      const flat = await redisCmd(['HGETALL', `orbit_snap:lb:${cat}`]);
      const entries = parseHashToSortedList(flat).slice(0, 50);
      return res.status(200).json({ ok: true, category: cat, entries });
    }

    // POST /api/leaderboard (submit score OR verify admin PIN)
    if (req.method === 'POST') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});

      if (body.action === 'verify_pin') {
        const provided = String(req.headers['x-admin-pin'] || '');
        if (provided && provided === adminPin) {
          return res.status(200).json({ ok: true });
        }
        return res.status(401).json({ ok: false, error: 'Invalid Admin PIN' });
      }

      const cat = String(body.category || 'endless');
      if (!VALID_CATEGORIES.has(cat)) {
        return res.status(400).json({ ok: false, error: 'Invalid category' });
      }

      const name = String(body.name || 'You').trim().slice(0, 16) || 'You';
      const score = Math.max(0, Math.min(1000000, Math.floor(Number(body.score) || 0)));
      const snaps = Math.max(0, Math.min(10000, Math.floor(Number(body.snaps) || 0)));
      const maxStreak = Math.max(0, Math.min(10000, Math.floor(Number(body.maxStreak) || 0)));

      if (score <= 0) {
        return res.status(400).json({ ok: false, error: 'Score must be greater than 0' });
      }

      const key = `orbit_snap:lb:${cat}`;
      const field = normalizePlayerKey(name);
      const existingRaw = await redisCmd(['HGET', key, field]);
      let existing = null;
      if (existingRaw) {
        try { existing = JSON.parse(existingRaw); } catch (e) { existing = null; }
      }

      let improved = false;
      if (!existing || score > existing.score || (score === existing.score && snaps > (existing.snaps || 0))) {
        const record = { name, score, snaps, maxStreak, updatedAt: Date.now() };
        await redisCmd(['HSET', key, field, JSON.stringify(record)]);
        improved = true;
      }

      const flat = await redisCmd(['HGETALL', key]);
      const entries = parseHashToSortedList(flat);
      const rankIdx = entries.findIndex((r) => normalizePlayerKey(r.name) === field);

      return res.status(200).json({
        ok: true,
        improved,
        rank: rankIdx >= 0 ? rankIdx + 1 : null,
        bestScore: rankIdx >= 0 ? entries[rankIdx].score : score,
        entries: entries.slice(0, 50)
      });
    }

    // DELETE /api/leaderboard?category=endless OR ?all=1 (Owner PIN required)
    if (req.method === 'DELETE') {
      const provided = String(req.headers['x-admin-pin'] || '');
      if (!provided || provided !== adminPin) {
        return res.status(401).json({ ok: false, error: 'Unauthorized' });
      }

      if (req.query && req.query.all === '1') {
        const keys = Array.from(VALID_CATEGORIES).map((c) => `orbit_snap:lb:${c}`);
        await redisCmd(['DEL', ...keys]);
        return res.status(200).json({ ok: true, cleared: 'all' });
      }

      const cat = String((req.query && req.query.category) || 'endless');
      if (!VALID_CATEGORIES.has(cat)) {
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
