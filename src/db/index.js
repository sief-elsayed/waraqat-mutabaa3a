'use strict';

/**
 * طبقة داتابيز واحدة للاتنين:
 *  - SQLite (better-sqlite3) للتطوير المحلي لما DATABASE_URL مش موجود.
 *  - Postgres (pg pool) لما DATABASE_URL موجود (Neon / Render / أي Postgres).
 *
 * الاستعلامات مكتوبة مرة واحدة بالشكل القريب من SQLite، والمحوّل هو اللي بيتعامل مع فروق اللهجات:
 *   ?  ->  $1..$n
 *   INTEGER PRIMARY KEY AUTOINCREMENT -> BIGSERIAL PRIMARY KEY
 *   REAL -> DOUBLE PRECISION
 *   datetime('now') -> (now() AT TIME ZONE 'UTC')::text
 *   lastInsertRowid -> RETURNING id
 *   PRAGMA table_info -> information_schema.columns
 *
 * كل الدوال async، فالكود بيتعامل مع المحركين بنفس الشكل.
 */

const fs = require('fs');
const path = require('path');

const DATABASE_URL = process.env.DATABASE_URL || '';
// PG_MEM=1 بيستخدم pg-mem (محاكي Postgres في JS) للاختبار المحلي بدون سيرفر
const USE_PG = !!DATABASE_URL || process.env.PG_MEM === '1';
const ENGINE = USE_PG ? 'postgres' : 'sqlite';

/* ------------------------------------------------------------------ schema */

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS groups (
  id         {{PK}},
  name       TEXT NOT NULL,
  grade      TEXT,
  system     TEXT,
  section    TEXT,
  created_at TEXT
);

CREATE TABLE IF NOT EXISTS users (
  id         {{PK}},
  name       TEXT NOT NULL,
  role       TEXT NOT NULL CHECK (role IN ('student','leader','supervisor','admin')),
  group_id   {{BIGINT}} REFERENCES groups(id) ON DELETE SET NULL,
  stage      TEXT,
  system     TEXT,
  section    TEXT,
  phone      TEXT,
  active     INTEGER NOT NULL DEFAULT 1,
  created_at TEXT
);

CREATE TABLE IF NOT EXISTS codes (
  id           {{PK}},
  code         TEXT NOT NULL UNIQUE,
  user_id      {{BIGINT}} NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  max_uses     INTEGER NOT NULL DEFAULT 0,
  uses         INTEGER NOT NULL DEFAULT 0,
  active       INTEGER NOT NULL DEFAULT 1,
  created_by   {{BIGINT}} REFERENCES users(id) ON DELETE SET NULL,
  created_at   TEXT,
  last_used_at TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  token        TEXT PRIMARY KEY,
  user_id      {{BIGINT}} NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at   TEXT,
  last_seen_at TEXT
);

CREATE TABLE IF NOT EXISTS sheets (
  id           {{PK}},
  student_id   {{BIGINT}} NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day          TEXT NOT NULL,
  items        TEXT NOT NULL DEFAULT '[]',
  study_hours  {{REAL}} NOT NULL DEFAULT 0,
  manual_hours {{REAL}},
  timer_minutes INTEGER NOT NULL DEFAULT 0,
  sleep_hours  {{REAL}} NOT NULL DEFAULT 0,
  points       INTEGER NOT NULL DEFAULT 0,
  completion   INTEGER NOT NULL DEFAULT 0,
  updated_at   TEXT,
  rev          INTEGER NOT NULL DEFAULT 0,
  tapped_at    TEXT,
  synced_late  INTEGER NOT NULL DEFAULT 0,
  client_id    TEXT,
  UNIQUE (student_id, day)
);

CREATE TABLE IF NOT EXISTS messages (
  id         {{PK}},
  from_id    {{BIGINT}} NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_id      {{BIGINT}} NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body       TEXT NOT NULL,
  pinned     INTEGER NOT NULL DEFAULT 0,
  created_at TEXT,
  read_at    TEXT
);

CREATE TABLE IF NOT EXISTS subjects (
  id                    {{PK}},
  name                  TEXT NOT NULL,
  kind                  TEXT NOT NULL CHECK (kind IN ('religious','worldly')),
  weekly_target_minutes INTEGER NOT NULL DEFAULT 0,
  sort                  INTEGER NOT NULL DEFAULT 0,
  active                INTEGER NOT NULL DEFAULT 1,
  system                TEXT NOT NULL DEFAULT 'all',
  grade                 TEXT,
  section               TEXT,
  counts_total          INTEGER NOT NULL DEFAULT 1,
  hidden                INTEGER NOT NULL DEFAULT 0,
  catalog_seed          INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS units (
  id         {{PK}},
  subject_id {{BIGINT}} NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  title      TEXT NOT NULL,
  sort       INTEGER NOT NULL DEFAULT 0,
  active     INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS lessons (
  id      {{PK}},
  unit_id {{BIGINT}} NOT NULL REFERENCES units(id) ON DELETE CASCADE,
  title   TEXT NOT NULL,
  note    TEXT,
  sort    INTEGER NOT NULL DEFAULT 0,
  active  INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS questions (
  id         {{PK}},
  subject_id {{BIGINT}} NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  lesson_id  {{BIGINT}} REFERENCES lessons(id) ON DELETE SET NULL,
  type       TEXT NOT NULL CHECK (type IN ('mcq','tf','short')),
  text       TEXT NOT NULL,
  options    TEXT,
  answer     TEXT,
  mark       INTEGER NOT NULL DEFAULT 1,
  active     INTEGER NOT NULL DEFAULT 1,
  created_at TEXT
);

CREATE TABLE IF NOT EXISTS exams (
  id                 {{PK}},
  subject_id         {{BIGINT}} NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  title              TEXT NOT NULL,
  time_limit_minutes INTEGER NOT NULL DEFAULT 20,
  active             INTEGER NOT NULL DEFAULT 1,
  created_by         {{BIGINT}} REFERENCES users(id) ON DELETE SET NULL,
  created_at         TEXT
);

CREATE TABLE IF NOT EXISTS exam_questions (
  id          {{PK}},
  exam_id     {{BIGINT}} NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  question_id {{BIGINT}} NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  sort        INTEGER NOT NULL DEFAULT 0,
  UNIQUE (exam_id, question_id)
);

CREATE TABLE IF NOT EXISTS attempts (
  id             {{PK}},
  exam_id        {{BIGINT}} NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  student_id     {{BIGINT}} NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  started_at     TEXT,
  submitted_at   TEXT,
  answers        TEXT NOT NULL DEFAULT '[]',
  score          {{REAL}} NOT NULL DEFAULT 0,
  auto_score     {{REAL}} NOT NULL DEFAULT 0,
  manual_pending INTEGER NOT NULL DEFAULT 0,
  status         TEXT NOT NULL DEFAULT 'open'
);

CREATE INDEX IF NOT EXISTS idx_units_subject ON units (subject_id, sort);
CREATE INDEX IF NOT EXISTS idx_lessons_unit ON lessons (unit_id, sort);
CREATE INDEX IF NOT EXISTS idx_questions_subject ON questions (subject_id, active);
CREATE INDEX IF NOT EXISTS idx_exams_subject ON exams (subject_id, active);
CREATE INDEX IF NOT EXISTS idx_attempts_exam ON attempts (exam_id, student_id);

CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT
);

-- تنبيهات الويب (Web Push): اشتراك لكل جهاز، وسجل إرسال لكل (طالب، صلاة، يوم)
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id           {{PK}},
  user_id      {{BIGINT}} NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint     TEXT NOT NULL UNIQUE,
  p256dh       TEXT NOT NULL,
  auth         TEXT NOT NULL,
  ua           TEXT,
  active       INTEGER NOT NULL DEFAULT 1,
  created_at   TEXT,
  last_seen_at TEXT
);

CREATE TABLE IF NOT EXISTS notify_log (
  id      {{PK}},
  user_id {{BIGINT}} NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind    TEXT NOT NULL,
  day     TEXT NOT NULL,
  sent_at TEXT,
  devices INTEGER NOT NULL DEFAULT 0,
  UNIQUE (user_id, kind, day)
);

CREATE INDEX IF NOT EXISTS idx_push_user ON push_subscriptions (user_id, active);

CREATE TABLE IF NOT EXISTS subject_logs (
  id         {{PK}},
  student_id {{BIGINT}} NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day        TEXT NOT NULL,
  subject_id {{BIGINT}} NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  minutes    INTEGER NOT NULL DEFAULT 0,
  UNIQUE (student_id, day, subject_id)
);

CREATE TABLE IF NOT EXISTS study_sessions (
  id         {{PK}},
  student_id {{BIGINT}} NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day        TEXT NOT NULL,
  subject_id {{BIGINT}} REFERENCES subjects(id) ON DELETE SET NULL,
  started_at TEXT NOT NULL,
  ended_at   TEXT,
  minutes    INTEGER NOT NULL DEFAULT 0,
  source     TEXT NOT NULL DEFAULT 'timer'
);

CREATE TABLE IF NOT EXISTS prayer_logs (
  id         {{PK}},
  student_id {{BIGINT}} NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day        TEXT NOT NULL,
  prayer     TEXT NOT NULL,
  place      TEXT NOT NULL CHECK (place IN ('mosque','home')),
  at         TEXT,
  UNIQUE (student_id, day, prayer)
);

CREATE TABLE IF NOT EXISTS adhkar_logs (
  id         {{PK}},
  student_id {{BIGINT}} NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day        TEXT NOT NULL,
  adhkar     TEXT NOT NULL,
  count      INTEGER NOT NULL DEFAULT 0,
  target     INTEGER NOT NULL DEFAULT 0,
  UNIQUE (student_id, day, adhkar)
);

CREATE TABLE IF NOT EXISTS review_items (
  id         {{PK}},
  student_id {{BIGINT}} NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title      TEXT NOT NULL,
  subject_id {{BIGINT}} REFERENCES subjects(id) ON DELETE SET NULL,
  note       TEXT,
  status     TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','done')),
  created_at TEXT,
  done_at    TEXT
);

CREATE TABLE IF NOT EXISTS lecture_benefits (
  id         {{PK}},
  student_id {{BIGINT}} NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  group_id   {{BIGINT}} REFERENCES groups(id) ON DELETE SET NULL,
  week_day   TEXT NOT NULL,
  body       TEXT NOT NULL,
  anonymous  INTEGER NOT NULL DEFAULT 0,
  hidden_at  TEXT,
  hidden_by  {{BIGINT}} REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT,
  updated_at TEXT,
  UNIQUE (student_id, week_day)
);

CREATE TABLE IF NOT EXISTS user_settings (
  user_id  {{BIGINT}} PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  lat      {{REAL}},
  lng      {{REAL}},
  city     TEXT,
  theme    TEXT NOT NULL DEFAULT 'light'
);

CREATE INDEX IF NOT EXISTS idx_sheets_student_day ON sheets (student_id, day);
CREATE INDEX IF NOT EXISTS idx_sheets_day ON sheets (day);
CREATE INDEX IF NOT EXISTS idx_messages_to ON messages (to_id, read_at);
CREATE INDEX IF NOT EXISTS idx_users_group ON users (group_id);
CREATE INDEX IF NOT EXISTS idx_subject_logs ON subject_logs (student_id, day);
CREATE INDEX IF NOT EXISTS idx_sessions ON study_sessions (student_id, day);
CREATE INDEX IF NOT EXISTS idx_review ON review_items (student_id, status);
CREATE INDEX IF NOT EXISTS idx_codes_code ON codes (code);
CREATE INDEX IF NOT EXISTS idx_lecture_week ON lecture_benefits (week_day);
CREATE INDEX IF NOT EXISTS idx_lecture_group ON lecture_benefits (group_id, week_day);
`;

/* --------------------------------------------------------------- لهجات SQL */

function nowIso(offsetMs = 0) {
  return new Date(Date.now() + offsetMs).toISOString().slice(0, 19).replace('T', ' ');
}

/**
 * بتستبدل datetime('now') و datetime('now','-45 minutes') بقيمة نصية جاهزة،
 * عشان مفيش أي دالة وقت خاصة بمحرك في الـSQL خالص.
 */
function materializeNow(sql, params) {
  if (!/datetime\s*\(\s*'now'/i.test(sql)) return { sql, params };
  const re = /datetime\s*\(\s*'now'\s*(?:,\s*'([+-]?\d+)\s+(minute|minutes|hour|hours|day|days)'\s*)?\)/i;
  let out = '';
  const outParams = [];
  let i = 0;
  let pi = 0;
  while (i < sql.length) {
    const rest = sql.slice(i);
    const m = re.exec(rest);
    const q = rest.indexOf('?');
    if (m && (q === -1 || m.index < q)) {
      out += rest.slice(0, m.index) + '?';
      const n = m[1] ? Number(m[1]) : 0;
      const unit = m[2] || 'minute';
      const mult = /^hour/.test(unit) ? 3600000 : /^day/.test(unit) ? 86400000 : 60000;
      outParams.push(nowIso(n * mult));
      i += m.index + m[0].length;
    } else if (q !== -1) {
      out += rest.slice(0, q) + '?';
      outParams.push(params[pi++]);
      i += q + 1;
    } else {
      out += rest;
      break;
    }
  }
  return { sql: out, params: outParams };
}

// بديل datetime('now') و datetime('now','-45 minutes') في Postgres
function pgDatetime(sql) {
  return sql
    .replace(/datetime\('now'\s*,\s*'([+-]?\d+)\s+(minute|minutes|hour|hours|day|days)'\)/g, (_m, n, unit) => {
      const u = unit.replace(/s$/, '');
      return `(now()::timestamp(0) ${Number(n) < 0 ? '-' : '+'} interval '${Math.abs(Number(n))} ${u}')::text`;
    })
    .replace(/datetime\('now'\)/g, '(now()::timestamp(0))::text');
}

function toPgSql(sql) {
  let out = pgDatetime(sql);
  let i = 0;
  // ? -> $1, $2 ... (مفيش علامات استفهام جوه نصوص في استعلاماتنا)
  out = out.replace(/\?/g, () => `$${++i}`);
  return out;
}

function toPgSchema(schema) {
  return pgDatetime(schema)
    .replace(/\{\{PK\}\}/g, 'BIGSERIAL PRIMARY KEY')
    .replace(/\{\{BIGINT\}\}/g, 'BIGINT')
    .replace(/\{\{REAL\}\}/g, 'DOUBLE PRECISION');
}

function toSqliteSchema(schema) {
  return schema
    .replace(/\{\{PK\}\}/g, 'INTEGER PRIMARY KEY AUTOINCREMENT')
    .replace(/\{\{BIGINT\}\}/g, 'INTEGER')
    .replace(/\{\{REAL\}\}/g, 'REAL');
}

const isInsert = (sql) => /^\s*insert\s/i.test(sql);
const hasReturning = (sql) => /\breturning\b/i.test(sql);
const insertTable = (sql) => {
  const m = /^\s*insert\s+(?:or\s+\w+\s+)?into\s+([\w."]+)/i.exec(sql);
  return m ? m[1].replace(/"/g, '') : null;
};

/* ---------------------------------------------------------------- SQLite */

function createSqlite() {
  const Database = require('better-sqlite3');
  const DB_PATH = process.env.DB_PATH || path.join(__dirname, '..', '..', 'data', 'mutaaba3a.db');
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  const raw = new Database(DB_PATH);
  raw.pragma('journal_mode = WAL');
  raw.pragma('foreign_keys = ON');

  const idTables = new Map();
  function tableHasId(table) {
    if (!table) return false;
    if (!idTables.has(table)) {
      const cols = raw.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
      idTables.set(table, cols.includes('id'));
    }
    return idTables.get(table);
  }

  const cache = new Map();
  function prep(sql) {
    let st = cache.get(sql);
    if (!st) {
      st = raw.prepare(sql);
      cache.set(sql, st);
    }
    return st;
  }

  const api = {
    engine: 'sqlite',
    path: DB_PATH,

    prepare(sql) {
      return {
        get: async (...params) => {
          const m = materializeNow(sql, normalizeParams(params));
          return prep(m.sql).get(...m.params);
        },
        all: async (...params) => {
          const m = materializeNow(sql, normalizeParams(params));
          return prep(m.sql).all(...m.params);
        },
        run: async (...params) => {
          const m = materializeNow(sql, normalizeParams(params));
          const text = m.sql;
          const p = m.params;
          if (isInsert(text) && !hasReturning(text) && tableHasId(insertTable(text))) {
            const row = prep(`${text} RETURNING id`).get(...p);
            return { changes: 1, lastInsertRowid: row ? row.id : null };
          }
          const info = prep(text).run(...p);
          return { changes: info.changes, lastInsertRowid: info.lastInsertRowid };
        },
      };
    },

    async get(sql, params = []) {
      return prep(sql).get(...params);
    },
    async all(sql, params = []) {
      return prep(sql).all(...params);
    },
    async run(sql, params = []) {
      return api.prepare(sql).run(...params);
    },

    async exec(sql) {
      raw.exec(sql);
    },

    async tx(fn) {
      raw.exec('BEGIN');
      try {
        const out = await fn();
        raw.exec('COMMIT');
        return out;
      } catch (e) {
        raw.exec('ROLLBACK');
        throw e;
      }
    },

    async tableColumns(table) {
      return raw.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
    },

    async bootstrap(schemaSql) {
      raw.exec(toSqliteSchema(schemaSql));
    },

    async health() {
      raw.prepare('SELECT 1 AS ok').get();
      return true;
    },

    async close() {
      raw.close();
    },
  };
  return api;
}

// SQLite مش بيقبل undefined كقيمة — نحولها null
function normalizeParams(params) {
  const flat = params.length === 1 && Array.isArray(params[0]) ? params[0] : params;
  return flat.map((v) => (v === undefined ? null : v));
}

/* -------------------------------------------------------------- Postgres */

function createPostgres() {
  let Pool;
  if (process.env.PG_MEM === '1') {
    // للاختبار بس: نفس كود Postgres فوق محاكي pg-mem
    const { newDb } = require('pg-mem');
    const mem = newDb({ autoCreateForeignKeyIndices: true });
    mem.public.registerFunction({ name: 'now', returns: 'timestamptz', implementation: () => new Date() });
    Pool = mem.adapters.createPg().Pool;
  } else {
    Pool = require('pg').Pool;
  }
  const needSsl = /sslmode=require|sslmode=verify-full|sslmode=verify-ca/i.test(DATABASE_URL) || process.env.PGSSL === '1';

  const pool = new Pool({
    connectionString: DATABASE_URL,
    ssl: needSsl ? { rejectUnauthorized: false } : undefined,
    max: Number(process.env.PG_POOL_MAX) || 4, // نسخة Neon المجانية صغيرة
    idleTimeoutMillis: 10000,
    connectionTimeoutMillis: 15000,
    allowExitOnIdle: true,
    options: '-c timezone=UTC',
  });
  pool.on('error', (e) => console.error('[pg] idle client error', e.message));

  async function query(sql, params) {
    const text = toPgSql(sql);
    if (process.env.DEBUG_SQL === '1') {
      const n = (text.match(/\$\d+/g) || []).length;
      if (n !== (params || []).length) console.error('[sql mismatch] placeholders', n, 'params', params.length, '::', text.replace(/\s+/g, ' ').slice(0, 160));
    }
    try {
      return await pool.query(text, params);
    } catch (e) {
      if (process.env.DEBUG_SQL === '1') console.error('[sql error]', e.message.split('\n')[0], '::', text.replace(/\s+/g, ' ').slice(0, 200), ':: params', JSON.stringify(params || []).slice(0, 120));
      throw e;
    }
  }

  const idTables = new Map();
  async function tableHasId(table) {
    if (!table) return false;
    if (!idTables.has(table)) {
      const r = await query('SELECT column_name FROM information_schema.columns WHERE table_name = ?', [table]);
      idTables.set(table, r.rows.some((x) => x.column_name === 'id'));
    }
    return idTables.get(table);
  }

  const api = {
    engine: 'postgres',
    path: 'DATABASE_URL',

    prepare(sql) {
      return {
        get: async (...params) => {
          const m = materializeNow(sql, normalizeParams(params));
          const r = await query(m.sql, m.params);
          return r.rows[0];
        },
        all: async (...params) => {
          const m = materializeNow(sql, normalizeParams(params));
          const r = await query(m.sql, m.params);
          return r.rows;
        },
        run: async (...params) => {
          const m = materializeNow(sql, normalizeParams(params));
          const text = m.sql;
          const p = m.params;
          if (isInsert(text) && !hasReturning(text) && (await tableHasId(insertTable(text)))) {
            const r = await query(`${text} RETURNING id`, p);
            return { changes: r.rowCount, lastInsertRowid: r.rows[0] ? Number(r.rows[0].id) : null };
          }
          const r = await query(text, p);
          return { changes: r.rowCount, lastInsertRowid: null };
        },
      };
    },

    async get(sql, params = []) {
      return api.prepare(sql).get(...params);
    },
    async all(sql, params = []) {
      return api.prepare(sql).all(...params);
    },
    async run(sql, params = []) {
      return api.prepare(sql).run(...params);
    },

    async exec(sql) {
      await query(sql);
    },

    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const out = await fn();
        await client.query('COMMIT');
        return out;
      } catch (e) {
        try {
          await client.query('ROLLBACK');
        } catch (_) {}
        throw e;
      } finally {
        client.release();
      }
    },

    async tableColumns(table) {
      const r = await query('SELECT column_name FROM information_schema.columns WHERE table_name = ?', [table]);
      return r.rows.map((x) => x.column_name);
    },

    async bootstrap(schemaSql) {
      await query(toPgSchema(schemaSql));
    },

    async health() {
      await query('SELECT 1 AS ok');
      return true;
    },

    async close() {
      await pool.end();
    },
  };
  return api;
}

/* ------------------------------------------------------------------ export */

const db = USE_PG ? createPostgres() : createSqlite();

// ترقية بسيطة: أعمدة اتضافت بعد أول نسخة
async function addColumnIfMissing(table, column, ddl) {
  const cols = await db.tableColumns(table);
  if (cols.includes(column)) return;
  await db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
}

/**
 * إنشاء الجداول + ترقية الأعمدة. آمنة إنها تشتغل كل مرة (idempotent).
 */
async function bootstrap() {
  await db.bootstrap(SCHEMA_SQL);
  await addColumnIfMissing('groups', 'grade', 'grade TEXT');
  await addColumnIfMissing('sheets', 'manual_hours', 'manual_hours {{REAL}}'.replace('{{REAL}}', db.engine === 'postgres' ? 'DOUBLE PRECISION' : 'REAL'));
  await addColumnIfMissing('sheets', 'timer_minutes', 'timer_minutes INTEGER NOT NULL DEFAULT 0');
  // تسجيل أوفلاين: نسخة الصف (rev) لفضّ التعارض، ووقت الضغط، وهل اتزامنت متأخرة
  await addColumnIfMissing('sheets', 'rev', 'rev INTEGER NOT NULL DEFAULT 0');
  await addColumnIfMissing('sheets', 'tapped_at', 'tapped_at TEXT');
  await addColumnIfMissing('sheets', 'synced_late', 'synced_late INTEGER NOT NULL DEFAULT 0');
  // client_id: معرّف الضغطة من الجهاز — عشان إعادة الإرسال ما تتكررش
  await addColumnIfMissing('sheets', 'client_id', 'client_id TEXT');
  // علامات الصلاة في الورقة: م (المسجد) / ب (البيت) / X (خرجت عن وقتها) لكل صلاة
  await addColumnIfMissing('sheets', 'prayer_marks', 'prayer_marks TEXT');
  // موديل المواد الجديد: نظام + صف + شعبة + هل بتتحسب في المجموع
  await addColumnIfMissing('groups', 'system', 'system TEXT');
  await addColumnIfMissing('groups', 'section', 'section TEXT');
  await addColumnIfMissing('users', 'system', 'system TEXT');
  await addColumnIfMissing('users', 'section', 'section TEXT');
  // is_student = 1: الشخص ده بيسجل ورقة ويتحسب مع الطلاب، حتى لو دوره قائد أو مشرف
  await addColumnIfMissing('users', 'is_student', 'is_student INTEGER NOT NULL DEFAULT 0');
  await addColumnIfMissing('subjects', 'system', "system TEXT NOT NULL DEFAULT 'all'");
  await addColumnIfMissing('subjects', 'grade', 'grade TEXT');
  await addColumnIfMissing('subjects', 'section', 'section TEXT');
  await addColumnIfMissing('subjects', 'counts_total', 'counts_total INTEGER NOT NULL DEFAULT 1');
  await addColumnIfMissing('subjects', 'hidden', 'hidden INTEGER NOT NULL DEFAULT 0');
  // catalog_seed = 1 يعني الصف ده من كتالوج البذور (مش مادة قديمة ولا مادة عملها الأدمن)
  await addColumnIfMissing('subjects', 'catalog_seed', 'catalog_seed INTEGER NOT NULL DEFAULT 0');
  // مداخلات المحاضرة: الإخفاء بدل المسح — المداخلة بتفضل في السجل للأبد
  await addColumnIfMissing('lecture_benefits', 'hidden_at', 'hidden_at TEXT');
  await addColumnIfMissing('lecture_benefits', 'hidden_by', 'hidden_by BIGINT');
}

module.exports = { db, bootstrap, ENGINE, SCHEMA_SQL, toPgSql, toPgSchema, toSqliteSchema };
