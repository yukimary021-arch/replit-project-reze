import app from "./app";
import { logger } from "./lib/logger";
import { createServer } from "node:http";
import { Server as SocketIoServer } from "socket.io";
import { botManager } from "./reze/bot-manager.js";
import { readDashboardSessionFromCookieHeader } from "./reze/dashboard-auth";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

const httpServer = createServer(app);
const io = new SocketIoServer(httpServer, {
  path: "/api/socket.io",
  serveClient: false,
});

botManager.setLogger(logger);
botManager.setPublisher((event, payload) => io.emit(event, payload));

io.use((socket, next) => {
  const session = readDashboardSessionFromCookieHeader(
    socket.handshake.headers.cookie,
  );
  if (!session) {
    next(new Error("unauthorized"));
    return;
  }
  next();
});

io.on("connection", (socket) => {
  socket.emit("bot:status", botManager.getStatus());
  const qr = botManager.getCurrentQr();
  if (qr) socket.emit("bot:qr", { qr });
});

httpServer.listen(port, () => {
  logger.info({ port }, "Server listening");
  void botManager.start().catch((err: unknown) => {
    logger.error({ err }, "WhatsApp connection startup failed");
  });
});

const shutdown = (signal: string) => {
  logger.info({ signal }, "Shutting down REZE services");
  void botManager.shutdown().finally(() => {
    io.close(() => {
      logger.info("REZE services stopped");
    });
  });
};

process.once("SIGTERM", () => shutdown("SIGTERM"));
process.once("SIGINT", () => shutdown("SIGINT"));
