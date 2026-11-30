import { pgTable, text, timestamp } from "drizzle-orm/pg-core";

export const rezeWhatsappAuthState = pgTable("reze_whatsapp_auth_state", {
  id: text("id").primaryKey(),
  ciphertext: text("ciphertext").notNull(),
  iv: text("iv").notNull(),
  authTag: text("auth_tag").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});
