import { useState } from "react";
import { date, Pagination, refresh, t, useData } from "./ui.js";

interface DeliveryRow {
  id: number;
  recipient: string;
  reason: string;
  state:
    | "accepted"
    | "bounced"
    | "cancelled"
    | "failed"
    | "legacy"
    | "queued"
    | "retrying";
  attempts: number;
  cancelled_reason: "inactive" | "merged" | "unavailable" | "reassigned" | null;
  cancelled_at: string | null;
  sent_at: string | null;
  bounced_at: string | null;
  bounce_status: string | null;
}

export function Delivery({ id }: { id: number }) {
  const [expanded, expand] = useState(false);
  const [page, go] = useState(1);
  const { value, notice } = useData<{ rows: DeliveryRow[]; total: number }>(
    expanded ? "tickets/" + id + "/delivery?page=" + page : "",
  );
  const states = {
    accepted: t("Accepted by SMTP", "郵件伺服器已接受"),
    bounced: t("Bounced", "退信"),
    cancelled: t("Cancelled", "已取消"),
    failed: t("Failed", "投遞失敗"),
    legacy: t("Legacy record · unverified", "歷史紀錄 · 未驗證"),
    queued: t("Queued", "排隊中"),
    retrying: t("Retrying", "重試中"),
  };
  const reasons = {
    inactive: t("Inactive account", "帳號已停用"),
    merged: t("Ticket merged", "工單已合併"),
    unavailable: t("Message unavailable", "訊息無法存取"),
    reassigned: t("Recipient changed", "收件者已變更"),
  };
  return (
    <details
      className="panel pad"
      onToggle={(e) => expand(e.currentTarget.open)}
    >
      <summary>{t("Email delivery history", "電子郵件投遞紀錄")}</summary>
      {notice}
      {value && (
        <div className="stack">
          <div className="bar">
            <small>
              {value.total
                ? t(
                    "SMTP acceptance does not confirm delivery to the inbox.",
                    "郵件伺服器接受郵件不代表已送達收件匣。",
                  )
                : t(
                    "No email notifications for this ticket.",
                    "這張工單沒有郵件通知。",
                  )}
            </small>
            <button type="button" onClick={refresh}>
              {t("Refresh", "重新整理")}
            </button>
          </div>
          {value.rows.map((row) => {
            const time = row.bounced_at || row.cancelled_at || row.sent_at;
            return (
              <div key={row.id} className="bar">
                <span>
                  {row.recipient} · {row.reason}
                </span>
                <span>
                  <strong>{states[row.state]}</strong>
                  {row.bounce_status && " · " + row.bounce_status}
                  {row.cancelled_reason &&
                    " · " + reasons[row.cancelled_reason]}
                  {row.attempts > 0 &&
                    " · " +
                      t("Failed attempts", "失敗次數") +
                      " " +
                      row.attempts}
                  {time && <small> · {date(time)}</small>}
                </span>
              </div>
            );
          })}
          <Pagination
            compact
            page={page}
            size={10}
            total={value.total}
            go={go}
          />
        </div>
      )}
    </details>
  );
}
