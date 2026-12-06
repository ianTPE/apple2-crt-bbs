// Storage layer for Apple ][ CRT BBS: Cloudflare D1 in production,
// plus an in-memory implementation for offline unit tests.

const MAX_POSTS_PER_HOUR = 5;
const COOLDOWN_SEC = 15;

export function formatUtcStamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ` +
    `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`;
}

export function createD1Store(db) {
  async function checkAndRecordRateLimit(ipHash) {
    const now = Math.floor(Date.now() / 1000);
    const hourAgo = now - 3600;
    await db.prepare("DELETE FROM rate_limits WHERE created_at < ?").bind(hourAgo).run();
    const recent = await db
      .prepare("SELECT created_at FROM rate_limits WHERE ip_hash = ? ORDER BY created_at DESC")
      .bind(ipHash)
      .all();
    const rows = recent.results ?? [];
    if (rows.length > 0 && now - rows[0].created_at < COOLDOWN_SEC) {
      return { ok: false, reason: `WAIT ${COOLDOWN_SEC - (now - rows[0].created_at)} SEC BEFORE POSTING.` };
    }
    if (rows.length >= MAX_POSTS_PER_HOUR) {
      return { ok: false, reason: "POST LIMIT REACHED (5/HR). TRY LATER." };
    }
    await db.prepare("INSERT INTO rate_limits (ip_hash, created_at) VALUES (?, ?)").bind(ipHash, now).run();
    return { ok: true };
  }

  return {
    async getStats() {
      const row = await db.prepare("SELECT caller_count, last_caller, last_call_at FROM stats WHERE id = 1").first();
      return row ?? { caller_count: 1, last_caller: "SYSOP", last_call_at: "1983-01-01 00:00" };
    },

    async recordCaller(handle) {
      const prev = await this.getStats();
      const now = formatUtcStamp();
      await db
        .prepare("UPDATE stats SET caller_count = caller_count + 1, last_caller = ?, last_call_at = ? WHERE id = 1")
        .bind(handle, now)
        .run();
      return { callerCount: prev.caller_count + 1, prevCaller: prev.last_caller };
    },

    async listMessages(limit = 20) {
      const res = await db
        .prepare("SELECT id, author, subject, created_at FROM messages WHERE deleted = 0 ORDER BY id DESC LIMIT ?")
        .bind(limit)
        .all();
      return res.results ?? [];
    },

    async getMessage(id) {
      return await db
        .prepare("SELECT id, author, subject, body, created_at FROM messages WHERE id = ? AND deleted = 0")
        .bind(id)
        .first();
    },

    async postMessage({ author, subject, body, ipHash }) {
      const limit = await checkAndRecordRateLimit(ipHash);
      if (!limit.ok) return limit;
      const now = formatUtcStamp();
      const res = await db
        .prepare("INSERT INTO messages (author, subject, body, created_at) VALUES (?, ?, ?, ?)")
        .bind(author, subject, body, now)
        .run();
      return { ok: true, id: res.meta?.last_row_id ?? 0 };
    },

    async deleteMessage(id) {
      const res = await db.prepare("UPDATE messages SET deleted = 1 WHERE id = ? AND deleted = 0").bind(id).run();
      return (res.meta?.changes ?? 0) > 0;
    },

    async listPrograms(limit = 20) {
      const res = await db
        .prepare("SELECT id, name, author, about, created_at FROM programs WHERE deleted = 0 ORDER BY id DESC LIMIT ?")
        .bind(limit)
        .all();
      return res.results ?? [];
    },

    async getProgram(id) {
      return await db
        .prepare("SELECT id, name, author, about, source, created_at FROM programs WHERE id = ? AND deleted = 0")
        .bind(id)
        .first();
    },

    async postProgram({ name, author, about, source, ipHash }) {
      const limit = await checkAndRecordRateLimit(ipHash);
      if (!limit.ok) return limit;
      const now = formatUtcStamp();
      const res = await db
        .prepare("INSERT INTO programs (name, author, about, source, created_at) VALUES (?, ?, ?, ?, ?)")
        .bind(name, author, about, source, now)
        .run();
      return { ok: true, id: res.meta?.last_row_id ?? 0 };
    },

    async deleteProgram(id) {
      const res = await db.prepare("UPDATE programs SET deleted = 1 WHERE id = ? AND deleted = 0").bind(id).run();
      return (res.meta?.changes ?? 0) > 0;
    },
  };
}

export function createMemoryStore({ nowSec = () => Math.floor(Date.now() / 1000) } = {}) {
  const stats = { caller_count: 1, last_caller: "SYSOP", last_call_at: "1983-01-01 00:00" };
  const messages = [
    {
      id: 1,
      author: "SYSOP",
      subject: "WELCOME TO APPLE ][ CRT BBS!",
      body: "WELCOME CALLER!\n\nTHIS 40-COLUMN BOARD IS FOR SHARING\nAPPLE ][ CRT TIPS, FAVORITE .DSK/.WOZ\nDISKS, AND SHORT BASIC PROGRAMS.",
      created_at: "1983-01-01 00:00",
      deleted: 0,
    },
  ];
  const programs = [
    {
      id: 1,
      name: "STARWEB",
      author: "SYSOP",
      about: "HI-RES GEOMETRIC STAR PATTERN",
      source: "10 HGR: HCOLOR= 3\n20 FOR I = 0 TO 156 STEP 12\n30 HPLOT 0,I TO 279,159-I\n40 NEXT\n50 END",
      created_at: "1983-01-01 00:00",
      deleted: 0,
    },
  ];
  const rates = [];

  function checkAndRecordRateLimit(ipHash) {
    const now = nowSec();
    const hourAgo = now - 3600;
    for (let i = rates.length - 1; i >= 0; i--) {
      if (rates[i].created_at < hourAgo) rates.splice(i, 1);
    }
    const mine = rates.filter((r) => r.ip_hash === ipHash).sort((a, b) => b.created_at - a.created_at);
    if (mine.length > 0 && now - mine[0].created_at < COOLDOWN_SEC) {
      return { ok: false, reason: `WAIT ${COOLDOWN_SEC - (now - mine[0].created_at)} SEC BEFORE POSTING.` };
    }
    if (mine.length >= MAX_POSTS_PER_HOUR) {
      return { ok: false, reason: "POST LIMIT REACHED (5/HR). TRY LATER." };
    }
    rates.push({ ip_hash: ipHash, created_at: now });
    return { ok: true };
  }

  return {
    async getStats() { return { ...stats }; },
    async recordCaller(handle) {
      const prevCaller = stats.last_caller;
      stats.caller_count += 1;
      stats.last_caller = handle;
      stats.last_call_at = formatUtcStamp();
      return { callerCount: stats.caller_count, prevCaller };
    },
    async listMessages(limit = 20) {
      return messages.filter((m) => !m.deleted).slice(-limit).reverse();
    },
    async getMessage(id) {
      return messages.find((m) => m.id === id && !m.deleted) ?? null;
    },
    async postMessage({ author, subject, body, ipHash }) {
      const limit = checkAndRecordRateLimit(ipHash);
      if (!limit.ok) return limit;
      const id = messages.length + 1;
      messages.push({ id, author, subject, body, created_at: formatUtcStamp(), deleted: 0 });
      return { ok: true, id };
    },
    async deleteMessage(id) {
      const m = messages.find((x) => x.id === id && !x.deleted);
      if (!m) return false;
      m.deleted = 1;
      return true;
    },
    async listPrograms(limit = 20) {
      return programs.filter((p) => !p.deleted).slice(-limit).reverse();
    },
    async getProgram(id) {
      return programs.find((p) => p.id === id && !p.deleted) ?? null;
    },
    async postProgram({ name, author, about, source, ipHash }) {
      const limit = checkAndRecordRateLimit(ipHash);
      if (!limit.ok) return limit;
      const id = programs.length + 1;
      programs.push({ id, name, author, about, source, created_at: formatUtcStamp(), deleted: 0 });
      return { ok: true, id };
    },
    async deleteProgram(id) {
      const p = programs.find((x) => x.id === id && !x.deleted);
      if (!p) return false;
      p.deleted = 1;
      return true;
    },
  };
}
