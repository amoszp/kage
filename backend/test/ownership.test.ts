// Nobody reaches another account's reminders, an administrator included.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";

process.env.DB_PATH = join(mkdtempSync(join(tmpdir(), "kage-own-")), "test.db");
process.env.ACCOUNTS_URL = "http://accounts.test";

const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: string, init: any) => {
  if (!String(url).startsWith("http://accounts.test")) return realFetch(url, init);
  return new Response(JSON.stringify({ user: { id: 1, username: "admin", displayName: "Admin", isAdmin: true } }));
}) as typeof fetch;

const express = require("express");
const { router } = require("../src/routes");
const { createReminder, getReminder } = require("../src/db");

test("an administrator only sees and changes their own reminders", async (t) => {
  const app = express();
  app.use(express.json());
  app.use("/api", router);
  const server = app.listen(0);
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  const call = (path: string, method = "GET") => fetch(base + path, { method, headers: { authorization: "Bearer t" } });

  const input = { title: "x", date: "2030-01-01", time: "09:00", alerts: [] };
  const mine = createReminder(input, 1);
  const theirs = createReminder(input, 2);

  for (const path of ["/reminders", "/reminders?userId=2"]) {
    const list = (await (await call(path)).json()) as { id: number }[];
    assert.deepEqual(list.map((r) => r.id), [mine.id]);
  }
  assert.equal((await call(`/reminders/${theirs.id}/complete`, "POST")).status, 404);
  assert.equal((await call(`/reminders/${theirs.id}`, "DELETE")).status, 404);
  assert.ok(getReminder(theirs.id));
  assert.equal((await call(`/reminders/${mine.id}/complete`, "POST")).status, 200);
  assert.deepEqual(Object.keys((await (await call("/auth/me")).json()) as object), ["user"]);
});
