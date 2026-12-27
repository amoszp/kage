import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { randomBytes } from "node:crypto";
import { createPush } from "./push";
import type { AlertInput, AlertRecord, ReminderInput, ReminderRecord } from "./types";

const VOICE_TOKEN_RE = /^[a-f0-9]{48}$/;

const DB_PATH = process.env.DB_PATH ?? "./data/kage.db";
mkdirSync(dirname(DB_PATH), { recursive: true });

const db = new DatabaseSync(DB_PATH);
db.exec("PRAGMA foreign_keys = ON;");
db.exec(`
  CREATE TABLE IF NOT EXISTS reminders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    date TEXT NOT NULL,
    time TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
`);
// Added after the first release: databases created before then get the column here.
const reminderColumns = db.prepare("PRAGMA table_info(reminders)").all() as { name: string }[];
if (!reminderColumns.some((c) => c.name === "completed_at")) {
  db.exec("ALTER TABLE reminders ADD COLUMN completed_at TEXT");
}
// Owner (an id from the accounts service). Reminders from before accounts have
// none until claimUnownedReminders() gives them to their original user.
if (!reminderColumns.some((c) => c.name === "user_id")) {
  db.exec("ALTER TABLE reminders ADD COLUMN user_id INTEGER");
}
db.exec(`
  CREATE TABLE IF NOT EXISTS alerts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    reminder_id INTEGER NOT NULL REFERENCES reminders(id) ON DELETE CASCADE,
    label TEXT NOT NULL,
    fire_at TEXT NOT NULL,
    sent INTEGER NOT NULL DEFAULT 0,
    sent_at TEXT
  );
  CREATE TABLE IF NOT EXISTS voice_tokens (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL UNIQUE,
    created_at TEXT NOT NULL
  );
`);

// iPhone notifications: devices, this server's key and each user's choice.
export const push = createPush(db);

/** Everyone who could send a command: has reminders or a device. */
export function listUserIds(): number[] {
  const rows = db.prepare("SELECT user_id FROM reminders WHERE user_id IS NOT NULL UNION SELECT user_id FROM push_devices").all();
  return (rows as { user_id: number }[]).map((r) => r.user_id);
}

// ---------- Siri voice token ----------
// A dedicated, revocable token for the GET /siri/say and /siri/answer shortcuts,
// separate from the account's real API key so the key itself never has to sit in a URL.

export function voiceToken(userId: number): string | null {
  return (db.prepare("SELECT token FROM voice_tokens WHERE user_id = ?").get(userId) as { token: string } | undefined)?.token ?? null;
}

export function enableVoice(userId: number): string {
  const existing = voiceToken(userId);
  if (existing) return existing;
  const token = randomBytes(24).toString("hex");
  db.prepare("INSERT INTO voice_tokens (token, user_id, created_at) VALUES (?, ?, ?)").run(token, userId, new Date().toISOString());
  return token;
}

/** Revokes the old token; the next enableVoice() issues a fresh one. */
export function rotateVoice(userId: number): string {
  db.prepare("DELETE FROM voice_tokens WHERE user_id = ?").run(userId);
  return enableVoice(userId);
}

export function userIdForVoiceToken(token: string): number | null {
  if (!VOICE_TOKEN_RE.test(token)) return null;
  return (db.prepare("SELECT user_id FROM voice_tokens WHERE token = ?").get(token) as { user_id: number } | undefined)?.user_id ?? null;
}

function rowToAlert(row: any): AlertRecord {
  return {
    id: row.id,
    reminderId: row.reminder_id,
    label: row.label,
    fireAt: row.fire_at,
    sent: row.sent === 1,
    sentAt: row.sent_at ?? null,
  };
}

function alertsForReminder(reminderId: number): AlertRecord[] {
  const rows = db
    .prepare("SELECT * FROM alerts WHERE reminder_id = ? ORDER BY fire_at ASC")
    .all(reminderId);
  return rows.map(rowToAlert);
}

function rowToReminder(row: any): ReminderRecord {
  return {
    id: row.id,
    userId: row.user_id ?? null,
    title: row.title,
    date: row.date,
    time: row.time,
    createdAt: row.created_at,
    completedAt: row.completed_at ?? null,
    alerts: alertsForReminder(row.id),
  };
}

export function listReminders(userId: number): ReminderRecord[] {
  const rows = db.prepare("SELECT * FROM reminders WHERE user_id = ? ORDER BY date ASC, time ASC").all(userId);
  return rows.map(rowToReminder);
}

export function claimUnownedReminders(userId: number): number {
  return Number(db.prepare("UPDATE reminders SET user_id = ? WHERE user_id IS NULL").run(userId).changes);
}

export function getReminder(id: number): ReminderRecord | null {
  const row = db.prepare("SELECT * FROM reminders WHERE id = ?").get(id);
  return row ? rowToReminder(row) : null;
}

// Saving a reminder rewrites all its alerts. An alert whose time has already
// passed is stored as sent: editing a reminder (or restoring a deleted one)
// must never fire an alert that went out before, or one set in the past.
function insertAlerts(reminderId: number, alerts: AlertInput[]): void {
  const stmt = db.prepare(
    "INSERT INTO alerts (reminder_id, label, fire_at, sent, sent_at) VALUES (?, ?, ?, ?, ?)"
  );
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  for (const alert of alerts) {
    const past = new Date(alert.fireAt).getTime() <= now;
    stmt.run(reminderId, alert.label, alert.fireAt, past ? 1 : 0, past ? nowIso : null);
  }
}

export function addAlert(reminderId: number, alert: AlertInput): void {
  insertAlerts(reminderId, [alert]);
}

export function createReminder(input: ReminderInput, userId: number): ReminderRecord {
  const createdAt = new Date().toISOString();
  const result = db
    .prepare("INSERT INTO reminders (title, date, time, created_at, user_id) VALUES (?, ?, ?, ?, ?)")
    .run(input.title, input.date, input.time, createdAt, userId);
  const reminderId = Number(result.lastInsertRowid);
  insertAlerts(reminderId, input.alerts);
  return getReminder(reminderId)!;
}

export function updateReminder(id: number, input: ReminderInput): ReminderRecord | null {
  const existing = getReminder(id);
  if (!existing) return null;
  db.prepare("UPDATE reminders SET title = ?, date = ?, time = ? WHERE id = ?").run(
    input.title,
    input.date,
    input.time,
    id
  );
  db.prepare("DELETE FROM alerts WHERE reminder_id = ?").run(id);
  insertAlerts(id, input.alerts);
  return getReminder(id);
}

export function deleteReminder(id: number): boolean {
  const result = db.prepare("DELETE FROM reminders WHERE id = ?").run(id);
  return result.changes > 0;
}

// A completed reminder stops sending alerts; the ones still pending stay unsent
// so reopening it brings back the alerts that are still ahead.
export function setReminderCompleted(id: number, completed: boolean): ReminderRecord | null {
  const completedAt = completed ? new Date().toISOString() : null;
  const result = db.prepare("UPDATE reminders SET completed_at = ? WHERE id = ?").run(completedAt, id);
  if (result.changes === 0) return null;
  if (!completed) {
    // Alerts whose time passed while it was completed are skipped, not fired late in a burst.
    const now = new Date().toISOString();
    db.prepare("UPDATE alerts SET sent = 1, sent_at = ? WHERE reminder_id = ? AND sent = 0 AND fire_at <= ?").run(now, id, now);
  }
  return getReminder(id);
}

export function listDueAlerts(
  nowIso: string
): (AlertRecord & { reminderTitle: string; reminderDate: string; reminderTime: string; reminderUserId: number | null })[] {
  const rows = db
    .prepare(
      `SELECT alerts.*, reminders.title AS reminder_title, reminders.date AS reminder_date, reminders.time AS reminder_time, reminders.user_id AS reminder_user_id
       FROM alerts
       JOIN reminders ON reminders.id = alerts.reminder_id
       WHERE alerts.sent = 0 AND alerts.fire_at <= ? AND reminders.completed_at IS NULL`
    )
    .all(nowIso);
  return rows.map((row: any) => ({
    ...rowToAlert(row),
    reminderTitle: row.reminder_title,
    reminderDate: row.reminder_date,
    reminderTime: row.reminder_time,
    reminderUserId: row.reminder_user_id ?? null,
  }));
}

export function markAlertSent(id: number, sentAt: string): void {
  db.prepare("UPDATE alerts SET sent = 1, sent_at = ? WHERE id = ?").run(sentAt, id);
}

export function nextPendingAlert(reminderId: number, excludeAlertId: number): AlertRecord | null {
  const row = db
    .prepare(
      "SELECT * FROM alerts WHERE reminder_id = ? AND sent = 0 AND id != ? ORDER BY fire_at ASC LIMIT 1"
    )
    .get(reminderId, excludeAlertId);
  return row ? rowToAlert(row) : null;
}
