-- Apple ][ CRT BBS (40-column 1983-style BBS) schema for Cloudflare D1

CREATE TABLE IF NOT EXISTS stats (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  caller_count INTEGER NOT NULL DEFAULT 0,
  last_caller TEXT NOT NULL DEFAULT 'SYSOP',
  last_call_at TEXT NOT NULL DEFAULT '1983-01-01 00:00'
);

INSERT OR IGNORE INTO stats (id, caller_count, last_caller, last_call_at)
VALUES (1, 1, 'SYSOP', '1983-01-01 00:00');

CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  author TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_messages_active ON messages (deleted, id DESC);

CREATE TABLE IF NOT EXISTS programs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  author TEXT NOT NULL,
  about TEXT NOT NULL,
  source TEXT NOT NULL,
  created_at TEXT NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_programs_active ON programs (deleted, id DESC);

CREATE TABLE IF NOT EXISTS rate_limits (
  ip_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rate_limits_ip_time ON rate_limits (ip_hash, created_at);

-- Seed one welcome message and one short Applesoft demo program if empty.
-- SQLite does not interpret backslash escapes in string literals, so use char(10).
INSERT INTO messages (author, subject, body, created_at)
SELECT 'SYSOP', 'WELCOME TO APPLE ][ CRT BBS!',
  'WELCOME CALLER!' || char(10) || char(10) ||
  'THIS 40-COLUMN BOARD IS FOR SHARING' || char(10) ||
  'APPLE ][ CRT TIPS, FAVORITE .DSK/.WOZ' || char(10) ||
  'DISKS, AND SHORT BASIC PROGRAMS.' || char(10) || char(10) ||
  'PRESS (W) TO LEAVE A NOTE OR (F) TO' || char(10) ||
  'BROWSE BASIC LISTINGS.' || char(10) || char(10) ||
  'ENJOY YOUR 1200 BAUD STAY!',
  '1983-01-01 00:00'
WHERE NOT EXISTS (SELECT 1 FROM messages);

INSERT INTO programs (name, author, about, source, created_at)
SELECT 'STARWEB', 'SYSOP', 'HI-RES GEOMETRIC STAR PATTERN',
  '10 HGR: HCOLOR= 3' || char(10) ||
  '20 FOR I = 0 TO 156 STEP 12' || char(10) ||
  '30 HPLOT 0,I TO 279,159-I: HPLOT I*1.78,0 TO 279-I*1.78,159' || char(10) ||
  '40 NEXT' || char(10) ||
  '50 END',
  '1983-01-01 00:00'
WHERE NOT EXISTS (SELECT 1 FROM programs);
