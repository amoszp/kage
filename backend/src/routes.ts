import { Router, type NextFunction, type Request, type Response } from "express";
import {
  AccountsUnavailable,
  clearSessionCookie,
  clientInfo,
  forgetToken,
  login,
  logout,
  readToken,
  requireUser,
  setSessionCookie,
  signup,
  type User,
} from "./auth";
import {
  claimUnownedReminders,
  createReminder,
  deleteReminder,
  enableVoice,
  getReminder,
  listReminders,
  push,
  rotateVoice,
  setReminderCompleted,
  updateReminder,
  userIdForVoiceToken,
} from "./db";
import * as siri from "./siri";
import * as voice from "./voice";
import type { ReminderInput } from "./types";

export const router = Router();

// Reminders created before accounts existed belong to this user; they are
// handed over the first time that user signs in.
const LEGACY_OWNER = (process.env.LEGACY_OWNER_USERNAME ?? "").trim().toLowerCase();
let legacyClaimed = !LEGACY_OWNER;

function claimLegacy(user: User): void {
  // Admin only: sign-up never creates admins, so nobody can grab these
  // reminders by registering the expected username first.
  if (legacyClaimed || user.username !== LEGACY_OWNER || !user.isAdmin) return;
  const count = claimUnownedReminders(user.id);
  legacyClaimed = true;
  if (count > 0) console.log(`[auth] ${count} existing reminder(s) assigned to ${user.username}`);
}

function parseReminderInput(body: any): ReminderInput | null {
  if (typeof body?.title !== "string" || body.title.trim() === "") return null;
  if (typeof body?.date !== "string" || typeof body?.time !== "string") return null;
  if (!Array.isArray(body?.alerts)) return null;

  for (const alert of body.alerts) {
    if (typeof alert?.label !== "string" || typeof alert?.fireAt !== "string") return null;
  }

  return {
    title: body.title.trim(),
    date: body.date,
    time: body.time,
    alerts: body.alerts.map((a: any) => ({ label: a.label, fireAt: a.fireAt })),
  };
}

const wrap =
  (fn: (req: Request, res: Response) => Promise<void> | void) =>
  (req: Request, res: Response, next: NextFunction) =>
    Promise.resolve(fn(req, res)).catch((err) => {
      if (err instanceof AccountsUnavailable) {
        res.status(503).json({ error: "accounts service unavailable" });
        return;
      }
      next(err);
    });

// ---------- session ----------

router.post(
  "/auth/login",
  wrap(async (req, res) => {
    const { username, password } = req.body ?? {};
    if (typeof username !== "string" || typeof password !== "string" || !username || !password) {
      res.status(400).json({ error: "username and password are required" });
      return;
    }
    if (username.length > 64 || password.length > 256) {
      res.status(401).json({ error: "wrong username or password" });
      return;
    }
    const { status, data } = await login(username, password, clientInfo(req));
    if (status !== 200) {
      res.status(status === 429 ? 429 : 401).json({ error: status === 429 ? "too many attempts" : "wrong username or password" });
      return;
    }
    claimLegacy(data.user);
    setSessionCookie(res, data.token);
    res.json({ user: data.user });
  })
);

router.post(
  "/auth/signup",
  wrap(async (req, res) => {
    const { username, password, displayName } = req.body ?? {};
    if (typeof username !== "string" || typeof password !== "string" || !username || !password) {
      res.status(400).json({ error: "username and password are required" });
      return;
    }
    if (username.length > 64 || password.length > 256 || (typeof displayName === "string" && displayName.length > 80)) {
      res.status(400).json({ error: "too long" });
      return;
    }
    const { status, data } = await signup(username, password, typeof displayName === "string" ? displayName : "", clientInfo(req));
    if (status === 201) {
      // New accounts work at once: sign the user straight in.
      setSessionCookie(res, data.token);
      res.status(201).json({ user: data.user });
      return;
    }
    const code = status === 429 ? 429 : status === 409 ? 409 : 400;
    res.status(code).json({ error: code === 429 ? "too many sign-ups" : code === 409 ? "username taken" : data?.message ?? "invalid" });
  })
);

router.post(
  "/auth/logout",
  wrap(async (req, res) => {
    const token = readToken(req);
    if (token) {
      forgetToken(token);
      await logout(token);
    }
    clearSessionCookie(res);
    res.status(204).send();
  })
);

// ---------- voice (minimal iPhone Shortcut: plain text in, plain text out) ----------
// GET so the shortcut needs nothing but a web address. The shortcut's ?token=
// is a dedicated, revocable voice token (see /siri/token below) — never the
// account's real API key, so a leaked Shortcut URL can't be used for anything else.

function voiceRoute(handle: (userId: number, text: string) => string) {
  return (req: Request, res: Response) => {
    res.set("Cache-Control", "no-store").type("text/plain; charset=utf-8");
    const token = typeof req.query.token === "string" ? req.query.token.trim() : "";
    const userId = token ? userIdForVoiceToken(token) : null;
    if (!userId) {
      res.status(401).send("No reconozco este atajo. Vuelve a activarlo desde la app.");
      return;
    }
    res.send(handle(userId, voice.queryText(req.query.text)));
  };
}

router.get("/siri/say", voiceRoute((userId, text) => voice.say(userId, text)));
router.get(
  "/siri/answer",
  voiceRoute((userId, text) => voice.answer(userId, text, (input) => createReminder(input, userId)))
);

router.use(requireUser(claimLegacy));

// Issues (or returns) this account's voice token, so the app can build the
// Shortcut's web address without ever showing the real account key.
router.get(
  "/siri/token",
  wrap(async (req, res) => {
    res.json({ token: enableVoice(req.user!.id) });
  })
);

router.post(
  "/siri/token/rotate",
  wrap(async (req, res) => {
    res.json({ token: rotateVoice(req.user!.id) });
  })
);

router.get(
  "/auth/me",
  (req: Request, res: Response) => {
    res.json({ user: req.user! });
  }
);

// ---------- iPhone notifications ----------

// What the switch in the app shows. known: this very device gets them.
const pushState = (userId: number, endpoint: unknown) => ({
  key: push.publicKey(),
  on: push.channel(userId) === "iphone" && push.knows(userId, endpoint),
});

router.post("/push/state", (req: Request, res: Response) => {
  res.json(pushState(req.user!.id, req.body?.endpoint));
});

// On only once this device has really accepted a test.
router.post("/push/on", wrap(async (req, res) => {
  const user = req.user!.id;
  const sub = req.body?.sub;
  if (!push.add(user, sub)) {
    res.status(400).json({ error: "invalid subscription" });
    return;
  }
  const test = { title: "Kage", body: "Alerts will arrive on this iPhone.", tag: "channel", url: "/" };
  if (!(await push.send(user, test, sub.endpoint))) {
    push.forget(user, sub.endpoint);
    res.status(502).json({ error: "not delivered" });
    return;
  }
  push.setChannel(user, "iphone");
  res.json(pushState(user, sub.endpoint));
}));

router.post("/push/off", (req: Request, res: Response) => {
  push.setChannel(req.user!.id, "telegram");
  res.json(pushState(req.user!.id, req.body?.endpoint));
});

// Signing out on a device: it must not keep getting this account's alerts.
router.post("/push/forget", (req: Request, res: Response) => {
  push.forget(req.user!.id, req.body?.endpoint);
  res.status(204).send();
});

// ---------- reminders ----------

router.get("/reminders", (req: Request, res: Response) => {
  res.json(listReminders(req.user!.id));
});

router.post("/reminders", (req: Request, res: Response) => {
  const input = parseReminderInput(req.body);
  if (!input) {
    res.status(400).json({ error: "invalid reminder payload" });
    return;
  }
  res.status(201).json(createReminder(input, req.user!.id));
});

// Every route below acts on one reminder: 404 unless it exists and the
// caller owns it, so ids of other users' reminders leak nothing.
router.param("id", (req: Request, res: Response, next: NextFunction, value: string) => {
  const reminder = getReminder(Number(value));
  if (!reminder || reminder.userId !== req.user!.id) {
    res.status(404).json({ error: "reminder not found" });
    return;
  }
  next();
});

router.put("/reminders/:id", (req: Request, res: Response) => {
  const input = parseReminderInput(req.body);
  if (!input) {
    res.status(400).json({ error: "invalid reminder payload" });
    return;
  }
  res.json(updateReminder(Number(req.params.id), input));
});

for (const [action, completed] of [["complete", true], ["reopen", false]] as const) {
  router.post(`/reminders/:id/${action}`, (req: Request, res: Response) => {
    res.json(setReminderCompleted(Number(req.params.id), completed));
  });
}

router.delete("/reminders/:id", (req: Request, res: Response) => {
  deleteReminder(Number(req.params.id));
  res.status(204).send();
});

// ---------- Siri (iPhone Shortcuts, API key in Authorization: Bearer) ----------

// Without `confirm: true` nothing is saved: the answer is the sentence to read
// back. The shortcut asks the user, then sends the same request with confirm.
router.post("/siri/reminders", (req: Request, res: Response) => {
  const result = siri.plan(req.body);
  if (!result.ok) {
    res.status(400).json({ error: result.error, speak: result.speak });
    return;
  }
  // Shortcuts may send the flag as a boolean or as text.
  if (![true, "true", 1].includes(req.body?.confirm)) {
    res.json({ speak: `${result.speak} ¿Lo guardo?` });
    return;
  }
  const reminder = createReminder(result.input, req.user!.id);
  res.status(201).json({ speak: "Guardado.", reminder });
});
