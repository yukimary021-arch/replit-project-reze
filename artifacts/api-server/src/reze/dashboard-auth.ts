import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import type { Request, Response } from "express";

const COOKIE_NAME = "reze_dashboard_session";
const SESSION_TTL_SECONDS = 8 * 60 * 60;
const activeSessions = new Map<string, number>();

export type DashboardSession = {
  authenticated: true;
  csrfToken: string;
  expiresAt: number;
  sessionId: string;
};

export type DashboardSessionResponse = {
  authenticated: boolean;
  csrfToken: string | null;
};

function requiredSecret(name: "SESSION_SECRET" | "DASHBOARD_PASSWORD"): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} must be configured in Replit Secrets or environment.`);
  }
  return value;
}

function constantTimeStringEqual(left: string, right: string): boolean {
  const leftHash = createHash("sha256").update(left, "utf8").digest();
  const rightHash = createHash("sha256").update(right, "utf8").digest();
  return timingSafeEqual(leftHash, rightHash);
}

function signatureFor(payload: string): string {
  return createHmac("sha256", requiredSecret("SESSION_SECRET"))
    .update(payload, "utf8")
    .digest("base64url");
}

function encodeSession(session: DashboardSession): string {
  const payload = Buffer.from(JSON.stringify(session), "utf8").toString("base64url");
  return `${payload}.${signatureFor(payload)}`;
}

export function verifyDashboardPassword(candidate: string): boolean {
  return constantTimeStringEqual(candidate, requiredSecret("DASHBOARD_PASSWORD"));
}

export function createDashboardSession(res: Response, req: Request): string {
  const session: DashboardSession = {
    authenticated: true,
    csrfToken: randomBytes(32).toString("base64url"),
    expiresAt: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
    sessionId: randomBytes(24).toString("base64url"),
  };
  const now = Math.floor(Date.now() / 1000);
  for (const [sessionId, expiresAt] of activeSessions) {
    if (expiresAt <= now) activeSessions.delete(sessionId);
  }
  activeSessions.set(session.sessionId, session.expiresAt);
  const secure =
    req.secure ||
    req.get("x-forwarded-proto")?.split(",")[0]?.trim() === "https" ||
    process.env.NODE_ENV === "production";

  res.cookie(COOKIE_NAME, encodeSession(session), {
    httpOnly: true,
    secure,
    sameSite: "strict",
    path: "/",
    maxAge: SESSION_TTL_SECONDS * 1000,
  });

  return session.csrfToken;
}

export function clearDashboardSession(res: Response, req: Request): void {
  const secure =
    req.secure ||
    req.get("x-forwarded-proto")?.split(",")[0]?.trim() === "https" ||
    process.env.NODE_ENV === "production";
  res.clearCookie(COOKIE_NAME, {
    httpOnly: true,
    secure,
    sameSite: "strict",
    path: "/",
  });
}

export function readDashboardSession(token: string | undefined): DashboardSession | null {
  if (!token) return null;

  const separator = token.lastIndexOf(".");
  if (separator <= 0) return null;

  const payload = token.slice(0, separator);
  const receivedSignature = token.slice(separator + 1);
  const expectedSignature = signatureFor(payload);
  if (!constantTimeStringEqual(receivedSignature, expectedSignature)) return null;

  try {
    const session = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8"),
    ) as DashboardSession;
    if (
      session.authenticated !== true ||
      typeof session.csrfToken !== "string" ||
      typeof session.sessionId !== "string" ||
      (activeSessions.get(session.sessionId) ?? 0) <= Math.floor(Date.now() / 1000) ||
      !Number.isInteger(session.expiresAt) ||
      session.expiresAt <= Math.floor(Date.now() / 1000)
    ) {
      return null;
    }
    return session;
  } catch {
    return null;
  }
}

export function readDashboardSessionFromRequest(req: Request): DashboardSession | null {
  return readDashboardSession(req.cookies?.[COOKIE_NAME]);
}

export function readDashboardSessionFromCookieHeader(
  cookieHeader: string | undefined,
): DashboardSession | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const [rawName, ...rawValue] = part.trim().split("=");
    if (rawName !== COOKIE_NAME) continue;
    try {
      return readDashboardSession(decodeURIComponent(rawValue.join("=")));
    } catch {
      return null;
    }
  }
  return null;
}

export function csrfHeaderMatches(
  req: Request,
  session: DashboardSession,
): boolean {
  const candidate = req.get("x-csrf-token") ?? "";
  return constantTimeStringEqual(candidate, session.csrfToken);
}

export function revokeDashboardSession(session: DashboardSession): void {
  activeSessions.delete(session.sessionId);
}

export function dashboardSessionResponse(
  session: DashboardSession | null,
): DashboardSessionResponse {
  return session
    ? { authenticated: true, csrfToken: session.csrfToken }
    : { authenticated: false, csrfToken: null };
}
