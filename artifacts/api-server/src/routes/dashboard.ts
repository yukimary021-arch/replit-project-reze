import { Router, type IRouter, type Request, type Response } from "express";
import {
  ConnectBotResponse,
  DisconnectBotResponse,
  GetBotStatusResponse,
  GetDashboardSessionResponse,
  LoginDashboardBody,
  LoginDashboardResponse,
  LogoutDashboardResponse,
  ResetBotSessionBody,
  ResetBotSessionResponse,
  RestartBotConnectionResponse,
} from "@workspace/api-zod";
import { botManager } from "../reze/bot-manager.js";
import {
  type DashboardSession,
  clearDashboardSession,
  createDashboardSession,
  csrfHeaderMatches,
  dashboardSessionResponse,
  readDashboardSessionFromRequest,
  revokeDashboardSession,
  verifyDashboardPassword,
} from "../reze/dashboard-auth";

const router: IRouter = Router();
const failedLoginAttempts = new Map<
  string,
  { count: number; windowStartedAt: number; lockedUntil: number }
>();
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILED_ATTEMPTS = 5;

function loginIsBlocked(key: string): boolean {
  const attempt = failedLoginAttempts.get(key);
  if (!attempt) return false;
  if (attempt.lockedUntil > 0 && attempt.lockedUntil <= Date.now()) {
    failedLoginAttempts.delete(key);
    return false;
  }
  return attempt.lockedUntil > Date.now();
}

function recordFailedLogin(key: string): void {
  const now = Date.now();
  if (failedLoginAttempts.size > 5_000) {
    for (const [entryKey, value] of failedLoginAttempts) {
      if (value.lockedUntil <= now) failedLoginAttempts.delete(entryKey);
    }
  }

  const current = failedLoginAttempts.get(key);
  const withinWindow =
    current && current.windowStartedAt + LOGIN_WINDOW_MS > now;
  const count = withinWindow ? current.count + 1 : 1;
  failedLoginAttempts.set(key, {
    count,
    windowStartedAt: withinWindow ? current.windowStartedAt : now,
    lockedUntil: count >= MAX_FAILED_ATTEMPTS ? now + LOGIN_WINDOW_MS : 0,
  });
}

function requireDashboardSession(
  req: Request,
  res: Response,
): DashboardSession | null {
  const session = readDashboardSessionFromRequest(req);
  if (!session) {
    res.status(401).json({ error: "يجب تسجيل الدخول إلى لوحة التحكم." });
    return null;
  }
  return session;
}

function requireCsrf(
  req: Request,
  res: Response,
  session: DashboardSession,
): boolean {
  if (csrfHeaderMatches(req, session)) return true;
  res.status(403).json({ error: "تعذر التحقق من الطلب؛ حدّث الصفحة وحاول مجدداً." });
  return false;
}

router.post("/dashboard/auth/login", (req, res): void => {
  const parsed = LoginDashboardBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "أدخل كلمة المرور للمتابعة." });
    return;
  }

  const key = req.ip ?? "unknown";
  if (loginIsBlocked(key)) {
    res.status(429).json({ error: "محاولات كثيرة؛ انتظر قليلاً ثم حاول مجدداً." });
    return;
  }

  if (!verifyDashboardPassword(parsed.data.password)) {
    recordFailedLogin(key);
    res.status(401).json({ error: "كلمة المرور غير صحيحة." });
    return;
  }

  failedLoginAttempts.delete(key);
  const csrfToken = createDashboardSession(res, req);
  res.json(LoginDashboardResponse.parse({ authenticated: true, csrfToken }));
});

router.get("/dashboard/auth/session", (req, res): void => {
  const session = readDashboardSessionFromRequest(req);
  res.json(GetDashboardSessionResponse.parse(dashboardSessionResponse(session)));
});

router.post("/dashboard/auth/logout", (req, res): void => {
  const session = requireDashboardSession(req, res);
  if (!session || !requireCsrf(req, res, session)) return;

  revokeDashboardSession(session);
  clearDashboardSession(res, req);
  res.json(LogoutDashboardResponse.parse({ success: true, message: "تم تسجيل الخروج." }));
});

router.get("/dashboard/bot/status", (req, res): void => {
  if (!requireDashboardSession(req, res)) return;
  res.json(GetBotStatusResponse.parse(botManager.getStatus()));
});

router.post("/dashboard/bot/connect", async (req, res): Promise<void> => {
  const session = requireDashboardSession(req, res);
  if (!session || !requireCsrf(req, res, session)) return;
  const success = await botManager.connect("manual");
  const result = ConnectBotResponse.parse({
    success,
    message: success
      ? "بدأ طلب اتصال واتساب."
      : "تعذر بدء الاتصال؛ تحقق من حالة المكتبات وإعدادات المشروع.",
  });
  res.status(success ? 200 : 503).json(result);
});

router.post("/dashboard/bot/disconnect", async (req, res): Promise<void> => {
  const session = requireDashboardSession(req, res);
  if (!session || !requireCsrf(req, res, session)) return;
  const success = await botManager.disconnect();
  res.json(
    DisconnectBotResponse.parse({
      success,
      message: "تم قطع الاتصال مع الاحتفاظ بالجلسة المحفوظة.",
    }),
  );
});

router.post("/dashboard/bot/session/reset", async (req, res): Promise<void> => {
  const session = requireDashboardSession(req, res);
  if (!session || !requireCsrf(req, res, session)) return;

  const parsed = ResetBotSessionBody.safeParse(req.body);
  if (!parsed.success || parsed.data.confirm !== true) {
    res.status(400).json({ error: "يجب تأكيد إعادة تعيين الجلسة أولاً." });
    return;
  }

  const success = await botManager.resetSession();
  const result = ResetBotSessionResponse.parse({
    success,
    message: success
      ? "أُعيد تعيين الجلسة؛ انتظر ظهور رمز QR الجديد."
      : "تعذر إعادة التعيين؛ لم تُحذف الجلسة المحفوظة.",
  });
  res.status(success ? 200 : 503).json(result);
});

router.post("/dashboard/bot/restart", async (req, res): Promise<void> => {
  const session = requireDashboardSession(req, res);
  if (!session || !requireCsrf(req, res, session)) return;
  const success = await botManager.restartConnection();
  const result = RestartBotConnectionResponse.parse({
    success,
    message: success
      ? "أُعيد إنشاء اتصال واتساب مع الاحتفاظ بالجلسة."
      : "تعذر إعادة إنشاء الاتصال؛ احتُفظ بالجلسة كما هي.",
  });
  res.status(success ? 200 : 503).json(result);
});

export default router;
