export type BotState =
  | "connected"
  | "disconnected"
  | "connecting"
  | "restarting"
  | "needs_qr"
  | "error"
  | "blocked";

export type BotError = {
  at: string;
  message: string;
};

export type BotStatus = {
  state: BotState;
  processUptimeSeconds: number;
  whatsappUptimeSeconds: number;
  accountName: string | null;
  phoneNumberMasked: string | null;
  qrAvailable: boolean;
  sessionSaved: boolean;
  lastConnectedAt: string | null;
  lastErrors: BotError[];
};

export class RezeBotManager {
  setLogger(logger: unknown): void;
  setPublisher(publisher: (event: string, payload: unknown) => void): void;
  getStatus(): BotStatus;
  getCurrentQr(): string | null;
  start(): Promise<void>;
  connect(reason?: string): Promise<boolean>;
  disconnect(): Promise<boolean>;
  restartConnection(): Promise<boolean>;
  resetSession(): Promise<boolean>;
  shutdown(): Promise<void>;
}

export const botManager: RezeBotManager;
