import { useState } from "react";
import { text, Pagination } from "./ui.js";
import { Form, api, date, t, useData } from "./ui.js";
type Snapshot = {
  inbound: boolean;
  smtp: boolean;
  mailIssues: {
    id: number;
    received_at: string;
    state: string;
    sender: string | null;
    reason: string;
    attempts: number;
  }[];
  controls: {
    name: string;
    state: string;
    pending: boolean;
    paused: boolean;
  }[];
  runs: {
    id: number;
    name: string;
    mode: string;
    state: string;
    created_at: string;
    summary: {
      read: number;
      created: number;
      updated: number;
      exported: number;
      conflicts: string[];
      totalConflicts: number;
      error?: string;
    };
  }[];
  failed: { id: number; ticket_id: number; reason: string }[];
};
export function Controls() {
  const { value, notice } = useData<Snapshot>("admin/sync");
  if (!value) return notice;
  return (
    <section className="panel stack pad">
      {notice}
      <h2>{t("Delivery and synchronization", "投遞與同步")}</h2>
      <div>
        {t("Incoming email", "郵件收件")} ·{" "}
        {value.inbound ? t("Enabled", "啟用") : t("Off", "停用")}
      </div>
      <div>
        {t("Outgoing email", "郵件寄送")} ·{" "}
        {value.smtp ? t("Enabled", "啟用") : t("Off", "停用")}
      </div>
      <RequesterReviews />
      {value.mailIssues.length > 0 && (
        <details>
          <summary>
            {t("Mailbox exceptions", "信件異常")} ({value.mailIssues.length})
          </summary>
          {value.mailIssues.map((job) => (
            <div key={job.id} className="bar">
              <span>
                #{job.id} · {date(job.received_at)} · {job.sender} · {job.state}{" "}
                · {job.reason} ({job.attempts})
              </span>
              {job.state !== "rejected" && (
                <Form
                  onSave={async () => {
                    await api("admin/mailbox/retry", "POST", { id: job.id });
                  }}
                >
                  <button>{t("Retry intake", "重新收件")}</button>
                </Form>
              )}
            </div>
          ))}
        </details>
      )}
      {value.failed.map((job) => (
        <div key={job.id} className="bar">
          <a href={"#tickets/" + job.ticket_id}>
            {job.reason} #{job.ticket_id}
          </a>
          <Form
            onSave={async () => {
              await api("admin/retry", "POST", { id: job.id });
            }}
          >
            <button type="submit">{t("Retry notification", "重試通知")}</button>
          </Form>
        </div>
      ))}
      {value.controls.map((c) => (
        <div key={c.name} className="bar">
          <span>
            <strong>{c.name}</strong> ·{" "}
            {c.paused
              ? t("Paused", "暫停")
              : c.pending
                ? t("Queued", "排隊中")
                : c.state}
          </span>
          {c.state !== "disabled" && (
            <div className="row">
              <Form
                onSave={async () => {
                  await api("admin/sync", "POST", {
                    name: c.name,
                    action: c.paused ? "resume" : "pause",
                  });
                }}
              >
                <button type="submit">
                  {c.paused ? t("Resume", "繼續") : t("Pause", "暫停")}
                </button>
              </Form>
              <Form
                onSave={async () => {
                  await api("admin/sync", "POST", {
                    name: c.name,
                    action: "run",
                  });
                }}
              >
                <button type="submit" disabled={c.paused || c.pending}>
                  {t("Run now", "立即執行")}
                </button>
              </Form>
            </div>
          )}
        </div>
      ))}
      {!!value.runs.length && (
        <div className="scroll">
          <table>
            <thead>
              <tr>
                {t(
                  "Source,Time,Mode,State,Read,New,Changed,Sent,Conflicts",
                  "來源,時間,模式,狀態,讀取,新增,更新,送出,衝突",
                )
                  .split(",")
                  .map((k) => (
                    <th key={k}>{k}</th>
                  ))}
              </tr>
            </thead>
            <tbody>
              {value.runs.map((r) => (
                <tr key={r.id}>
                  <td>{r.name}</td>
                  <td>{date(r.created_at)}</td>
                  <td>{r.mode}</td>
                  <td>
                    {r.state} {r.summary.error}
                  </td>
                  <td>{r.summary.read}</td>
                  <td>{r.summary.created}</td>
                  <td>{r.summary.updated}</td>
                  <td>{r.summary.exported}</td>
                  <td>
                    {r.summary.totalConflicts ? (
                      <details>
                        <summary>{r.summary.totalConflicts}</summary>
                        {r.summary.conflicts.map((v, i) => (
                          <p key={i}>{v}</p>
                        ))}
                      </details>
                    ) : (
                      0
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

type Review = {
  id: number;
  scope: string;
  item_id: string;
  field: string;
  lookup_id: string;
  email: string | null;
  valid: boolean | null;
  reason: string | null;
  version: number;
};
function RequesterReviews() {
  const [page, go] = useState(1);
  const path = "admin/requester-reviews";
  const { value, notice } = useData<{ rows: Review[]; total: number }>(
    path + "?page=" + page,
  );
  if (!value || (!value.total && page === 1)) return notice;
  return (
    <details className="review-list">
      <summary>
        {t("SharePoint requester review", "核對 SharePoint 申請人")} (
        {value.total})
      </summary>
      {notice}
      <p>
        {t(
          "Check the original item and directory first. A decision applies to this item on the next audit or import. Revoking it leaves earlier imports intact.",
          "請先核對來源工單與目錄。確認結果只用於下次稽核或匯入這一筆工單。撤銷後會保留已匯入的資料。",
        )}
      </p>
      {value.rows.map((r) => (
        <details key={r.id}>
          <summary>
            #{r.item_id} · {r.field} {r.lookup_id} ·{" "}
            {r.email
              ? r.valid
                ? r.email
                : t("Account changed", "帳號已變更")
              : t("Needs review", "待核對")}
          </summary>
          <p>{r.scope}</p>
          {r.reason && (
            <p>
              {r.email} · {r.reason}
            </p>
          )}
          <Form
            key={r.version}
            onSave={async (data) => {
              await api(path + "/" + r.id, "PUT", {
                version: r.version,
                email: r.email ? null : text(data, "email"),
                reason: text(data, "reason"),
              });
            }}
          >
            {!r.email && (
              <label>
                {t("Verified account email", "已核實的帳號信箱")}
                <input name="email" type="email" required autoComplete="off" />
              </label>
            )}
            <label>
              {t("Reason for decision", "核對或撤銷原因")}
              <input name="reason" required maxLength={500} />
            </label>
            <button>
              {r.email
                ? t("Revoke mapping", "撤銷對應")
                : t("Confirm requester", "確認申請人")}
            </button>
          </Form>
        </details>
      ))}
      <Pagination page={page} go={go} total={value.total} size={10} compact />
    </details>
  );
}
