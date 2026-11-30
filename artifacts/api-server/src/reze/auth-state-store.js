import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";
import { pool } from "@workspace/db";

const AUTH_ROW_ID = "whatsapp";
const CIPHER = "aes-256-gcm";

function deriveEncryptionKey(secret) {
  return createHash("sha256")
    .update("REZE:WHATSAPP-AUTH:v1\0", "utf8")
    .update(secret, "utf8")
    .digest();
}

export class AuthStateStore {
  constructor({ sessionSecret, baileys }) {
    if (!sessionSecret) {
      throw new Error("SESSION_SECRET is required for WhatsApp session storage.");
    }
    this.sessionSecret = sessionSecret;
    this.baileys = baileys;
    this.creds = null;
    this.keyData = {};
    this.persisted = false;
    this.writeQueue = Promise.resolve();
  }

  async load() {
    const result = await pool.query(
      "SELECT ciphertext, iv, auth_tag FROM reze_whatsapp_auth_state WHERE id = $1",
      [AUTH_ROW_ID],
    );
    const row = result.rows[0];

    if (row) {
      const decipher = createDecipheriv(
        CIPHER,
        deriveEncryptionKey(this.sessionSecret),
        Buffer.from(row.iv, "base64"),
      );
      decipher.setAuthTag(Buffer.from(row.auth_tag, "base64"));
      const plaintext = Buffer.concat([
        decipher.update(Buffer.from(row.ciphertext, "base64")),
        decipher.final(),
      ]).toString("utf8");
      const saved = JSON.parse(plaintext, this.baileys.BufferJSON.reviver);
      this.creds = saved.creds;
      this.keyData = saved.keys ?? {};
      this.persisted = true;
    } else {
      this.creds = this.baileys.initAuthCreds();
      this.keyData = {};
      this.persisted = false;
    }

    const keys = {
      get: async (type, ids) => {
        const values = {};
        for (const id of ids) {
          const value = this.keyData[type]?.[id];
          if (value === undefined || value === null) continue;
          values[id] =
            type === "app-state-sync-key"
              ? this.baileys.proto.Message.AppStateSyncKeyData.fromObject(value)
              : value;
        }
        return values;
      },
      set: async (data) => {
        for (const [type, entries] of Object.entries(data)) {
          this.keyData[type] ??= {};
          for (const [id, value] of Object.entries(entries ?? {})) {
            if (value === null || value === undefined) {
              delete this.keyData[type][id];
            } else {
              this.keyData[type][id] = value;
            }
          }
          if (Object.keys(this.keyData[type]).length === 0) {
            delete this.keyData[type];
          }
        }
        await this.save();
      },
    };

    return {
      state: { creds: this.creds, keys },
      saveCreds: () => this.save(),
      isPersisted: () => this.persisted,
    };
  }

  async save() {
    const snapshot = JSON.stringify(
      { creds: this.creds, keys: this.keyData },
      this.baileys.BufferJSON.replacer,
    );
    const iv = randomBytes(12);
    const cipher = createCipheriv(
      CIPHER,
      deriveEncryptionKey(this.sessionSecret),
      iv,
    );
    const ciphertext = Buffer.concat([
      cipher.update(snapshot, "utf8"),
      cipher.final(),
    ]);
    const authTag = cipher.getAuthTag();
    const write = async () =>
      pool.query(
        `INSERT INTO reze_whatsapp_auth_state (id, ciphertext, iv, auth_tag, updated_at)
         VALUES ($1, $2, $3, $4, NOW())
         ON CONFLICT (id) DO UPDATE SET
           ciphertext = EXCLUDED.ciphertext,
           iv = EXCLUDED.iv,
           auth_tag = EXCLUDED.auth_tag,
           updated_at = NOW()`,
        [
          AUTH_ROW_ID,
          ciphertext.toString("base64"),
          iv.toString("base64"),
          authTag.toString("base64"),
        ],
      );

    const nextWrite = this.writeQueue.catch(() => undefined).then(write);
    this.writeQueue = nextWrite;
    await nextWrite;
    this.persisted = true;
  }

  async reset() {
    await this.writeQueue.catch(() => undefined);
    await pool.query(
      "DELETE FROM reze_whatsapp_auth_state WHERE id = $1",
      [AUTH_ROW_ID],
    );
    this.creds = this.baileys.initAuthCreds();
    this.keyData = {};
    this.persisted = false;
  }
}
