// iPhone notifications and the /iphone and /telegram commands. The
// notification service, the Bot API and the accounts service are all faked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.TZ = "Atlantic/Canary";
process.env.DB_PATH = join(mkdtempSync(join(tmpdir(), "push-test-")), "test.db");
process.env.TELEGRAM_BOT_TOKEN = "test-token";
process.env.ACCOUNTS_URL = "http://accounts.test";

const ME = 1;
const posts: { url: string; init: any }[] = [];
const sent: any[] = [];
let answers: (number | Error)[] = [];
globalThis.fetch = (async (input: unknown, init: any) => {
  const url = String(input);
  if (url.includes("/v1/users/")) {
    const id = Number(url.split("/").pop());
    return new Response(JSON.stringify({ id, username: `u${id}`, disabled: id === 3, telegramChatId: String(id * 111) }));
  }
  if (url.startsWith("https://api.telegram.org")) {
    sent.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ ok: true, result: true }));
  }
  posts.push({ url, init });
  const a = answers.shift() ?? 201;
  if (a instanceof Error) throw a;
  return new Response(null, { status: a });
}) as typeof fetch;

const { asNotice, channelCommand, encrypt, serviceOf } = require("../src/push");
const { push, createReminder } = require("../src/db");
const { handleMessage, runRound } = require("../src/scheduler");

/** An alert whose time has just come. */
function dueNow(id: number) {
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(process.env.DB_PATH);
  db.prepare("INSERT INTO alerts (reminder_id, label, fire_at) VALUES (?, ?, ?)").run(id, "x", new Date(Date.now() - 1000).toISOString());
  db.close();
}

const APPLE = "https://web.push.apple.com/";
function phone(name: string) {
  const key = createECDH("prime256v1");
  const point = key.generateKeys();
  const auth = randomBytes(16);
  return {
    sub: { endpoint: APPLE + name, keys: { p256dh: point.toString("base64url"), auth: auth.toString("base64url") } },
    /** Reads a notification the way a phone does. */
    read(body: Uint8Array) {
      const b = Buffer.from(body);
      const [salt, from, ct] = [b.subarray(0, 16), b.subarray(21, 86), b.subarray(86)];
      const d = (k: Uint8Array, s: Uint8Array, i: any, n: number) => Buffer.from(hkdfSync("sha256", k, s, i, n));
      const ikm = d(key.computeSecret(from), auth, Buffer.concat([Buffer.from("WebPush: info\0"), point, from]), 32);
      const dec = createDecipheriv("aes-128-gcm", d(ikm, salt, "Content-Encoding: aes128gcm\0", 16), d(ikm, salt, "Content-Encoding: nonce\0", 12));
      dec.setAuthTag(ct.subarray(-16));
      const text = Buffer.concat([dec.update(ct.subarray(0, -16)), dec.final()]);
      assert.equal(text.at(-1), 2);
      return JSON.parse(text.subarray(0, -1).toString());
    },
  };
}
const say = async (text: string, chat = 111) => {
  sent.length = 0;
  await handleMessage({ text, chat: { id: chat } });
  return sent[0]?.text as string | undefined;
};

test("the standard's own example (RFC 8291)", () => {
  const out = encrypt(
    "When I grow up, I want to be a watermelon",
    "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
    "BTBZMqHH6r4Tts7J_aSIgg",
    { key: Buffer.from("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw", "base64url"), salt: Buffer.from("DGv6ra1nlYgDCS1FRnbzlw", "base64url") }
  );
  assert.equal(
    out.toString("base64url"),
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN"
  );
});

test("only the official notification services, and only valid devices", () => {
  for (const url of ["http://web.push.apple.com/x", "https://push.apple.com.evil.com/x", "https://notpush.apple.com/x", "https://127.0.0.1/x",
    "https://web.push.apple.com:8443/x", "https://web.push.apple.com@evil.com/x", "https://evil.com\\@web.push.apple.com/x", "", null, 5]) {
    assert.equal(serviceOf(url), null, String(url));
  }
  const good = phone("x").sub;
  for (const sub of [null, {}, { ...good, keys: {} }, { ...good, keys: { ...good.keys, auth: "AAAA" } }, { ...good, endpoint: "https://evil.com/x" },
    { ...good, keys: { ...good.keys, p256dh: Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)]).toString("base64url") } }]) {
    assert.equal(push.add(ME, sub), false);
  }
  assert.equal(push.hasDevice(ME), false);
});

test("the commands, and nothing else", () => {
  assert.equal(channelCommand("/iphone"), "iphone");
  assert.equal(channelCommand("/Telegram@my_bot "), "telegram");
  for (const t of ["iphone", "/iphone now", "/start", "", undefined]) assert.equal(channelCommand(t), null);
});

test("an alert's words, without its marks", () => {
  assert.deepEqual(asNotice("✨¿Dentista?\n📅28 October\n🕰️09:00"), { title: "¿Dentista?", body: "28 October · 09:00" });
});

test("switching by command, and an alert that always arrives", async () => {
  {
    const r = createReminder({ title: "Dentista", date: "2026-10-28", time: "09:00", alerts: [] }, ME);
    dueNow(r.id);
  }
  await runRound();
  assert.equal(posts.length, 0); // Telegram until he says otherwise
  assert.equal(sent.length, 1);

  assert.match((await say("/iphone"))!, /No iPhone is set up/);
  assert.equal(push.channel(ME), "telegram");
  const mine = phone("a");
  assert.equal(push.add(ME, mine.sub), true);
  assert.equal(await say("/iphone", 999), undefined); // a stranger's chat
  assert.equal(push.channel(ME), "telegram");
  answers = [403];
  assert.match((await say("/iphone"))!, /didn't accept a test/);
  assert.equal(push.channel(ME), "telegram");
  posts.length = 0;
  assert.match((await say("/iphone"))!, /will arrive on your iPhone/);
  assert.equal(push.channel(ME), "iphone");

  {
    const r = createReminder({ title: "Dentista", date: "2026-10-28", time: "09:00", alerts: [] }, ME);
    dueNow(r.id);
  }
  posts.length = sent.length = 0;
  await runRound();
  assert.equal(sent.length, 0);
  assert.equal(posts.length, 1);
  const got = mine.read(posts[0].init.body);
  assert.equal(got.title, "Dentista");
  assert.match(got.url, /^\/\?r=\d+$/);
  const [, t, k] = /^vapid t=(.+), k=(.+)$/.exec(posts[0].init.headers.Authorization)!;
  assert.equal(k, push.publicKey());
  const p = Buffer.from(k, "base64url");
  const key = createPublicKey({ format: "jwk", key: { kty: "EC", crv: "P-256", x: p.subarray(1, 33).toString("base64url"), y: p.subarray(33).toString("base64url") } });
  const [h, c, s] = t.split(".");
  assert.ok(verify("sha256", Buffer.from(`${h}.${c}`), { key, dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url")));
  assert.equal(JSON.parse(Buffer.from(c, "base64url").toString()).aud, "https://web.push.apple.com");

  // The iPhone is gone: that alert goes to Telegram, with its buttons.
  {
    const r = createReminder({ title: "Dentista", date: "2026-10-28", time: "09:00", alerts: [] }, ME);
    dueNow(r.id);
  }
  posts.length = sent.length = 0;
  answers = [410];
  await runRound();
  assert.equal(sent.length, 1);
  assert.ok(sent[0].reply_markup);
  assert.equal(push.hasDevice(ME), false);

  assert.match((await say("/telegram"))!, /will arrive here/);
  assert.equal(push.channel(ME), "telegram");
});

test("a device belongs to whoever is signed in on it", () => {
  const { sub } = phone("shared");
  push.add(ME, sub);
  push.add(2, sub);
  assert.equal(push.knows(ME, sub.endpoint), false);
  push.forget(ME, sub.endpoint); // not his: stays
  assert.equal(push.knows(2, sub.endpoint), true);
  push.forget(2, sub.endpoint);
  for (let i = 0; i < 9; i++) push.add(ME, phone(`n${i}`).sub);
  assert.equal(push.knows(ME, APPLE + "n3"), false);
  assert.equal(push.knows(ME, APPLE + "n8"), true);
});
