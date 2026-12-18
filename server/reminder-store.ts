import type { DatabaseSync } from 'node:sqlite';
import { defaultReminderSettings, REMINDER_INBOX_PAGE } from '../shared/reminders.ts';
import type { ReminderInbox, ReminderSettings } from '../shared/reminders.ts';

const noticeFilter = "prompt = '' AND request_id GLOB 'reminder:*'";
const unseenFilter = `${noticeFilter} AND NOT EXISTS (SELECT 1 FROM reminder_views WHERE turn_id = turns.id)`;

interface Habit {
  key: string;
  title: string;
  time: string;
}

interface Notice {
  key: string;
  text: string;
  expires: number;
}

interface PushJob {
  endpoint: string;
  version: number;
  attempts: number;
}

export class ReminderStore {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
    db.exec(`
      CREATE TABLE IF NOT EXISTS reminder_settings (id INTEGER PRIMARY KEY CHECK (id = 1), payload TEXT NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS reminder_views (turn_id INTEGER PRIMARY KEY REFERENCES turns(id), seen_at INTEGER NOT NULL) STRICT;
      CREATE INDEX IF NOT EXISTS reminder_turns ON turns(id) WHERE ${noticeFilter};
      CREATE TABLE IF NOT EXISTS reminder_habits (key TEXT PRIMARY KEY, title TEXT NOT NULL, time TEXT NOT NULL, active INTEGER NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS reminder_checkins (
        habit TEXT NOT NULL, day TEXT NOT NULL, done INTEGER NOT NULL, at INTEGER NOT NULL, source_turn INTEGER NOT NULL,
        PRIMARY KEY (habit, day)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS push_identity (id INTEGER PRIMARY KEY CHECK (id = 1), private_key TEXT NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS push_devices (endpoint TEXT PRIMARY KEY, session TEXT NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS push_jobs (
        endpoint TEXT PRIMARY KEY, version INTEGER NOT NULL, attempts INTEGER NOT NULL, next_at INTEGER NOT NULL, expires INTEGER NOT NULL
      ) STRICT;
    `);
  }

  settings(): ReminderSettings {
    const row = this.db.prepare('SELECT payload FROM reminder_settings WHERE id = 1').get();
    return row ? JSON.parse(String(row.payload)) as ReminderSettings : defaultReminderSettings;
  }

  inbox(summary: boolean): ReminderInbox {
    const count = Number(this.db.prepare(`SELECT count(*) AS total FROM turns WHERE ${unseenFilter}`).get()!.total);
    if (summary) return { count };
    const items = this.db.prepare(`SELECT id, answer AS text, created_at AS createdAt FROM turns WHERE ${unseenFilter}
      ORDER BY id DESC LIMIT ?`).all(REMINDER_INBOX_PAGE) as NonNullable<ReminderInbox['items']>;
    return { count, items };
  }

  markSeen(ids: number[], now: number) {
    return this.db.prepare(`INSERT INTO reminder_views SELECT id, ? FROM turns
      WHERE ${noticeFilter} AND id IN (SELECT value FROM json_each(?)) ON CONFLICT(turn_id) DO NOTHING`)
      .run(now, JSON.stringify(ids)).changes > 0;
  }

  configure(settings: ReminderSettings) {
    this.db.prepare('INSERT OR REPLACE INTO reminder_settings VALUES (1, ?)').run(JSON.stringify(settings));
  }

  saveHabit(habit: Habit) {
    this.db.prepare('INSERT OR REPLACE INTO reminder_habits VALUES (?, ?, ?, 1)').run(habit.key, habit.title, habit.time);
  }

  stopHabit(key: string) {
    return this.db.prepare('UPDATE reminder_habits SET active = 0 WHERE key = ? AND active = 1').run(key).changes > 0;
  }

  checkIn(key: string, day: string, done: boolean, at: number, turn: number) {
    return this.db.prepare(`INSERT INTO reminder_checkins SELECT key, ?, ?, ?, ? FROM reminder_habits WHERE key = ? AND active = 1
      ON CONFLICT (habit, day) DO UPDATE SET done = excluded.done, at = excluded.at, source_turn = excluded.source_turn`)
      .run(day, Number(done), at, turn, key).changes > 0;
  }

  dueHabits(day: string, time: string) {
    return this.db.prepare(`SELECT key, title, time FROM reminder_habits WHERE active = 1 AND time <= ?
      AND NOT EXISTS (SELECT 1 FROM reminder_checkins WHERE habit = key AND day = ?) ORDER BY time, key`).all(time, day) as unknown as Habit[];
  }

  identity(create: () => string) {
    const row = () => this.db.prepare('SELECT private_key FROM push_identity WHERE id = 1').get();
    if (!row()) this.db.prepare('INSERT OR IGNORE INTO push_identity VALUES (1, ?)').run(create());
    return String(row()!.private_key);
  }

  hasDevice(endpoint: string) {
    return Boolean(this.db.prepare('SELECT 1 FROM push_devices WHERE endpoint = ?').get(endpoint));
  }

  deviceCount() {
    return Number(this.db.prepare('SELECT count(*) AS total FROM push_devices').get()!.total);
  }

  addDevice(endpoint: string, session: string) {
    return this.db.prepare(`INSERT INTO push_devices SELECT ?, ? WHERE
      EXISTS (SELECT 1 FROM push_devices WHERE endpoint = ?) OR (SELECT count(*) FROM push_devices) < 8
      ON CONFLICT(endpoint) DO UPDATE SET session = excluded.session`).run(endpoint, session, endpoint).changes > 0;
  }

  removeDevice(endpoint: string) {
    this.db.prepare('DELETE FROM push_devices WHERE endpoint = ?').run(endpoint);
    this.db.prepare('DELETE FROM push_jobs WHERE endpoint = ?').run(endpoint);
  }

  removeSession(session: string) {
    this.db.prepare('DELETE FROM push_jobs WHERE endpoint IN (SELECT endpoint FROM push_devices WHERE session = ?)').run(session);
    this.db.prepare('DELETE FROM push_devices WHERE session = ?').run(session);
  }

  publish(notices: Notice[], now: number, queuePush: boolean) {
    if (!notices.length) return false;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const insert = this.db.prepare(`INSERT INTO turns (request_id, prompt, answer, status, created_at, answered_at)
        VALUES (?, '', ?, 'answered', ?, ?) ON CONFLICT(request_id) DO NOTHING RETURNING id`);
      let latest = 0;
      let expires = Infinity;
      for (const notice of notices) {
        if (notice.expires <= now) continue;
        const result = insert.get(`reminder:${notice.key}`, notice.text, now, now);
        if (!result) continue;
        latest = Number(result.id);
        expires = Math.min(expires, notice.expires, now + 5 * 60_000);
      }
      if (queuePush && latest) this.db.prepare(`INSERT INTO push_jobs SELECT endpoint, ?, 0, ?, ? FROM push_devices WHERE true
        ON CONFLICT(endpoint) DO UPDATE SET version = excluded.version, attempts = 0, next_at = excluded.next_at, expires = excluded.expires`)
        .run(latest, now, expires);
      this.db.exec('COMMIT');
      return latest > 0;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  duePush(now: number) {
    this.db.prepare('DELETE FROM push_jobs WHERE expires <= ? OR (attempts >= 3 AND next_at <= ?)').run(now, now);
    return this.db.prepare('SELECT endpoint, version, attempts FROM push_jobs WHERE next_at <= ? AND attempts < 3')
      .all(now) as unknown as PushJob[];
  }

  claimPush(job: PushJob, now: number) {
    return this.db.prepare(`UPDATE push_jobs SET attempts = attempts + 1, next_at = ?
      WHERE endpoint = ? AND version = ? AND next_at <= ? AND expires > ? AND attempts < 3`)
      .run(now + 60_000, job.endpoint, job.version, now, now).changes > 0;
  }

  finishPush(job: PushJob) {
    this.db.prepare('DELETE FROM push_jobs WHERE endpoint = ? AND version = ?').run(job.endpoint, job.version);
  }
}
