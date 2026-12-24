import { Launch } from "./launch.js";
import { useState } from "react";
import type { Settings } from "./models.js";
import { text, Pagination, Form, api, date, t, useData } from "./ui.js";
type Snapshot = {
  totals: { incoming: number; outgoing: number; reports: number };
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
      intune?: {
        newPending: number;
        serialMatches: number;
        linked: number;
        skipped: number;
      };
      conflicts: string[];
      totalConflicts: number;
      error?: string;
    };
  }[];
  failed: {
    id: number;
    ticket_id: number;
    reason: string;
    bounce_status: string | null;
  }[];
};
export function Controls({
  integrations,
}: {
  integrations: Settings["integrations"];
}) {
  const [incoming, mailPage] = useState(1),
    [outgoing, retryPage] = useState(1),
    [reports, runPage] = useState(1);
  const size = 10;
  const { value, notice } = useData<Snapshot>(
    `admin/sync?incoming=${incoming}&outgoing=${outgoing}&reports=${reports}&size=${size}`,
  );
  if (!value) return notice;
  return (
    <section className="panel stack pad">
      {notice}
      <h2>{t("Delivery and synchronization", "投遞與同步")}</h2>
      <div className="row">
        <span>
          {t("Incoming email", "郵件收件")} ·{" "}
          {value.inbound ? t("Enabled", "啟用") : t("Off", "停用")}
        </span>
        <span>
          {t("Outgoing email", "郵件寄送")} ·{" "}
          {value.smtp ? t("Enabled", "啟用") : t("Off", "停用")}
        </span>
        <span>
          {t("Undelivered messages", "未投遞訊息")} · {value.totals.outgoing}
        </span>
      </div>
      <Launch />
      <RequesterReviews />
      {(value.totals.incoming > 0 || incoming > 1) && (
        <details open className="mail-issues">
          <summary>
            {t("Mailbox exceptions", "信件異常")} ({value.totals.incoming})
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
          <Pagination
            page={incoming}
            size={size}
            total={value.totals.incoming}
            go={mailPage}
            compact
          />
        </details>
      )}
      {(value.totals.outgoing > 0 || outgoing > 1) && (
        <details open>
          <summary>
            {t("Failed deliveries", "投遞失敗")} ({value.totals.outgoing})
          </summary>
          {value.failed.map((job) => (
            <div key={job.id} className="bar">
              <a href={"#tickets/" + job.ticket_id}>
                {job.reason} #{job.ticket_id}
                {job.bounce_status &&
                  " · " + t("Bounced", "退信") + " " + job.bounce_status}
              </a>
              <Form
                onSave={async () => {
                  await api("admin/retry", "POST", { id: job.id });
                }}
              >
                <button type="submit">
                  {t("Retry notification", "重試通知")}
                </button>
              </Form>
            </div>
          ))}
          <Pagination
            page={outgoing}
            size={size}
            total={value.totals.outgoing}
            go={retryPage}
            compact
          />
        </details>
      )}
      <h3>{t("Connectors", "連接器")}</h3>
      {!integrations.length && (
        <p>
          {t(
            "No connector has reported yet. Check the worker configuration before starting an import.",
            "尚未收到連接器報告。開始匯入前請核對背景服務設定。",
          )}
        </p>
      )}
      {integrations
        .filter((i) => i.name !== "Bridge")
        .map((i) => {
          const c = value.controls.find((entry) => entry.name === i.name);
          return (
            <div key={i.name} className="bar">
              <div>
                <strong>{i.name}</strong> ·{" "}
                {c?.paused
                  ? t("Paused", "暫停")
                  : c?.pending
                    ? t("Queued", "排隊中")
                    : i.state}
                {i.state === "ok" ? null : (
                  <p>
                    {i.state === "disabled"
                      ? t("Disabled by configuration", "尚未啟用")
                      : i.state === "conflict"
                        ? t(
                            "Review conflicts in sync history.",
                            "請在同步紀錄核對衝突。",
                          )
                        : i.message}
                  </p>
                )}
                <small>{date(i.updated_at)}</small>
              </div>
              {c && c.state !== "disabled" && (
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
          );
        })}
      {(value.totals.reports > 0 || reports > 1) && (
        <section>
          <h3>{t("Sync history", "同步紀錄")}</h3>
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
                    <td>
                      {r.name}
                      {r.summary.intune && (
                        <details>
                          <summary>{t("Device matches", "裝置比對")}</summary>
                          <p>
                            {t("New pending", "新增待核對")} ·{" "}
                            {r.summary.intune.newPending}
                          </p>
                          <p>
                            {t("Serial matches", "序號相符")} ·{" "}
                            {r.summary.intune.serialMatches}
                          </p>
                          <p>
                            {t("Linked", "已連結")} · {r.summary.intune.linked}
                          </p>
                          <p>
                            {t("Withheld", "已保留")} ·{" "}
                            {r.summary.intune.skipped}
                          </p>
                        </details>
                      )}
                    </td>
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
          <Pagination
            page={reports}
            size={size}
            total={value.totals.reports}
            go={runPage}
          />
        </section>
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
    <details className="review-list" open={page > 1}>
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
