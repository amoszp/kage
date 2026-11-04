import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

process.env.TZ = "Atlantic/Canary";
process.env.DB_PATH = join(mkdtempSync(join(tmpdir(), "kage-alerts-")), "test.db");

const { createReminder, updateReminder, listDueAlerts } = require("../src/db");

const hours = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();

test("an alert already in the past is stored as sent, a future one as pending", () => {
  const r = createReminder(
    { title: "Dentista", date: "2030-01-01", time: "10:00", alerts: [{ label: "a", fireAt: hours(-2) }, { label: "b", fireAt: hours(5) }] },
    null
  );
  const [past, future] = r.alerts.sort((a: any, b: any) => a.fireAt.localeCompare(b.fireAt));
  assert.equal(past.sent, true);
  assert.equal(future.sent, false);
});

test("editing a reminder never fires an alert whose time has passed", () => {
  const r = createReminder({ title: "Banco", date: "2030-01-01", time: "10:00", alerts: [{ label: "a", fireAt: hours(3) }] }, null);
  // Time moves on: the alert is now an hour in the past, then the title is edited.
  updateReminder(r.id, { title: "Banco (llamar)", date: "2030-01-01", time: "10:00", alerts: [{ label: "a", fireAt: hours(-1) }] });
  const due = listDueAlerts(new Date().toISOString()).filter((a: any) => a.reminderId === r.id);
  assert.equal(due.length, 0);
});
