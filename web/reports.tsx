import { useState } from "react";
import { inventoryEnabled, ticketLabel } from "./scope.js";
import { Download } from "lucide-react";
import {
  api,
  date,
  Empty,
  Form,
  Heading,
  Options,
  t,
  text,
  useData,
} from "./ui.js";
import { priorities } from "./models.js";
import "./reports.css";

type Summary = {
  total: number;
  solved: number;
  paused: number;
  assessed: number;
  breached: number;
  first_met: number;
  first_assessed: number;
  ratings: number;
  average: number | null;
  hours: number | null;
  failures: number;
};
type Agent = Summary & { id: number | null; name: string | null };
type Device = {
  id: number;
  name: string;
  tag: string;
  incidents: number;
  failures: number;
  pending: number;
};
type Day = { day: string; opened: number; solved: number };
type Report = {
  summary: Summary;
  agents: Agent[];
  trend: Day[];
  assets: Device[];
  feedback: boolean;
};
type Incident = {
  id: number;
  asset_id: number;
  tag: string;
  subject: string;
  created_at: string;
  revision: number;
  failure: boolean | null;
};
const unassigned = t("Unassigned", "尚未指派");
const rate = (n: number, total: number) =>
  total ? Math.round((1000 * n) / total) / 10 + "%" : "—";
const met = (row: Summary) => rate(row.assessed - row.breached, row.assessed);
const first = (row: Summary) => rate(row.first_met, row.first_assessed);
const opened = t("Opened", "已建立");
const solved = t("Resolved", "已解決");
const firstReply = t("First response SLA", "首次回應達標率");
const resolution = t("Resolution SLA", "解決達標率");
const failed = t("Confirmed failures", "已確認故障");
const average = t("Average hours to resolve", "平均解決時數");
const csat = t("Satisfaction", "滿意度");
function download(report: Report) {
  const data = [
    [
      t("Assigned to", "負責人"),
      opened,
      solved,
      firstReply,
      resolution,
      average,
      ...(report.feedback ? [csat] : []),
    ],
    ...report.agents.map((row) => [
      row.name ?? unassigned,
      row.total,
      row.solved,
      first(row),
      met(row),
      row.hours ?? "",
      ...(report.feedback ? [row.average ?? ""] : []),
    ]),
  ];
  const csv = data
    .map((line) =>
      line
        .map(
          (v) =>
            '"' +
            (/^[\s=+@-]/.test(String(v)) ? "'" : "") +
            String(v).replaceAll('"', '""') +
            '"',
        )
        .join(","),
    )
    .join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" }),
  );
  a.download = "service-workload.csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function Trend({ days }: { days: Day[] }) {
  const [selection, pick] = useState<string>();
  const chosen = days.find((d) => d.day === selection) ?? days[days.length - 1];
  const max = Math.max(...days.map((d) => d.opened), 1);
  return (
    <section className="panel">
      <div className="bar">
        <h2>{t("Daily intake", "每日工單")}</h2>
        <div className="row" aria-live="polite">
          <strong>{chosen.day}</strong>
          <span className="badge Open">
            {opened} {chosen.opened}
          </span>
          <span className="badge Resolved">
            {solved} {chosen.solved}
          </span>
        </div>
      </div>
      <div
        className="report-trend"
        style={{
          gridTemplateColumns: "repeat(" + days.length + ",minmax(0,1fr))",
        }}
      >
        {days.map((d) => (
          <button
            key={d.day}
            aria-pressed={d === chosen}
            onClick={() => pick(d.day)}
            onFocus={() => pick(d.day)}
            onMouseEnter={() => pick(d.day)}
            aria-label={
              d.day +
              " " +
              opened +
              " " +
              d.opened +
              " " +
              solved +
              " " +
              d.solved
            }
          >
            <span style={{ height: (d.opened / max) * 100 + "%" }} />
            <span style={{ height: (d.solved / max) * 100 + "%" }} />
          </button>
        ))}
      </div>
      <div className="bar">
        <small>{days[0].day}</small>
        <small>{days[days.length - 1].day} UTC</small>
      </div>
    </section>
  );
}
function Incidents({
  params,
  device,
  clear,
}: {
  params: string;
  device: Device | null;
  clear: () => void;
}) {
  const [page, go] = useState(1);
  const { value, notice } = useData<{ items: Incident[]; more: boolean }>(
    "reports/incidents?" +
      params +
      "&page=" +
      page +
      (device ? "&asset_id=" + device.id : ""),
  );
  return (
    <section className="panel">
      <div className="bar">
        <h2>{t("Classify asset incidents", "分類資產事件")}</h2>
        {device && <button onClick={clear}>{device.tag} ×</button>}
      </div>
      {notice}
      {value?.items.length === 0 && (
        <Empty>{t("No linked tickets.", "沒有關聯工單。")}</Empty>
      )}
      {value?.items.map((row) => (
        <div className="list-item" key={row.id + "-" + row.revision}>
          <div>
            <small>
              {row.tag} · {date(row.created_at)}
            </small>
            <p>
              <a href={"#tickets/" + row.id}>
                {ticketLabel(row.id)} · {row.subject}
              </a>
            </p>
          </div>
          <Form
            className="row"
            onSave={async (data) => {
              const v = text(data, "failure");
              await api("reports/incidents/" + row.id, "PUT", {
                asset_id: row.asset_id,
                revision: row.revision,
                failure: v ? v === "true" : null,
              });
            }}
          >
            <select
              aria-label={
                t("Failure status", "故障狀態") + " " + ticketLabel(row.id)
              }
              name="failure"
              defaultValue={String(row.failure ?? "")}
            >
              <option value="">{t("Unreviewed", "待分類")}</option>
              <option value="true">{t("Failure", "故障")}</option>
              <option value="false">{t("Other request", "其他申請")}</option>
            </select>
            <button>{t("Save", "儲存")}</button>
          </Form>
        </div>
      ))}
      {value && (value.more || page > 1) && (
        <div className="bar">
          <button disabled={page === 1} onClick={() => go(page - 1)}>
            {t("Previous", "上一頁")}
          </button>
          {page}
          <button disabled={!value.more} onClick={() => go(page + 1)}>
            {t("Next", "下一頁")}
          </button>
        </div>
      )}
    </section>
  );
}
function SummaryTiles({ report }: { report: Report }) {
  const s = report.summary;
  const tiles = [
    [opened, s.total, solved + "  " + s.solved],
    [
      t("Unresolved", "未解決"),
      s.total - s.solved,
      t("Paused", "已暫停") + "  " + s.paused,
    ],
    [firstReply, first(s), s.first_met + " / " + s.first_assessed],
    [resolution, met(s), s.assessed - s.breached + " / " + s.assessed],
    [average, s.hours ?? "—", t("Elapsed time", "包含暫停時間")],
    ...(report.feedback
      ? [[csat, s.average ?? "—", t("Responses", "評價數") + "  " + s.ratings]]
      : []),
    ...(inventoryEnabled()
      ? [[failed, s.failures, t("Reviewed tickets", "經確認的工單")]]
      : []),
  ];
  return (
    <div className="panel report-tiles">
      {tiles.map(([title, value, detail]) => (
        <div key={title}>
          <small>{title}</small>
          <strong>{value}</strong>
          <small>{detail}</small>
        </div>
      ))}
    </div>
  );
}
export function Reports() {
  const [period, days] = useState("30");
  const [priority, choose] = useState("");
  const [device, select] = useState<Device | null>(null);
  const [agent, person] = useState<{ id: number; name: string } | null>(null);
  const params =
    "days=" +
    period +
    (priority ? "&priority=" + priority : "") +
    (agent ? "&agent=" + agent.id : "");
  const { value, notice } = useData<Report>("reports?" + params);
  return (
    <div className="stack">
      <Heading title={t("Service reports", "服務報表")}>
        {value && (
          <button onClick={() => download(value)}>
            <Download />
            {t("Workload CSV", "工作量 CSV")}
          </button>
        )}
      </Heading>
      <section className="panel toolbar">
        <select
          value={period}
          aria-label={t("Period", "期間")}
          onChange={(e) => {
            days(e.target.value);
            select(null);
          }}
        >
          {[7, 30, 90].map((n) => (
            <option value={n} key={n}>
              {t("Last " + n + " days", "最近 " + n + " 天")}
            </option>
          ))}
        </select>
        <select
          value={priority}
          aria-label={t("Priority", "優先度")}
          onChange={(e) => {
            choose(e.target.value);
            select(null);
          }}
        >
          <option value="">{t("All priorities", "所有優先度")}</option>
          <Options values={priorities} />
        </select>
        {agent && (
          <button
            onClick={() => {
              person(null);
              select(null);
            }}
          >
            {agent.name} ×
          </button>
        )}
        <small>
          {t(
            "Tickets opened in the selected UTC period. Imports need a known opening date and are excluded from SLA rates. Duration requires both timestamps.",
            "統計所選 UTC 期間建立的工單。匯入工單須有原始開單時間，不列入 SLA 達標率。處理時長須有完整起訖時間。",
          )}
        </small>
      </section>
      {notice}
      {value && (
        <>
          <SummaryTiles report={value} />
          <Trend days={value.trend} />
          <section className="panel">
            <div className="bar">
              <h2>{t("Agent workload", "客服工作量")}</h2>
            </div>
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>{t("Assigned to", "負責人")}</th>
                    <th>{opened}</th>
                    <th>{solved}</th>
                    <th>{firstReply}</th>
                    <th>{resolution}</th>
                    <th>{average}</th>
                    {value.feedback && <th>{csat}</th>}
                  </tr>
                </thead>
                <tbody>
                  {value.agents.map((row) => (
                    <tr key={row.id ?? 0}>
                      <td>
                        <button
                          className="bare"
                          onClick={() => {
                            person({
                              id: row.id ?? 0,
                              name: row.name ?? unassigned,
                            });
                            select(null);
                          }}
                        >
                          {row.name ?? unassigned}
                        </button>
                      </td>
                      <td>{row.total}</td>
                      <td>{row.solved}</td>
                      <td>{first(row)}</td>
                      <td>{met(row)}</td>
                      <td>{row.hours ?? "—"}</td>
                      {value.feedback && <td>{row.average ?? "—"}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!value.agents.length && (
              <Empty>
                {t("No tickets in this period.", "此期間沒有工單。")}
              </Empty>
            )}
          </section>
          {inventoryEnabled() && (
            <div className="report-devices">
              <section className="panel">
                <div className="bar">
                  <h2>{t("Equipment reliability", "設備可靠性")}</h2>
                  <small>
                    {t(
                      "Top 50 by confirmed failures",
                      "依確認故障數排序，前 50 名",
                    )}
                  </small>
                </div>
                {value.assets.map((row) => (
                  <div key={row.id} className="list-item">
                    <div>
                      <strong>
                        {row.tag} · {row.name}
                      </strong>
                      <p>
                        <small>
                          {failed} {row.failures} / {row.incidents} ·{" "}
                          {t("Unreviewed", "待分類")} {row.pending}
                        </small>
                      </p>
                    </div>
                    <button
                      aria-pressed={row.id === device?.id}
                      onClick={() => select(row)}
                    >
                      {t("Review", "查閱")}
                    </button>
                  </div>
                ))}
                {!value.assets.length && (
                  <Empty>{t("No linked assets.", "沒有相關資產。")}</Empty>
                )}
              </section>
              <Incidents
                key={params + "-" + device?.id}
                params={params}
                device={device}
                clear={() => select(null)}
              />
            </div>
          )}
        </>
      )}
    </div>
  );
}
