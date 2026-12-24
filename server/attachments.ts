import type { PoolClient } from "pg";
import { z } from "zod";
import { fail } from "./db.js";

const upload = z.strictObject({
  name: z
    .string()
    .min(1)
    .max(240)
    .refine((name) => !/[\p{Cc}/\\]/u.test(name)),
  base64: z.base64().min(1).max(6990508),
});
export const uploads = {
  file: upload.optional(),
  files: z.array(upload).max(10).optional(),
};

type Attachment = { filename: string; content: Buffer };
export function webFiles(input: {
  file?: z.infer<typeof upload>;
  files?: z.infer<typeof upload>[];
}) {
  if (input.file && input.files) fail(400, "Use either file or files");
  const files = (input.files ?? (input.file ? [input.file] : [])).map((f) => ({
    filename: f.name,
    content: Buffer.from(f.base64, "base64"),
  }));
  if (files.reduce((size, f) => size + f.content.length, 0) > 5242880)
    fail(413, "Attachments exceed 5 MiB total");
  return files;
}

export async function addMessage(
  tx: PoolClient,
  ticket: number,
  author: number,
  body: string,
  internal: boolean,
  files: Attachment[],
  received?: Date,
) {
  const {
    rows: [saved],
  } = await tx.query<{ id: number }>(
    "insert into messages(ticket_id,author_id,body,internal,filename,attachment,created_at) values($1,$2,$3,$4,$5,$6,coalesce($7::timestamptz,now())) returning id",
    [
      ticket,
      author,
      body,
      internal,
      files[0]?.filename,
      files[0]?.content,
      received,
    ],
  );
  for (let i = 1; i < files.length; i++)
    await tx.query(
      "insert into message_files(message_id,position,filename,attachment) values($1,$2,$3,$4)",
      [saved.id, i + 1, files[i].filename, files[i].content],
    );
  return saved;
}
