import type { Pool } from "pg";
import { transaction } from "./db.js";
import { z } from "zod";
const ticket = z.strictObject({
  subject: z.string().trim().min(1).max(240),
  body: z.string().trim().min(1).max(40000),
});
export async function openTicket(db: Pool, actor: number, input: unknown) {
  const data = ticket.parse(input);
  return transaction(db, async (tx) => {
    const {
      rows: [saved],
    } = await tx.query<{ id: number }>(
      "insert into tickets(requester_id,subject,body) values ($1,$2,$3) returning id",
      [actor, data.subject, data.body],
    );
    await tx.query(
      "insert into history(entity,entity_id,actor,action) values ('ticket',$1,$2,'Created')",
      [saved.id, actor],
    );
    return saved.id;
  });
}
