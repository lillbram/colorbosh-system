import { pgTable, uuid, text, jsonb, timestamp } from "drizzle-orm/pg-core";
import { users } from "./users";

// Records Miu prepared and is waiting for the owner to confirm.
export const miuPending = pgTable("miu_pending", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id),
  payload: jsonb("payload").notNull(),
  status: text("status").notNull().default("pending"), // pending | processing | done | failed | cancelled
  result: text("result"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
