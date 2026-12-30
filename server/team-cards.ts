import type { PoolClient } from "pg";
import { z } from "zod";
import { audit } from "./auth.js";
import { sensitive, type Suggestion } from "./retrieval.js";
import { createTicket } from "./tickets.js";

export const sensitiveNotice =
  "Contact IT directly. Remove any credentials or sensitive details before submitting a new request. · 請直接聯絡客服，並先移除密碼及敏感資訊再送出新申請。";

export async function offerTicket(
  tx: PoolClient,
  event: string,
  user: number,
  issue: string,
  result?: Suggestion,
) {
  await tx.query("delete from teams_drafts where expires<=now()");
  const {
    rows: [{ token }],
  } = await tx.query(
    "insert into teams_drafts(event,issue,handoff) values($1,$2,$3) returning token",
    [
      event,
      issue,
      result
        ? {
            intent: result.intent,
            reason: result.reason,
            sources: result.sources.map(({ id, version, line }) => ({
              id,
              version,
              line,
            })),
          }
        : null,
    ],
  );
  const { rows } = await tx.query(
    `select id,tag,name from assets a where kind='Hardware' and
      (assigned_to=$1 or exists(select 1 from allocations where asset_id=a.id and user_id=$1))
     order by tag limit 20`,
    [user],
  );
  const card = {
    type: "AdaptiveCard",
    version: "1.3",
    body: [
      {
        type: "TextBlock",
        text: "Need more help? · 需要協助嗎？",
        wrap: true,
        weight: "Bolder",
      },
      {
        type: "Input.Text",
        id: "subject",
        label: "Subject · 主旨",
        maxLength: 240,
        isRequired: true,
        errorMessage: "Enter a subject · 請輸入主旨",
        value: issue.split("\n")[0].trim().slice(0, 240),
      },
      ...(rows.length
        ? [
            {
              type: "Input.ChoiceSet",
              id: "device",
              label: "Device · 設備",
              value: "0",
              choices: [
                { title: "None · 無", value: "0" },
                ...rows.map((row) => ({
                  title: (row.tag + " · " + row.name).slice(0, 100),
                  value: String(row.id),
                })),
              ],
            },
          ]
        : []),
      {
        type: "Input.Toggle",
        id: "notify",
        title: "Notify me of public replies here · 在此接收公開回覆通知",
        value: "false",
      },
      {
        type: "TextBlock",
        wrap: true,
        text: "Submit your original question to IT within 30 minutes. · 30 分鐘內可將原問題送交 IT。",
      },
    ],
    actions: [
      {
        type: "Action.Submit",
        title: "Create ticket · 建立工單",
        data: { action: "createTicket", token },
      },
    ],
  };
  await tx.query("update teams_inbox set card=$2 where event=$1", [
    event,
    card,
  ]);
}

const submission = z.object({
  action: z.literal("createTicket"),
  token: z.uuid(),
  subject: z.string().trim().min(1).max(240),
  device: z
    .string()
    .regex(/^\d{1,10}$/)
    .transform(Number)
    .pipe(z.number().max(2147483647))
    .optional(),
  notify: z.enum(["true", "false"]).optional(),
});
export async function confirmTicket(
  tx: PoolClient,
  event: string,
  user: number,
  value: unknown,
) {
  const input = submission.safeParse(value);
  if (!input.success) return "Check your ticket details · 請確認工單資料";
  const { subject, device, notify, token } = input.data;
  const {
    rows: [draft],
  } = await tx.query(
    `select d.issue,d.handoff from teams_drafts d join teams_inbox i on d.event=i.event
      join teams_inbox a on a.event=$2 and a.tenant=i.tenant and a.bot=i.bot
         and a.actor=i.actor and a.conversation=i.conversation and a.external_id=i.external_id
      where d.token=$1 and d.expires>now() for update of d`,
    [token, event],
  );
  if (!draft)
    return "Card expired or already submitted. Ask again. · 卡片已失效，請重新提問。";
  // Also protect cards issued before the sensitive-input check was added.
  if (sensitive(draft.issue) || sensitive(subject)) {
    await tx.query("delete from teams_drafts where token=$1", [token]);
    return sensitiveNotice;
  }
  if (
    device &&
    !(
      await tx.query(
        `select id from assets a where id=$1 and kind='Hardware' and
      (assigned_to=$2 or exists(select 1 from allocations where asset_id=a.id and user_id=$2)) for share`,
        [device, user],
      )
    ).rowCount
  )
    return "Device no longer available · 設備已無法選擇";
  await tx.query("delete from teams_drafts where token=$1", [token]);
  const id = await createTicket(tx, user, {
    subject,
    body: draft.issue,
    category: "Teams",
    asset_id: device || null,
  });
  // Only the server-side snapshot bound to this single-use card is trusted.
  if (draft.handoff)
    await audit(tx, "ticket", id, user, "Assistant handoff", draft.handoff);
  if (notify === "true")
    await tx.query(
      `insert into teams_subscriptions(tenant,bot,actor,service,conversation,external_id,ticket)
     select tenant,bot,actor,service,conversation,external_id,$2 from teams_inbox where event=$1`,
      [event, id],
    );
  return (
    "Ticket #" +
    id +
    " · 已建立工單" +
    (notify === "true" ? " · stop #" + id + " · 取消訂閱" : "")
  );
}

export async function stopAlerts(
  tx: PoolClient,
  event: string,
  ticket: number,
) {
  const { rowCount } = await tx.query(
    `delete from teams_subscriptions s using teams_inbox i
      where i.event=$1 and s.ticket=$2 and s.tenant=i.tenant and s.bot=i.bot
      and s.actor=i.actor and s.external_id=i.external_id and s.conversation=i.conversation`,
    [event, ticket],
  );
  return rowCount
    ? "Notifications stopped · 已取消訂閱"
    : "No subscription · 尚未訂閱";
}
