import { useContext, useState, type ReactNode } from "react";
import { ListChecks, ChevronLeft, ChevronRight } from "lucide-react";
import { priorities, type Ticket } from "./models.js";
import {
  api,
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

export function Context({ id }: { id: number }) {
  const { value, notice } = useData<{
    recent: Ticket[];
    equipment: { id: number; tag: string; name: string }[];
    department?: string;
    location?: string;
    email: string;
  }>("tickets/" + id + "/context");
  return (
    <details className="pad" open>
      <summary>{t("Requester history", "申請人紀錄")}</summary>
      {notice}
      {value && (
        <div className="stack">
          <div>
            <a href={"mailto:" + value.email}>{value.email}</a>
            <small>
              {[value.department, value.location].filter(Boolean).join(" · ")}
            </small>
          </div>
          {!!value.equipment.length && (
            <div className="row">
              {value.equipment.map((a) => (
                <a
                  className="badge"
                  key={a.id}
                  href={"#assets/" + a.id}
                  title={a.name}
                >
                  {a.tag}
                </a>
              ))}
            </div>
          )}
          {value.recent.map((r) => (
            <a key={r.id} href={"#inbox/" + r.id}>
              #{r.id} {r.subject}
            </a>
          ))}
        </div>
      )}
    </details>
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
  const { value, notice } = useData<{ items: Ticket[]; total: number }>(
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
            <a href={"#inbox/" + x.id}>
              <div className="bar">
                <small>
                  #{x.id} · {x.requester}
                </small>
                <Badge value={x.priority} />
              </div>
              <strong>{x.subject}</strong>
              <small>
                {x.assignee ?? t("Unassigned", "未指派")} · {date(x.updated_at)}
              </small>
            </a>
          </div>
        ))}
        {value && !value.items.length && (
          <Empty>{t("No tickets match", "沒有符合的工單")}</Empty>
        )}
        <div className="bar pad">
          <button
            disabled={page === 1}
            aria-label={t("Previous", "上一頁")}
            onClick={() => {
              select([]);
              go(String(page - 1));
            }}
          >
            <ChevronLeft />
          </button>
          {page}
          <button
            disabled={!value || page * 20 >= value.total}
            aria-label={t("Next", "下一頁")}
            onClick={() => {
              select([]);
              go(String(page + 1));
            }}
          >
            <ChevronRight />
          </button>
        </div>
      </section>
      <div className="stack">{children}</div>
    </div>
  );
}
