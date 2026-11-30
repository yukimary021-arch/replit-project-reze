import { AuthStateStore } from "./auth-state-store.js";
import { pool } from "@workspace/db";

const BAILEYS_PACKAGE = "@whiskeysockets/baileys";
const LOCK_KEYS = [1381324357, 20261130];
const RECONNECT_BASE_MS = 1_500;
const RECONNECT_MAX_MS = 30_000;
const MAX_ERRORS = 8;

function safeDisconnectMessage(statusCode) {
  if (statusCode === 401) {
    return "جلسة واتساب غير صالحة؛ أعد تعيين الجلسة لمسح رمز QR جديد.";
  }
  if (statusCode === 515) {
    return "واتساب طلب إعادة إنشاء الاتصال؛ ستتم المحاولة تلقائياً.";
  }
  return "انقطع اتصال واتساب؛ ستتم محاولة إعادة الاتصال تلقائياً.";
}

function maskPhoneNumber(id) {
  if (typeof id !== "string") return null;
  const number = id.split("@")[0]?.split(":")[0]?.replace(/\D/g, "");
  if (!number) return null;
  return `••••${number.slice(-2)}`;
}

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export class RezeBotManager {
  constructor() {
    this.state = "disconnected";
    this.socket = null;
    this.authStore = null;
    this.baileys = null;
    this.currentQr = null;
    this.connectedAt = null;
    this.lastConnectedAt = null;
    this.accountName = null;
    this.phoneNumberMasked = null;
    this.lastErrors = [];
    this.publisher = null;
    this.logger = null;
    this.lockClient = null;
    this.started = false;
    this.manuallyDisconnected = false;
    this.connectionPromise = null;
    this.reconnectTimer = null;
    this.reconnectAttempt = 0;
    this.generation = 0;
  }

  setLogger(logger) {
    this.logger = logger;
  }

  setPublisher(publisher) {
    this.publisher = publisher;
    this.publish("bot:status", this.getStatus());
  }

  publish(event, payload) {
    try {
      this.publisher?.(event, payload);
    } catch {
      // A disconnected dashboard client must never interrupt the WhatsApp bot.
    }
  }

  setState(state) {
    this.state = state;
    this.publish("bot:status", this.getStatus());
  }

  recordError(message, code) {
    const entry = { at: new Date().toISOString(), message };
    this.lastErrors = [entry, ...this.lastErrors].slice(0, MAX_ERRORS);
    if (code) this.logger?.warn({ code }, "REZE WhatsApp event");
    else this.logger?.warn("REZE WhatsApp event");
    this.publish("bot:status", this.getStatus());
  }

  getStatus() {
    return {
      state: this.state,
      processUptimeSeconds: Math.max(0, Math.floor(process.uptime())),
      whatsappUptimeSeconds: this.connectedAt
        ? Math.max(0, Math.floor((Date.now() - this.connectedAt) / 1000))
        : 0,
      accountName: this.accountName,
      phoneNumberMasked: this.phoneNumberMasked,
      qrAvailable: Boolean(this.currentQr),
      sessionSaved: Boolean(this.authStore?.persisted),
      lastConnectedAt: this.lastConnectedAt,
      lastErrors: this.lastErrors,
    };
  }

  getCurrentQr() {
    return this.currentQr;
  }

  async start() {
    if (this.started) return;
    this.started = true;
    await this.connect("startup");
  }

  async acquireInstanceLock() {
    if (this.lockClient) return true;

    const client = await pool.connect();
    const result = await client.query(
      "SELECT pg_try_advisory_lock($1, $2) AS acquired",
      LOCK_KEYS,
    );
    if (result.rows[0]?.acquired !== true) {
      client.release();
      this.recordError("توجد نسخة أخرى تشغّل جلسة واتساب بالفعل.");
      this.setState("blocked");
      return false;
    }

    this.lockClient = client;
    client.on("error", (error) => {
      this.logger?.error(
        { code: error?.code ?? "DATABASE_CONNECTION_LOST" },
        "REZE WhatsApp instance lock lost",
      );
      void this.handleLockLoss();
    });
    return true;
  }

  async handleLockLoss() {
    const oldSocket = this.socket;
    this.socket = null;
    this.generation += 1;
    this.manuallyDisconnected = true;
    clearTimeout(this.reconnectTimer);
    this.currentQr = null;
    this.connectedAt = null;
    if (oldSocket) {
      try {
        oldSocket.end();
      } catch {
        // The underlying connection is already gone.
      }
    }
    this.recordError("فُقد قفل الجلسة؛ أُوقف الاتصال لمنع تشغيل نسخة ثانية.");
    this.setState("blocked");
  }

  async loadBaileys() {
    try {
      const module = await import(BAILEYS_PACKAGE);
      this.baileys = module;
      return module;
    } catch (error) {
      const message = String(error?.message ?? "");
      if (
        error?.code === "ERR_MODULE_NOT_FOUND" ||
        message.includes("Cannot find package")
      ) {
        this.recordError(
          "لم تُثبّت مكتبة Baileys؛ سياسة أمان الحزم تمنع تنزيل هذا الإصدار.",
          "BAILEYS_PACKAGE_UNAVAILABLE",
        );
        this.setState("error");
        return null;
      }
      this.recordError("تعذر تحميل مكتبة Baileys من بيئة التشغيل.");
      this.setState("error");
      return null;
    }
  }

  async connect(reason = "manual") {
    if (this.connectionPromise) return this.connectionPromise;
    if (this.socket && this.state === "connected") return true;
    this.manuallyDisconnected = false;
    clearTimeout(this.reconnectTimer);

    this.connectionPromise = this.createConnection(reason).finally(() => {
      this.connectionPromise = null;
    });
    return this.connectionPromise;
  }

  async createConnection(reason) {
    this.setState(reason === "restart" ? "restarting" : "connecting");

    try {
      if (!(await this.acquireInstanceLock())) return false;
    } catch (error) {
      this.logger?.error(
        { code: error?.code ?? "DATABASE_UNAVAILABLE" },
        "REZE WhatsApp lock could not be acquired",
      );
      this.recordError("تعذر تأمين جلسة واحدة عبر قاعدة البيانات.");
      this.setState("error");
      return false;
    }

    const baileys = this.baileys ?? (await this.loadBaileys());
    if (!baileys) return false;

    try {
      const sessionSecret = process.env.SESSION_SECRET;
      if (!sessionSecret) {
        throw new Error("SESSION_SECRET is not configured.");
      }
      this.authStore = new AuthStateStore({
        sessionSecret,
        baileys,
      });
      const auth = await this.authStore.load();
      const makeWASocket = baileys.default ?? baileys.makeWASocket;
      if (typeof makeWASocket !== "function") {
        throw new Error("Baileys socket export is unavailable.");
      }

      const generation = ++this.generation;
      const socket = makeWASocket({
        auth: auth.state,
        logger: this.logger,
        markOnlineOnConnect: false,
        syncFullHistory: false,
      });
      this.socket = socket;
      socket.ev.on("creds.update", () => {
        void auth.saveCreds().catch((error) => {
          this.logger?.error(
            { code: error?.code ?? "AUTH_STATE_SAVE_FAILED" },
            "REZE WhatsApp credentials could not be saved",
          );
          this.recordError("تعذر حفظ جلسة واتساب في قاعدة البيانات.");
        });
      });
      socket.ev.on("connection.update", (update) => {
        void this.handleConnectionUpdate(update, generation, baileys);
      });
      return true;
    } catch (error) {
      this.logger?.error(
        { code: error?.code ?? "BAILEYS_CONNECTION_FAILED" },
        "REZE WhatsApp connection could not be created",
      );
      this.recordError(
        "تعذر إنشاء اتصال واتساب؛ تحقق من قاعدة البيانات وإعدادات الجلسة.",
      );
      this.setState("error");
      return false;
    }
  }

  async handleConnectionUpdate(update, generation, baileys) {
    if (generation !== this.generation) return;

    if (update.qr) {
      this.currentQr = update.qr;
      this.setState("needs_qr");
      this.publish("bot:qr", { qr: update.qr });
    }

    if (update.connection === "connecting") {
      if (!this.currentQr) this.setState("connecting");
      return;
    }

    if (update.connection === "open") {
      this.currentQr = null;
      this.connectedAt = Date.now();
      this.lastConnectedAt = new Date(this.connectedAt).toISOString();
      const user = this.socket?.user;
      this.accountName =
        typeof user?.name === "string"
          ? user.name
          : typeof user?.verifiedName === "string"
            ? user.verifiedName
            : null;
      this.phoneNumberMasked = maskPhoneNumber(user?.id);
      this.reconnectAttempt = 0;
      this.setState("connected");
      return;
    }

    if (update.connection !== "close") return;

    this.socket = null;
    this.currentQr = null;
    this.connectedAt = null;
    this.accountName = null;
    this.phoneNumberMasked = null;
    const statusCode = update.lastDisconnect?.error?.output?.statusCode;

    if (this.manuallyDisconnected) {
      this.setState("disconnected");
      return;
    }

    if (statusCode === baileys.DisconnectReason.loggedOut) {
      this.recordError(safeDisconnectMessage(statusCode), statusCode);
      this.setState("needs_qr");
      return;
    }

    this.recordError(safeDisconnectMessage(statusCode), statusCode);
    if (statusCode === baileys.DisconnectReason.restartRequired) {
      this.scheduleReconnect(1_000);
      return;
    }

    const delayMs = Math.min(
      RECONNECT_BASE_MS * 2 ** this.reconnectAttempt,
      RECONNECT_MAX_MS,
    );
    this.reconnectAttempt += 1;
    this.scheduleReconnect(delayMs);
  }

  scheduleReconnect(delayMs) {
    if (this.manuallyDisconnected) return;
    clearTimeout(this.reconnectTimer);
    this.setState("restarting");
    this.reconnectTimer = setTimeout(() => {
      void this.connect("reconnect");
    }, delayMs);
  }

  async closeSocket() {
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    const oldSocket = this.socket;
    this.socket = null;
    this.generation += 1;
    this.currentQr = null;
    this.connectedAt = null;

    if (oldSocket) {
      try {
        oldSocket.end();
      } catch {
        // Connection shutdown should continue even if the socket already ended.
      }
    }
    await wait(150);
  }

  async disconnect() {
    this.manuallyDisconnected = true;
    await this.closeSocket();
    this.accountName = null;
    this.phoneNumberMasked = null;
    this.setState("disconnected");
    return true;
  }

  async restartConnection() {
    if (!this.baileys) {
      await this.connect("restart");
      return false;
    }
    this.manuallyDisconnected = true;
    this.setState("restarting");
    await this.authStore?.save();
    await this.closeSocket();
    this.manuallyDisconnected = false;
    return this.connect("restart");
  }

  async resetSession() {
    if (!this.baileys) {
      await this.connect("restart");
      return false;
    }
    this.manuallyDisconnected = true;
    this.setState("restarting");
    await this.closeSocket();
    try {
      this.authStore ??= new AuthStateStore({
        sessionSecret: process.env.SESSION_SECRET,
        baileys: this.baileys,
      });
      await this.authStore.reset();
      this.manuallyDisconnected = false;
      return this.connect("restart");
    } catch (error) {
      this.logger?.error(
        { code: error?.code ?? "SESSION_RESET_FAILED" },
        "REZE WhatsApp session could not be reset",
      );
      this.recordError("تعذر إعادة تعيين جلسة واتساب.");
      this.setState("error");
      return false;
    }
  }

  async shutdown() {
    this.manuallyDisconnected = true;
    await this.closeSocket();
    if (this.lockClient) {
      try {
        await this.lockClient.query(
          "SELECT pg_advisory_unlock($1, $2)",
          LOCK_KEYS,
        );
      } catch {
        // A lost connection releases its advisory lock automatically.
      }
      this.lockClient.release();
      this.lockClient = null;
    }
    this.setState("disconnected");
  }
}

export const botManager = new RezeBotManager();
