import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const [phase, path] = process.argv.slice(2);
if (phase === 'save' || phase === 'deliver') {
  const db = new DatabaseSync(path);
  try {
    if (phase === 'save') {
      db.exec('CREATE TABLE reminders (id INTEGER PRIMARY KEY, due INTEGER NOT NULL, delivered INTEGER NOT NULL DEFAULT 0)');
      db.prepare('INSERT INTO reminders (id, due) VALUES (1, ?)').run(Date.now() + 650);
    } else {
      const reminder = db.prepare('SELECT * FROM reminders WHERE id = 1').get();
      assert.ok(reminder);
      await setTimeout(Math.max(0, reminder.due - Date.now()));
      const result = db.prepare('UPDATE reminders SET delivered = 1 WHERE id = 1 AND delivered = 0 AND due <= ?').run(Date.now());
      console.log(result.changes);
    }
  } finally {
    db.close();
  }
} else {
  const directory = mkdtempSync(join(tmpdir(), 'po-dots-t0-'));
  try {
    const run = (step) => execFileSync(process.execPath,
      [fileURLToPath(import.meta.url), step, join(directory, 'smoke.db')],
      { encoding: 'utf8', timeout: 3000 }).trim();
    run('save');
    assert.equal(run('deliver'), '1');
    assert.equal(run('deliver'), '0');
    console.log('SQLite: registro persistido, recuperado tras reiniciar el proceso y ejecutado una vez.');
  } finally {
    rmSync(directory, { recursive: true });
  }
}
