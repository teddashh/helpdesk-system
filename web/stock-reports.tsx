import { deskId, ticketLabel } from "./scope.js";
import { useState, useContext } from "react";
import {
  api,
  Form,
  Session,
  date,
  Empty,
  Heading,
  label,
  t,
  useData,
} from "./ui.js";
const columns = {
  purchase_date: t("Purchased", "購買日期"),
  purchase_cost: t("Purchase cost · total", "購買成本總額"),
  depreciation_months: t("Useful life (months)", "折舊月數"),
  residual_value: t("Residual value", "殘值"),
  warranty_months: t("Warranty (months)", "保固月數"),
  asset_eol_date: t("End of life", "汰換日期"),
  expiration_date: t("License expiry", "授權到期日"),
  termination_date: t("License termination", "授權終止日"),
  min_amt: t("Minimum stock", "最低庫存"),
};
export const financeKeys = Object.keys(columns);
export function FinanceFields({
  details,
}: {
  details?: Record<string, unknown>;
}) {
  return (
    <details className="stock-finance">
      <summary>
        {t("Purchasing, depreciation & alerts", "採購、折舊及到期提醒")}
      </summary>
      <div className="fields">
        {Object.entries(columns).map(([key, caption]) => {
          const value = String(details?.[key] ?? "");
          const calendar = key.endsWith("_date");
          return (
            <label key={key}>
              {caption}
              <input
                name={key}
                type={calendar ? "date" : "number"}
                step={
                  key === "purchase_cost" || key === "residual_value"
                    ? "0.000001"
                    : "1"
                }
                min={calendar ? undefined : 0}
                max={key.endsWith("_months") ? 1200 : undefined}
                defaultValue={calendar ? value.slice(0, 10) : value}
              />
            </label>
          );
        })}
      </div>
    </details>
  );
}
const concerns = {
  warranty: t("Warranty", "保固"),
  eol: t("End of life", "汰換"),
  expiry: t("License expiry", "授權到期"),
  stock: t("Low stock", "低庫存"),
  audit: t("Audit", "盤點"),
  service: t("Maintenance", "維修"),
  return: t("Expected return", "預計歸還"),
};
type Alert = {
  id: number;
  tag: string;
  name: string;
  reason: keyof typeof concerns;
  due: string;
  available: number;
  threshold: string;
};
type Summary = {
  kind: string;
  records: number;
  units: string;
  available: string;
  cost: string | null;
  value: string | null;
  maintenance: string;
};
type Report = { summary: Summary[]; alerts: Alert[]; total: number };
type Lifecycle = Summary & {
  purchased: string;
  warranty: string;
  life: string;
  residual: string;
  expiry: string;
  renewal: number | null;
  eol: string;
};
function money(value: string | null) {
  return value == null
    ? "—"
    : Number(value).toLocaleString(t("en-US", "zh-TW"), {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
}
const cost = t("Purchase cost", "採購成本");
const value = t("Book value", "帳面淨值");
const service = t("Service cost", "維修成本");
export function AssetValue({ id }: { id: number }) {
  const { value: row, notice } = useData<Lifecycle>("assets/" + id + "/value");
  if (!row) return notice;
  const entries = [
    [columns.purchase_date, date(row.purchased)],
    [cost, money(row.cost)],
    [value, money(row.value)],
    [service, money(row.maintenance)],
    [columns.depreciation_months, row.life || "—"],
    [columns.residual_value, money(row.residual)],
    [concerns.warranty, date(row.warranty)],
    [concerns.eol, date(row.eol)],
    [concerns.expiry, date(row.expiry)],
  ];
  return (
    <section className="panel">
      {notice}
      <div className="bar">
        <h2>{t("Lifecycle", "資產生命週期")}</h2>
        <strong>
          {value} {money(row.value)}
        </strong>
      </div>
      {row.renewal && (
        <p className="pad">
          <a href={"#tickets/" + row.renewal}>
            {t("Renewal ticket", "續約工單")} {ticketLabel(row.renewal)}
          </a>
        </p>
      )}
      <dl>
        {entries.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      <p className="pad muted">
        {t(
          "Straight-line depreciation uses full elapsed months and stops at residual value. Set the purchase date, cost and useful life in Edit.",
          "直線法依完整月份計算，折舊至殘值為止。可於編輯設定購買日期、成本及折舊月數。",
        )}
      </p>
    </section>
  );
}
function RenewalSettings() {
  const path = "assets/renewals";
  const { value: r, notice } = useData<{
    enabled: boolean;
    owner: string | null;
    eligible: boolean;
    cases: number;
  }>(path);
  const [result, set] = useState("");
  return (
    <details className="panel pad">
      <summary>
        {t("License renewal tickets", "授權續約工單")} ·{" "}
        {r?.enabled
          ? r.eligible
            ? r.owner
            : t("Paused · inactive owner", "暫停 · 負責人失效")
          : t("Off", "已停用")}
      </summary>
      {notice}
      {r && (
        <>
          <p>
            {t(
              "Hourly checks open a ticket assigned to you 30 days before expiry or termination. Open tickets escalate at seven days. Items on hold, pending or retired are excluded.",
              "每小時檢查。到期或終止前 30 天開單指派給您，剩 7 天時提升未結案工單的優先順序。排除保全、待審及報廢項目。",
            )}
          </p>
          <div className="row">
            <Form
              onSave={async () => {
                await api(path, "PUT", { enabled: !(r.enabled && r.eligible) });
                set("");
              }}
            >
              <button>
                {r.enabled && r.eligible
                  ? t("Disable reminders", "停用提醒")
                  : t("Enable and assign to me", "啟用並指派給我")}
              </button>
            </Form>
            {r.enabled && r.eligible && (
              <Form
                onSave={async () => {
                  const data = await api<{ processed: number }>(path, "POST");
                  set(t("Processed ", "處理筆數 ") + data.processed);
                }}
              >
                <button>{t("Check now", "立即檢查")}</button>
              </Form>
            )}
            <span role="status">
              {t("Tickets", "工單")} {r.cases} · {result}
            </span>
          </div>
        </>
      )}
    </details>
  );
}
export function StockReport() {
  const admin = useContext(Session)?.role === "admin";
  const [days, setDays] = useState("30");
  const [reason, choose] = useState("");
  const [page, setPage] = useState(1);
  const report = useData<Report>(
    "assets/reports?" +
      new URLSearchParams({ days, reason, page: String(page) }),
  );
  const r = report.value;
  return (
    <>
      <Heading back="assets" title={t("Inventory report", "資產報表")}>
        {deskId === 1 && (
          <a className="button" href="#assets?view=reconcile">
            {t("Device discrepancies", "裝置差異")}
          </a>
        )}
      </Heading>
      <div className="stack">
        {admin && <RenewalSettings />}
        <section className="panel">
          <div className="bar">
            <h2>{t("Active inventory", "在用資產")}</h2>
            <span className="muted">
              {t(
                "Retired items excluded · one accounting currency",
                "不含已報廢項目 · 單一記帳幣別",
              )}
            </span>
          </div>
          {r && (
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    {[
                      t("Type", "類別"),
                      t("Records", "筆數"),
                      t("Available / total", "可用 / 總量"),
                      cost,
                      value,
                      service,
                    ].map((k) => (
                      <th key={k}>{k}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {r.summary.map((v) => (
                    <tr key={v.kind}>
                      <td>
                        <a href={"#assets?kind=" + v.kind}>{label(v.kind)}</a>
                      </td>
                      <td>{v.records}</td>
                      <td>
                        <span className="row">
                          {v.available} / {v.units}
                          <meter
                            max={Math.max(1, Number(v.units))}
                            value={v.available}
                          />
                        </span>
                      </td>
                      <td>{money(v.cost)}</td>
                      <td>{money(v.value)}</td>
                      <td>{money(v.maintenance)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!r.summary.length && (
                <Empty>{t("No active inventory.", "尚無在用資產。")}</Empty>
              )}
            </div>
          )}
        </section>
        <section className="panel">
          <div className="bar">
            <h2>
              {t("Attention required", "待處理提醒")} {r && " · " + r.total}
            </h2>
            <div className="row">
              <select
                aria-label={t("Alert type", "提醒類型")}
                value={reason}
                onChange={(e) => {
                  choose(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">{t("All alerts", "所有提醒")}</option>
                {Object.entries(concerns).map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </select>
              <select
                aria-label={t("Window", "期間")}
                value={days}
                onChange={(e) => {
                  setDays(e.target.value);
                  setPage(1);
                }}
              >
                {[0, 7, 30, 90, 365].map((d) => (
                  <option value={d} key={d}>
                    {d
                      ? t("Through " + d + " days", "未來 " + d + " 天內")
                      : t("Due now", "已到期")}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {report.notice}
          {r?.alerts.map((a) => (
            <a
              key={a.reason + a.id}
              className="list-item"
              href={"#assets/" + a.id}
            >
              <span className="row">
                <span className="badge High">{concerns[a.reason]}</span>
                <strong>{a.tag}</strong> {a.name}
              </span>
              <span>
                {a.reason === "stock"
                  ? a.available + " / " + a.threshold
                  : date(a.due)}
              </span>
            </a>
          ))}
          {r && !r.alerts.length && (
            <Empty>{t("No alerts match.", "沒有符合條件的提醒。")}</Empty>
          )}
          {r && (r.total > 25 || page > 1) && (
            <div className="bar pager">
              <button disabled={page === 1} onClick={() => setPage(page - 1)}>
                {t("Previous", "上一頁")}
              </button>
              {page} / {Math.ceil(r.total / 25)}
              <button
                disabled={page * 25 >= r.total}
                onClick={() => setPage(page + 1)}
              >
                {t("Next", "下一頁")}
              </button>
            </div>
          )}
        </section>
      </div>
    </>
  );
}
