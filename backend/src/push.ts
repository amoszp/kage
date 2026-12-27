// iPhone notifications (Web Push), and the choice between them and Telegram.
// No library: the message is encrypted for one device (RFC 8291), so the
// service that carries it can't read it, and signed with this server's own key
// (RFC 8292). The key is made on first use and lives in the database.
import {
  createCipheriv,
  createECDH,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  sign,
  type JsonWebKey,
} from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

export type Channel = "iphone" | "telegram";
export interface Notice {
  title: string;
  body: string;
  /** A later notice with the same tag replaces the earlier one. */
  tag: string;
  /** Where a tap goes, inside the app. */
  url: string;
}
interface Device {
  endpoint: string;
  p256dh: string;
  auth: string;
}

// The only places a notification is ever sent, whatever address a client gives.
const SERVICES = ["push.apple.com", "fcm.googleapis.com", "push.services.mozilla.com", "notify.windows.com"];
// The services ask for a contact. A reserved domain unless the server sets its own.
const CONTACT = process.env.PUSH_CONTACT || "mailto:almostthere@example.com";
const MAX_DEVICES = 5;
const TTL_SECONDS = 24 * 3600; // a phone that is off gets it when it comes back, up to a day later
const TIMEOUT_MS = 10_000;

const b64 = (raw: Uint8Array) => Buffer.from(raw).toString("base64url");
const unb64 = (text: string) => Buffer.from(text, "base64url");

/** The address's origin when it belongs to one of SERVICES, else null. */
export function serviceOf(endpoint: unknown): string | null {
  if (typeof endpoint !== "string" || endpoint.length > 2000 || !/^https:\/\/[\x21-\x5b\x5d-\x7e]+$/.test(endpoint)) return null;
  let u: URL;
  try {
    u = new URL(endpoint);
  } catch {
    return null;
  }
  if (u.port || u.username || u.password) return null;
  return SERVICES.some((s) => u.hostname === s || u.hostname.endsWith(`.${s}`)) ? u.origin : null;
}

function parseDevice(sub: unknown): Device | null {
  const { endpoint, keys } = (sub ?? {}) as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  if (typeof endpoint !== "string" || !serviceOf(endpoint) || typeof keys?.p256dh !== "string" || typeof keys?.auth !== "string") return null;
  const point = unb64(keys.p256dh);
  if (point.length !== 65 || point[0] !== 4 || unb64(keys.auth).length !== 16) return null;
  try {
    createPublicKey({ key: { kty: "EC", crv: "P-256", x: b64(point.subarray(1, 33)), y: b64(point.subarray(33)) }, format: "jwk" });
  } catch {
    return null; // not a point on the curve
  }
  return { endpoint, p256dh: b64(point), auth: b64(unb64(keys.auth)) };
}

/** RFC 8291 (aes128gcm). `fixed` is only for the standard's own example. */
export function encrypt(text: string, p256dh: string, auth: string, fixed?: { key: Buffer; salt: Buffer }): Buffer {
  const mine = createECDH("prime256v1");
  if (fixed) mine.setPrivateKey(fixed.key);
  else mine.generateKeys();
  const salt = fixed?.salt ?? randomBytes(16);
  const phone = unb64(p256dh);
  const point = mine.getPublicKey();
  const derive = (key: Uint8Array, s: Uint8Array, info: Uint8Array | string, size: number) =>
    Buffer.from(hkdfSync("sha256", key, s, info, size));
  const ikm = derive(mine.computeSecret(phone), unb64(auth), Buffer.concat([Buffer.from("WebPush: info\0"), phone, point]), 32);
  const cipher = createCipheriv(
    "aes-128-gcm",
    derive(ikm, salt, "Content-Encoding: aes128gcm\0", 16),
    derive(ikm, salt, "Content-Encoding: nonce\0", 12)
  );
  const head = Buffer.alloc(5);
  head.writeUInt32BE(4096, 0);
  head[4] = point.length;
  return Buffer.concat([salt, head, point, cipher.update(text, "utf8"), cipher.update(Buffer.from([2])), cipher.final(), cipher.getAuthTag()]);
}

/** A Telegram alert as a notification: same words, without its emoji marks. */
export function asNotice(text: string): Pick<Notice, "title" | "body"> {
  const [title, ...rest] = text.split("\n").map((line) => line.replace(/^(✨|📅|🕰️|💶|⏳)/u, ""));
  return { title, body: rest.join(" · ") };
}

export function createPush(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS push_key (id INTEGER PRIMARY KEY CHECK (id = 1), jwk TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS push_devices (
      endpoint TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS alert_channels (user_id INTEGER PRIMARY KEY, channel TEXT NOT NULL);
  `);

  function serverKey(): JsonWebKey {
    const row = db.prepare("SELECT jwk FROM push_key WHERE id = 1").get() as { jwk: string } | undefined;
    if (row) return JSON.parse(row.jwk);
    const jwk = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey.export({ format: "jwk" });
    db.prepare("INSERT INTO push_key (id, jwk) VALUES (1, ?)").run(JSON.stringify(jwk));
    return jwk;
  }

  /** What a browser needs to make its address for this server. */
  function publicKey(): string {
    const { x, y } = serverKey();
    return b64(Buffer.concat([Buffer.from([4]), unb64(x!), unb64(y!)]));
  }

  function authorization(origin: string): string {
    const part = (o: object) => b64(Buffer.from(JSON.stringify(o)));
    const claims = { aud: origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: CONTACT };
    const text = `${part({ typ: "JWT", alg: "ES256" })}.${part(claims)}`;
    const key = createPrivateKey({ key: serverKey(), format: "jwk" });
    return `vapid t=${text}.${b64(sign("sha256", Buffer.from(text), { key, dsaEncoding: "ieee-p1363" }))}, k=${publicKey()}`;
  }

  const devices = (userId: number): Device[] =>
    db.prepare("SELECT endpoint, p256dh, auth FROM push_devices WHERE user_id = ? ORDER BY created_at, rowid").all(userId) as unknown as Device[];

  /** Forgets a device, only if it is this user's. */
  function forget(userId: number, endpoint: unknown): void {
    if (typeof endpoint === "string") db.prepare("DELETE FROM push_devices WHERE endpoint = ? AND user_id = ?").run(endpoint, userId);
  }

  async function post(userId: number, device: Device, notice: Notice): Promise<boolean> {
    const origin = serviceOf(device.endpoint);
    if (!origin) return false;
    let status = 0;
    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt) await new Promise((r) => setTimeout(r, 1500));
      try {
        const res = await fetch(device.endpoint, {
          method: "POST",
          headers: {
            Authorization: authorization(origin),
            "Content-Encoding": "aes128gcm",
            "Content-Type": "application/octet-stream",
            TTL: String(TTL_SECONDS),
            Urgency: "high",
          },
          body: new Uint8Array(encrypt(JSON.stringify(notice), device.p256dh, device.auth)),
          redirect: "error",
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        status = res.status;
      } catch {
        continue; // the line is down: once more
      }
      if (status >= 200 && status < 300) return true;
      if (status === 404 || status === 410) {
        forget(userId, device.endpoint);
        console.log("[push] a device is gone, forgotten");
        return false;
      }
      if (status !== 429 && status < 500) break;
    }
    console.error(`[push] not accepted (${status || "no answer"})`);
    return false;
  }

  return {
    publicKey,
    forget,
    hasDevice: (userId: number) => devices(userId).length > 0,
    knows: (userId: number, endpoint: unknown) => devices(userId).some((d) => d.endpoint === endpoint),

    /** Telegram until the user chooses otherwise. */
    channel(userId: number): Channel {
      const row = db.prepare("SELECT channel FROM alert_channels WHERE user_id = ?").get(userId) as { channel: string } | undefined;
      return row?.channel === "iphone" ? "iphone" : "telegram";
    },
    setChannel(userId: number, channel: Channel): void {
      db.prepare("INSERT INTO alert_channels (user_id, channel) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET channel = excluded.channel").run(userId, channel);
    },

    /** Keeps a device for this user. False when what the browser sent isn't right. */
    add(userId: number, sub: unknown): boolean {
      const d = parseDevice(sub);
      if (!d) return false;
      db.prepare("DELETE FROM push_devices WHERE endpoint = ?").run(d.endpoint); // one owner: whoever is signed in there now
      db.prepare("INSERT INTO push_devices (endpoint, user_id, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?)").run(
        d.endpoint, userId, d.p256dh, d.auth, new Date().toISOString()
      );
      for (const old of devices(userId).slice(0, -MAX_DEVICES)) forget(userId, old.endpoint);
      return true;
    },

    /** To all the user's devices, or to one. True when at least one was accepted. */
    async send(userId: number, notice: Notice, only?: string): Promise<boolean> {
      const to = devices(userId).filter((d) => !only || d.endpoint === only);
      return (await Promise.all(to.map((d) => post(userId, d, notice)))).some(Boolean);
    },
  };
}

export type Push = ReturnType<typeof createPush>;

/** The two commands that choose where alerts go, or null for anything else. */
export function channelCommand(text: unknown): Channel | null {
  const m = typeof text === "string" ? /^\/(iphone|telegram)(?:@\w+)?\s*$/i.exec(text) : null;
  return m ? (m[1].toLowerCase() as Channel) : null;
}

/** Does what the command says; the answer for the chat. */
export async function runChannelCommand(push: Push, userId: number, wanted: Channel, app: string): Promise<string> {
  if (wanted === "telegram") {
    push.setChannel(userId, "telegram");
    return "✅ Alerts will arrive here.\n📱 Send /iphone to get them as iPhone notifications.";
  }
  if (!push.hasDevice(userId)) {
    return `⚠️ No iPhone is set up yet, so alerts stay here.\n📱 Open ${app} on your iPhone and turn on iPhone notifications.`;
  }
  const ok = await push.send(userId, { title: app, body: "Alerts will arrive on this iPhone.", tag: "channel", url: "/" });
  if (!ok) return `⚠️ The iPhone didn't accept a test, so alerts stay where they were.\n📱 Open ${app} on your iPhone and turn iPhone notifications off and on.`;
  push.setChannel(userId, "iphone");
  return "✅ Alerts will arrive on your iPhone. A test is on its way.\n💬 Send /telegram to get them here again.";
}
