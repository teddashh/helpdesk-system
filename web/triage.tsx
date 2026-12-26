import { Coordination } from "./coordination.js";
import { deskId, inventoryEnabled, ticketLabel } from "./scope.js";
import { type SearchHit, messageLink } from "./queue-search.js";
import { Pagination } from "./ui.js";
import { useContext, useState, type ReactNode } from "react";
import { ListChecks } from "lucide-react";
import { priorities, type Ticket, type Conversation } from "./models.js";
import {
  api,
  label,
  Badge,
  date,
  Empty,
  Form,
  Options,
  SearchBox,
  Session,
  t,
  text,
  useData,
  useSessionValue,
} from "./ui.js";

type RequesterSnapshot = {
  id: number;
  email: string;
  department?: string;
  location?: string;
  hardwareCount: number;
  licenseCount: number;
  recentCount: number;
  equipment: {
    id: number;
    tag: string;
    name: string;
    model: string | null;
    version: number;
    status: string;
    service_state: string;
    legal_hold: boolean;
    managed: string | null;
    observed_at: string | null;
    synced: string | null;
  }[];
  licenses: {
    id: number;
    tag: string;
    name: string;
    device: string | null;
    allocation: number;
    quantity: number;
    seat: number | null;
    expiry: string | null;
  }[];
  recent: Pick<Ticket, "id" | "subject" | "status">[];
};
function service(state: string) {
  switch (state) {
    case "In service":
      return t(state, "服役中");
    case "Spare":
      return t(state, "備用");
    case "Out of service":
      return t(state, "停用");
    case "Archived":
      return t(state, "已封存");
    default:
      return t(state, "未分類");
  }
}
export function Context({ row, inbox }: { row: Conversation; inbox: boolean }) {
  const [view, show] = useState<"devices" | "seats" | "history" | null>(null);
  const [page, go] = useState(1);
  const path = "tickets/" + row.id + "/context";
  const { value, notice } = useData<RequesterSnapshot>(
    view && page > 1 ? path + "?" + view + "=" + page : path,
  );
  if (!value) return notice;
  const sections = [
    ["devices", t("Devices", "設備"), value.hardwareCount],
    ["seats", t("Licenses", "授權"), value.licenseCount],
    ["history", t("Requester history", "申請人紀錄"), value.recentCount],
  ] as const;
  const total = sections.find(([key]) => key === view)?.[2] ?? 0;
  return (
    <section
      className="case-context"
      aria-label={t("Requester workspace", "申請人工作區")}
    >
      {notice}
      <div className="row requester-line">
        <a href={"#people/" + value.id}>{row.requester}</a>
        <a href={"mailto:" + value.email}>{value.email}</a>
        <span>
          {[value.department, value.location].filter(Boolean).join(" · ")}
        </span>
        {inventoryEnabled() && row.asset_id && (
          <a href={"#assets/" + row.asset_id}>{row.asset_tag}</a>
        )}
      </div>
      <div className="section-links">
        {!row.merged_into && <Coordination key={row.id} row={row} />}
        {sections
          .filter(([key]) => key === "history" || inventoryEnabled())
          .map(([key, name, count]) => (
            <button
              type="button"
              key={key}
              aria-pressed={view === key}
              aria-expanded={view === key}
              onClick={() => {
                show(view === key ? null : key);
                go(1);
              }}
            >
              <span>{name}</span> <span>({count})</span>
            </button>
          ))}
      </div>
      {view && (
        <div className="requester-rows">
          {!total && (
            <p>
              {view === "history"
                ? t("No other tickets.", "沒有其他工單。")
                : view === "devices"
                  ? t("No assigned devices.", "名下沒有設備。")
                  : t("No assigned licenses.", "名下沒有授權。")}
            </p>
          )}
          {view === "devices" &&
            value.equipment.map((a) => {
              const seen = a.observed_at || a.synced;
              return (
                <div className="requester-record" key={a.id}>
                  <div>
                    <a href={"#assets/" + a.id}>
                      {a.tag} · {a.name}
                    </a>
                    <small>
                      {[a.model, label(a.status), service(a.service_state)]
                        .filter(Boolean)
                        .join(" · ")}
                    </small>
                  </div>
                  <div>
                    {a.legal_hold && (
                      <strong className="hold">
                        {t("Legal Hold", "法律保全")} ·{" "}
                      </strong>
                    )}
                    {deskId === 1 && a.managed && (
                      <>
                        Intune ·{" "}
                        {a.managed === "Managed"
                          ? t("Managed", "納管中")
                          : t("Missing", "未找到")}
                      </>
                    )}
                    {deskId === 1 &&
                      seen &&
                      Number.isFinite(Date.parse(seen)) && (
                        <small>
                          {a.observed_at
                            ? t("Observed", "觀測時間")
                            : t("Last sync", "上次同步")}{" "}
                          · {date(seen)}
                        </small>
                      )}
                  </div>
                  {row.asset_id === a.id ? (
                    <strong>{t("Linked", "已關聯")}</strong>
                  ) : (
                    !row.merged_into && (
                      <Form
                        onSave={async () => {
                          await api("tickets/" + row.id, "PATCH", {
                            version: row.version,
                            asset_id: a.id,
                            asset_version: a.version,
                          });
                          go(1);
                        }}
                      >
                        <button
                          type="submit"
                          aria-label={t("Link device ", "關聯設備 ") + a.tag}
                        >
                          {row.asset_id
                            ? t("Replace link", "改為關聯此設備")
                            : t("Link device", "關聯設備")}
                        </button>
                      </Form>
                    )
                  )}
                </div>
              );
            })}
          {view === "seats" &&
            value.licenses.map((a) => (
              <div
                className="requester-record"
                key={a.allocation + "-" + a.seat}
              >
                <div>
                  <a href={"#assets/" + a.id + "?tab=seats"}>
                    {a.tag} · {a.name}
                  </a>
                  <small>
                    {a.device || t("Assigned to requester", "配發給申請人")}
                  </small>
                </div>
                {a.expiry && (
                  <span>
                    {t("Expires ", "到期日 ")}
                    {a.expiry}
                  </span>
                )}
                <strong>
                  {a.seat
                    ? t("Seat ", "席位 ") + a.seat
                    : t("Quantity ", "數量 ") + a.quantity}
                </strong>
              </div>
            ))}
          {view === "history" &&
            value.recent.map((r) => (
              <div className="requester-record" key={r.id}>
                <a href={(inbox ? "#inbox/" : "#tickets/") + r.id}>
                  {ticketLabel(r.id)} {r.subject}
                </a>
                <Badge value={r.status} />
              </div>
            ))}
          {total > 5 && (
            <Pagination compact page={page} size={5} total={total} go={go} />
          )}
        </div>
      )}
    </section>
  );
}
export function Stream({ id, children }: { id?: string; children: ReactNode }) {
  const key = "stream." + useContext(Session)!.id;
  const [f, filter] = useSessionValue(key + ".filter", "active");
  const [q, search] = useSessionValue(key + ".q");
  const [index, go] = useSessionValue(key + ".page", "1");
  const [batch, select] = useState<Ticket[]>([]);
  const [message, status] = useState("");
  const page = Number(index);
  const { value, notice } = useData<{ items: SearchHit[]; total: number }>(
    "tickets/page?" +
      new URLSearchParams({ filter: f, q, page: index, size: "20" }),
  );
  return (
    <div className={"triage-grid" + (id ? " reading" : "")}>
      <section className="panel triage">
        <div className="stack pad">
          <div className="bar">
            <strong>
              {t("Inbox", "收件匣")} · {value?.total ?? "–"}
            </strong>
            <a href="#tickets">{t("Table view", "表格檢視")}</a>
          </div>
          <select
            aria-label={t("Inbox view", "篩選佇列")}
            value={f}
            onChange={(e) => {
              filter(e.target.value);
              go("1");
              select([]);
            }}
          >
            {Object.entries({
              active: t("Active", "處理中"),
              mine: t("My queue", "我的佇列"),
              unassigned: t("Unassigned", "未分派"),
              following: t("Following", "追蹤中"),
              attention: t("Team updates", "協作更新"),
              team: t("My teams", "我的團隊"),
              risk: t("SLA due within 30 min", "30 分鐘內即將逾時"),
              overdue: t("Overdue", "逾期"),
              Pending: t("Pending", "待回覆"),
              all: t("All tickets", "全部工單"),
            }).map(([v, k]) => (
              <option key={v} value={v}>
                {k}
              </option>
            ))}
          </select>
          <SearchBox
            value={q}
            hint={t("Search inbox", "搜尋收件匣")}
            change={(v) => {
              search(v.slice(0, 240));
              go("1");
              select([]);
            }}
          />
          {message && <small role="status">{message}</small>}
          {!!batch.length && (
            <Form
              onSave={async (data) => {
                await api("triage", "POST", {
                  items: batch.map(({ id, version }) => ({ id, version })),
                  assign: data.has("assign"),
                  priority: text(data, "priority") || undefined,
                });
                status(t("Tickets updated · ", "已更新工單 · ") + batch.length);
                select([]);
              }}
            >
              <label className="row">
                <input type="checkbox" name="assign" defaultChecked />
                {t("Assign to me", "指派給我")}
              </label>
              <select
                name="priority"
                aria-label={t("Change priority", "修改優先度")}
              >
                <option value="">{t("Keep priority", "保留優先度")}</option>
                <Options values={priorities} />
              </select>
              <div className="row">
                <button type="submit">
                  <ListChecks />
                  {t("Apply", "套用")} ({batch.length})
                </button>
                <button type="button" onClick={() => select([])}>
                  {t("Clear", "取消")}
                </button>
              </div>
            </Form>
          )}
        </div>
        {notice}
        {value?.items.map((x) => (
          <div
            className={"triage-item" + (String(x.id) === id ? " selected" : "")}
            key={x.id}
          >
            <input
              type="checkbox"
              aria-label={t("Select ticket", "選取工單") + " " + x.id}
              checked={batch.some((b) => b.id === x.id)}
              onChange={(e) => {
                status("");
                select(
                  e.target.checked
                    ? [...batch, x]
                    : batch.filter((b) => b.id !== x.id),
                );
              }}
            />
            <a href={"#" + messageLink(x, "inbox")}>
              <div className="bar">
                <small>
                  {ticketLabel(x.id)} · {x.requester}
                </small>
                <Badge value={x.priority} />
              </div>
              <strong>{x.subject}</strong>
              {x.snippet && <small>{x.snippet}</small>}
              <small>
                {x.assignee ?? t("Unassigned", "未指派")} · {date(x.updated_at)}
              </small>
            </a>
          </div>
        ))}
        {value && !value.items.length && (
          <Empty>{t("No tickets match", "沒有符合的工單")}</Empty>
        )}
        {value && (
          <Pagination
            compact
            size={20}
            total={value.total}
            page={page}
            go={(n) => {
              select([]);
              go(String(n));
            }}
          />
        )}
      </section>
      <div className="stack">{children}</div>
    </div>
  );
}
