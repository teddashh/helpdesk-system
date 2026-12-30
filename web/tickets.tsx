import { attachments } from "./uploads.js";
import { Delivery } from "./delivery.js";
import {
  deskApi,
  deskId,
  inventoryEnabled,
  knowledgeEnabled,
  ticketLabel,
} from "./scope.js";
import { Pagination } from "./ui.js";
import { CaseTools, Properties, Category } from "./case.js";
import { ListView, Work, ticketState } from "./list.js";
import { Assistant, Handoff, handoffLabel, intentLabel } from "./assistant.js";
import { Person } from "./person.js";
import { Context, Stream } from "./triage.js";
import { Macros } from "./policy.js";
import { Presence, Relations, useTab } from "./workspace.js";
import { useContext, useEffect, useRef, useState } from "react";
import {
  ArrowUpDown,
  Clock,
  FileDown,
  LockKeyhole,
  Paperclip,
  Pencil,
  Plus,
  Reply,
  Send,
} from "lucide-react";
import {
  priorities,
  statuses,
  type Article,
  type Asset,
  type Conversation,
  type Ticket,
} from "./models.js";
import {
  api,
  Badge,
  date,
  Dialog,
  Empty,
  Form,
  Heading,
  History,
  label,
  Options,
  SearchBox,
  Session,
  t,
  text,
  useData,
  useSessionValue,
  useStaff,
} from "./ui.js";

function open(ticket: Ticket) {
  return ticket.status === "Open" || ticket.status === "Pending";
}
function overdue(ticket: Ticket) {
  return open(ticket) && Date.parse(ticket.due_at) < Date.now();
}
export function NewTicket({ asset }: { asset?: number }) {
  return (
    <a
      className="button primary"
      href={
        "#tickets/new" + (inventoryEnabled() && asset ? "?asset=" + asset : "")
      }
    >
      <Plus />
      {t("New ticket", "新增工單")}
    </a>
  );
}
export function Dashboard() {
  const { value, notice } = useData<{
    tickets: Ticket[];
    assets: Asset[];
    counts: Record<string, number>;
    active: number;
    late: number;
    mine: number;
  }>("dashboard");
  const staff = useStaff();
  const visible = value?.tickets;
  const inventory = inventoryEnabled();
  const total =
    inventory && value
      ? Object.values(value.counts).reduce((x, y) => x + y, 0)
      : undefined;
  return (
    <>
      <Heading title={t("Dashboard", "儀表板")}>
        <NewTicket />
      </Heading>
      {notice}
      <div className="stats">
        <a href="#tickets?filter=active">
          <strong>{value?.active ?? "–"}</strong>
          <span>{t("Active tickets", "進行中的工單")}</span>
        </a>
        {staff && (
          <a href="#tickets?filter=mine">
            <strong>{value?.mine ?? "–"}</strong>
            <span>{t("Assigned to me", "指派給我")}</span>
          </a>
        )}
        <a
          href="#tickets?filter=overdue"
          className={value?.late ? "danger" : ""}
        >
          <strong>{value?.late ?? "–"}</strong>
          <span>{t("Overdue", "已逾期")}</span>
        </a>
        {inventory && (
          <a href="#assets">
            <strong>{total ?? "–"}</strong>
            <span>
              {staff
                ? t("Inventory records", "資產紀錄")
                : t("My assets", "我的資產")}
            </span>
          </a>
        )}
      </div>
      <div className={inventory ? "split" : "stack"}>
        <section className="panel">
          <div className="bar">
            <h2>{t("Due next", "依到期日排序")}</h2>
            <a href="#tickets">{t("View tickets", "所有工單")}</a>
          </div>
          {visible &&
            (!visible.length ? (
              <Empty>
                {t(
                  "No active tickets. New requests will appear here.",
                  "目前沒有進行中的工單。新申請會出現在這裡。",
                )}
              </Empty>
            ) : (
              <TicketTable rows={visible} compact />
            ))}
        </section>
        {inventory && (
          <section className="panel">
            <div className="bar">
              <h2>
                {staff
                  ? t("Asset status", "資產狀態")
                  : t("Assigned equipment", "獲配設備")}
              </h2>
              <a href="#assets">{t("View all", "查看全部")}</a>
            </div>
            {value &&
              (staff ? (
                ["Ready", "Deployed", "Pending", "Repair", "Retired"].map(
                  (status) => (
                    <a
                      className="list-item"
                      key={status}
                      href={"#assets?status=" + status}
                    >
                      <Badge value={status} />
                      <strong>{value.counts[status] ?? 0}</strong>
                    </a>
                  ),
                )
              ) : !total ? (
                <Empty>{t("No assets assigned.", "尚未配發資產。")}</Empty>
              ) : (
                value.assets.map((asset) => (
                  <a
                    key={asset.id}
                    className="list-item"
                    href={"#assets/" + asset.id}
                  >
                    {asset.name}
                    <strong>{asset.tag}</strong>
                  </a>
                ))
              ))}
          </section>
        )}
      </div>
    </>
  );
}

function Due({ row }: { row: Ticket }) {
  if (row.paused_at) return <span>{t("Paused", "暫停中")}</span>;
  return open(row) ? (
    <span className={overdue(row) ? "danger" : ""}>
      {overdue(row) && <strong>{t("Overdue", "逾期")} · </strong>}
      {date(row.due_at)}
    </span>
  ) : (
    <span className="muted">{label(row.status)}</span>
  );
}
function TicketTable({
  rows,
  compact = false,
}: {
  rows: Ticket[];
  compact?: boolean;
}) {
  return (
    <div className="scroll">
      <table>
        <thead>
          <tr>
            <th>{t("Subject", "主旨")}</th>
            <th>{t("Priority", "優先度")}</th>
            {!compact && (
              <>
                <th>{t("Status", "狀態")}</th>
                <th>{t("Assigned to", "負責人")}</th>
                {inventoryEnabled() && <th>{t("Asset", "資產")}</th>}
              </>
            )}
            <th>{t("SLA due", "SLA 到期")}</th>
            {!compact && <th>{t("Requested", "建立時間")}</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <td className="subject">
                <a href={"#tickets/" + row.id}>
                  <span className="muted">{ticketLabel(row.id)}</span>{" "}
                  {row.subject}
                </a>
                <small>
                  {row.requester} · {row.category}
                </small>
              </td>
              <td>
                <Badge value={row.priority} />
              </td>
              {!compact && (
                <>
                  <td>
                    <span className={"badge " + row.status}>
                      {ticketState(row)}
                    </span>
                  </td>
                  <td>{row.assignee ?? t("Unassigned", "尚未指派")}</td>
                  {inventoryEnabled() && (
                    <td>
                      {row.asset_id ? (
                        <a href={"#assets/" + row.asset_id}>{row.asset_tag}</a>
                      ) : (
                        "—"
                      )}
                    </td>
                  )}
                </>
              )}
              <td>
                <Due row={row} />
              </td>
              {!compact && <td>{date(row.created_at)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
function TicketList({ params }: { params: URLSearchParams }) {
  const work = useContext(Work);
  const prefix =
    "queue." +
    useContext(Session)!.id +
    "." +
    (params.get("filter") || "default") +
    ".";
  const [filter, setFilter] = useSessionValue(
    prefix + "filter",
    params.get("filter") || "all",
  );
  const [priority, setPriority] = useSessionValue(prefix + "priority");
  const [query, search] = useSessionValue(prefix + "query");
  const [order, sort] = useSessionValue(prefix + "order", "updated");
  const [size, setSize] = useSessionValue(prefix + "size", "25");
  const [index, go] = useSessionValue(prefix + "page", "1");
  const [term, settle] = useState(query);
  useEffect(() => {
    const timer = setTimeout(() => settle(query), 180);
    return () => clearTimeout(timer);
  }, [query]);
  const page = Number(index);
  const { value, notice } = useData<{ items: Ticket[]; total: number }>(
    "tickets/page?" +
      new URLSearchParams({
        filter,
        priority,
        q: term,
        sort: order,
        size,
        page: index,
      }),
  );
  const total = value?.total ?? 0;
  const last = Math.max(1, Math.ceil(total / Number(size)));
  useEffect(() => {
    if (value && page > last) go(String(last));
  }, [value, last, page, go]);
  const reset = (change: (value: string) => void) => (v: string) => {
    go("1");
    change(v);
  };
  return (
    <>
      <Heading title={t("My tickets", "我的工單")}>
        <NewTicket />
      </Heading>

      <section className="panel pad stack start-help">
        <strong>{t("How can we help?", "需要什麼協助？")}</strong>
        <span>
          {inventoryEnabled()
            ? t(
                "Describe the issue in a new ticket, add a screenshot and choose your device. Reply here to keep updates together.",
                "新增工單時請描述問題，可附上截圖並選擇設備。後續請在同一張工單回覆。",
              )
            : t(
                "Choose a service or open a ticket. You can attach files and follow up in the same conversation.",
                "請選擇服務或新增工單，可附上檔案並在同一張工單追蹤進度。",
              )}
        </span>
        <div className="row">
          <a href="#portal">
            {inventoryEnabled()
              ? t("Request equipment or a service", "申請設備或服務")
              : t("Browse services", "瀏覽服務")}
          </a>
          {knowledgeEnabled() && (
            <a href="#articles">{t("Find a solution", "搜尋解決方案")}</a>
          )}
          {work?.mail && <a href={"mailto:" + work.mail}>{work.mail}</a>}
        </div>
      </section>
      <section className="panel queue-list">
        <div className="toolbar">
          <SearchBox
            value={query}
            change={reset(search)}
            hint={
              inventoryEnabled()
                ? t("Search tickets, people or assets", "搜尋工單、人員或資產")
                : t("Search tickets or people", "搜尋工單或人員")
            }
          />
          <select
            aria-label={t("Queue", "佇列")}
            value={filter}
            onChange={(e) => reset(setFilter)(e.target.value)}
          >
            <option value="all">{t("All tickets", "所有工單")}</option>
            <option value="active">
              {t("Active tickets", "進行中的工單")}
            </option>
            <option value="overdue">{t("Overdue", "已逾期")}</option>
            <Options values={statuses} />
          </select>
          <select
            aria-label={t("Filter priority", "篩選優先度")}
            value={priority}
            onChange={(e) => reset(setPriority)(e.target.value)}
          >
            <option value="">{t("All priorities", "所有優先度")}</option>
            <Options values={priorities} />
          </select>
          <label className="row">
            <ArrowUpDown />
            <select
              aria-label={t("Sort by", "排序")}
              value={order}
              onChange={(e) => reset(sort)(e.target.value)}
            >
              <option value="created">{t("Newest first", "最新建立")}</option>
              <option value="updated">{t("Last updated", "最近更新")}</option>
              <option value="due">{t("Due first", "最早到期")}</option>
              <option value="priority">
                {t("Highest priority", "最高優先度")}
              </option>
            </select>
          </label>
        </div>
        {notice}
        {value &&
          (total ? (
            <>
              <TicketTable rows={value.items} />
              <Pagination
                total={total}
                page={page}
                size={Number(size)}
                go={(n) => go(String(n))}
                resize={(n) => reset(setSize)(String(n))}
              />
            </>
          ) : (
            <Empty>{t("No tickets match.", "沒有符合條件的工單。")}</Empty>
          ))}
      </section>
    </>
  );
}

function TicketForm({
  from,
  record,
  asset,
  done,
}: {
  from?: string | null;
  record?: Ticket;
  asset?: string | null;
  done?: () => void;
}) {
  const staff = useStaff();
  const user = useContext(Session);
  const inventory = inventoryEnabled();
  const handoffKey =
    knowledgeEnabled() && from
      ? "desk.handoff." + deskId + "." + user?.id + "." + from
      : "";
  const [handoff] = useState<{
    body: string;
    intent: string;
    reason: string;
  } | null>(() => {
    try {
      return handoffKey
        ? JSON.parse(sessionStorage.getItem(handoffKey) ?? "null")
        : null;
    } catch {
      return null;
    }
  });
  const [attach, setAttach] = useState(!!handoff);
  const questions = handoff?.body ?? "";
  useEffect(() => {
    if (handoffKey) sessionStorage.removeItem(handoffKey);
  }, [handoffKey]);
  const [requester, setRequester] = useState(record?.requester_id ?? user?.id);
  const [mine, scope] = useState(false);
  const [assetQuery, find] = useState("");
  const [selected, pick] = useState(String(record?.asset_id ?? asset ?? ""));
  const assets = useData<{ items: Asset[]; total: number }>(
    inventory
      ? "assets/page?size=50&q=" +
          encodeURIComponent(assetQuery) +
          (staff && mine && requester ? "&owner=" + requester : "")
      : "",
  );
  const pinned = useData<Asset>(
    inventory &&
      selected &&
      !assets.value?.items.some((x) => String(x.id) === selected)
      ? "assets/" + selected
      : "",
  );

  return (
    <>
      {assets.notice}
      {pinned.notice}
      <Form
        className={staff && !record ? "case-new" : "stack"}
        onSave={async (data) => {
          const fields = {
            subject: text(data, "subject"),
            category: text(data, "category"),
            priority: text(data, "priority"),
            ...(inventory
              ? { asset_id: Number(data.get("asset_id")) || null }
              : {}),
            ...(staff
              ? { assignee_id: Number(data.get("assignee_id")) || null }
              : {}),
          };
          if (record) {
            await api("tickets/" + record.id, "PATCH", {
              ...fields,
              version: record.version,
              status: text(data, "status"),
            });
            done?.();
          } else {
            const { id } = await api<{ id: number }>("tickets", "POST", {
              ...fields,
              ...(attach && handoff && from ? { assistantThread: from } : {}),
              files: await attachments(data.getAll("initialFile")),
              body: text(data, "body"),
              ...(staff ? { requester_id: requester } : {}),
            });
            location.hash = "tickets/" + id;
          }
        }}
      >
        <div className="stack case-description">
          {" "}
          <label>
            {t("Subject", "主旨")}
            <input
              name="subject"
              required
              maxLength={240}
              defaultValue={
                record?.subject ?? questions.split("\n")[0].slice(0, 240)
              }
            />
          </label>
          {!record && (
            <label>
              {t("Description", "說明")}
              <textarea
                name="body"
                defaultValue={questions}
                required
                rows={6}
                placeholder={t(
                  "What happened? Include the time, location and any error message.",
                  "請說明問題、發生時間、位置和錯誤訊息。",
                )}
                maxLength={40000}
              />
            </label>
          )}
          {handoff && (
            <label className="row">
              <input
                type="checkbox"
                checked={attach}
                onChange={(e) => setAttach(e.target.checked)}
              />
              {t(
                "Share handoff reason and source references",
                "分享轉交原因和來源編號",
              )}{" "}
              · {handoffLabel(handoff.reason)}
            </label>
          )}
          {!record && knowledgeEnabled() && <Assistant opening />}
          {!record && (
            <label>
              {t(
                "Screenshots or files · up to 10, 5 MiB total",
                "截圖或附件 · 最多 10 個，合計 5 MiB",
              )}
              <input name="initialFile" type="file" multiple />
            </label>
          )}
        </div>
        <div className="fields case-fields">
          {" "}
          {staff && !record && (
            <Person
              name="requester_id"
              initial={requester}
              onSelect={(value) => {
                setRequester(value);
                pick("");
                scope(!!value);
              }}
            />
          )}
          {staff && <Person name="assignee_id" initial={record?.assignee_id} />}
          <label>
            {t("Priority", "優先度")}
            <select name="priority" defaultValue={record?.priority ?? "Normal"}>
              <Options values={priorities} />
            </select>
          </label>
          {record && (
            <label>
              {t("Status", "狀態")}
              <select name="status" defaultValue={record.status}>
                <Options values={statuses} />
              </select>
            </label>
          )}
          <Category
            value={
              record?.category ??
              (handoff ? intentLabel(handoff.intent) : undefined)
            }
          />{" "}
          {inventory && (
            <div className="stack">
              <label>
                {t("Find an asset", "尋找資產")}
                <input
                  type="search"
                  value={assetQuery}
                  onChange={(e) => find(e.target.value)}
                  maxLength={240}
                />
              </label>
              {staff && requester && (
                <label className="row">
                  <input
                    type="checkbox"
                    checked={mine}
                    onChange={(e) => {
                      scope(e.target.checked);
                      pick("");
                    }}
                  />
                  {t(
                    "Only this requester’s equipment and licenses",
                    "只看申請人的設備與授權",
                  )}
                </label>
              )}
              <label>
                {t("Linked asset", "相關資產")}
                <select
                  name="asset_id"
                  value={selected}
                  onChange={(e) => pick(e.target.value)}
                >
                  <option value="">{t("No asset", "無資產")}</option>
                  {pinned.value && (
                    <option value={selected}>
                      {pinned.value.tag} · {pinned.value.name}
                    </option>
                  )}
                  {assets.value?.items
                    .slice()
                    .sort(
                      (a, b) =>
                        Number(b.assigned_to === requester) -
                        Number(a.assigned_to === requester),
                    )
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.tag} · {a.name}
                        {a.assigned_to === requester ? " ✓" : ""}
                      </option>
                    ))}
                </select>
              </label>
              {assets.value && assets.value.total > 50 && (
                <small>
                  {t(
                    "First 50 results. Narrow your search.",
                    "顯示前 50 筆，請縮小搜尋範圍。",
                  )}
                </small>
              )}
            </div>
          )}
        </div>
        <div className="row end">
          <button
            type="submit"
            disabled={
              inventory &&
              (!assets.value ||
                (Boolean(selected) &&
                  !assets.value.items.some((x) => String(x.id) === selected) &&
                  !pinned.value))
            }
            className="primary"
          >
            {record
              ? t("Save changes", "儲存變更")
              : t("Create ticket", "建立工單")}
          </button>
        </div>
      </Form>
    </>
  );
}

function Composer({ row }: { row: Ticket }) {
  const id = row.id;
  const staff = useStaff();
  const [internal, setInternal] = useState(false);
  const user = useContext(Session)!;
  const [body, setBody] = useSessionValue("reply." + user.id + "." + id);
  const [privateBody, setPrivate] = useSessionValue(
    "note." + user.id + "." + id,
  );
  const [file, setFile] = useState("");
  const area = useRef<HTMLTextAreaElement>(null);
  const articles = useData<Article[]>(
    staff && knowledgeEnabled() ? "articles" : "",
  );
  const draft = internal ? privateBody : body;
  const write = internal ? setPrivate : setBody;
  const switchMode = (value: boolean) => {
    if (value !== internal) {
      setFile("");
      setInternal(value);
    }
    area.current?.focus();
  };
  return (
    <section className={"panel pad editor " + (internal ? "note" : "")}>
      {staff && <Presence id={id} editing={!!draft.trim()} />}
      {staff && !internal && knowledgeEnabled() && (
        <Assistant
          key={id}
          ticket={id}
          insert={(answer) => write(body + (body ? "\n" : "") + answer)}
        />
      )}
      <Form
        onSave={async (data, form) => {
          const files = await attachments(data.getAll("file"));
          await api("tickets/" + id + "/messages", "POST", {
            body: text(data, "body"),
            internal,
            ...(!internal && data.get("after")
              ? { status: text(data, "after"), version: row.version }
              : {}),
            files,
          });
          setFile("");
          write("");
          form.reset();
        }}
      >
        <div className="bar">
          <div className="row">
            <button
              type="button"
              aria-pressed={!internal}
              onClick={() => switchMode(false)}
            >
              <Reply />
              {t("Reply", "回覆")}
            </button>
            {staff && (
              <button
                type="button"
                aria-pressed={internal}
                onClick={() => switchMode(true)}
              >
                <LockKeyhole />
                {t("Internal note", "內部備註")}
              </button>
            )}
          </div>
          {articles.value && articles.value.length > 0 && (
            <select
              aria-label={t("Insert article", "插入文章")}
              value=""
              onChange={(e) => {
                const article = articles.value?.find(
                  (a) => a.id === Number(e.target.value),
                );
                if (article) write(draft + (draft ? "\n" : "") + article.body);
              }}
            >
              <option value="">{t("Insert article", "插入文章")}</option>
              {articles.value
                .filter((a) => !a.internal || internal)
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.title}
                  </option>
                ))}
            </select>
          )}
        </div>
        {articles.notice}
        <label>
          {internal
            ? t("Visible to support staff only", "僅客服人員可見")
            : t("Public reply", "公開回覆")}
          <textarea
            ref={area}
            rows={5}
            name="body"
            value={draft}
            onChange={(e) => write(e.target.value)}
            maxLength={40000}
            onKeyDown={(e) => {
              if (
                (e.ctrlKey || e.metaKey) &&
                e.key === "Enter" &&
                (draft.trim() || file)
              ) {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }}
          />
        </label>
        <div className="bar">
          <label className="file">
            <Paperclip />
            {file ||
              t(
                "Attach up to 10 files · 5 MiB total",
                "最多 10 個附件 · 合計 5 MiB",
              )}
            <input
              type="file"
              key={String(internal)}
              name="file"
              multiple
              onChange={(e) =>
                setFile(
                  Array.from(e.target.files ?? [], (f) => f.name).join(", "),
                )
              }
            />
          </label>
          {staff && !internal && (
            <select name="after" aria-label={t("After replying", "回覆後")}>
              <option value="">{t("Reply only", "只回覆")}</option>
              <option value="Pending">{t("Set pending", "設為待回覆")}</option>
              <option value="Resolved">{t("Mark solved", "標為已解決")}</option>
              <option value="Closed">{t("Close ticket", "關閉工單")}</option>
            </select>
          )}
          <button
            className="primary"
            type="submit"
            disabled={!draft.trim() && !file}
          >
            <Send />
            {internal ? t("Add note", "新增備註") : t("Send reply", "傳送回覆")}
          </button>
        </div>
      </Form>
    </section>
  );
}
function MessageText({ text }: { text: string }) {
  const quote = text.search(
    /\n(?:On [^\n]{2,250} wrote:|-----Original Message-----|From: [^\n]+\r?\nSent: |寄件者[：:][^\n]+\r?\n(?:傳送時間|寄件日期)[：:]|> )/i,
  );
  if (quote < 1) return <p className="prose">{text}</p>;
  return (
    <>
      <p className="prose">{text.slice(0, quote)}</p>
      <details>
        <summary>{t("Show quoted text", "查看引用內容")}</summary>
        <p className="prose">{text.slice(quote + 1)}</p>
      </details>
    </>
  );
}
function TicketDetail({ id, inbox = false }: { id: number; inbox?: boolean }) {
  const { value: row, notice } = useData<Conversation>("tickets/" + id);
  const [editing, edit] = useState<Ticket | null>(null);
  const staff = useStaff();
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (
        e.key === "r" &&
        !document.querySelector("dialog[open]") &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.metaKey &&
        !(e.target as HTMLElement).closest("input,select,textarea")
      ) {
        e.preventDefault();
        document
          .querySelector<HTMLTextAreaElement>("textarea[name=body]")
          ?.focus();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);
  const actor = useContext(Session)!;
  useTab(row);
  const message = new URLSearchParams(location.hash.split("?")[1]).get(
    "message",
  );
  useEffect(() => {
    if (message && row?.id) {
      const target = document.getElementById("message-" + message);
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: "center" });
    }
  }, [message, row?.id]);
  const desk = staff && !inbox;
  if (!row) return notice;
  const opening = (
    <article className="entry">
      <div className="row">
        <span className="avatar">{row.requester.slice(0, 1)}</span>
        <strong>{row.requester}</strong>
        <small>{date(row.created_at)}</small>
      </div>
      <MessageText text={row.body} />
    </article>
  );
  const reply = row.merged_into ? (
    <a className="panel pad" href={"#tickets/" + row.merged_into}>
      {t("Merged into", "合併至")} {ticketLabel(row.merged_into)}
    </a>
  ) : (
    <Composer row={row} />
  );
  const title = ticketLabel(row.external_number || row.id) + " " + row.subject;
  return (
    <>
      {notice}
      {!desk && (
        <Heading back={inbox ? "inbox" : "tickets"} title={title}>
          <span className={"badge " + row.status}>{ticketState(row)}</span>
        </Heading>
      )}
      <div className={"split conversation" + (desk ? " case-view" : "")}>
        <div className="stack">
          {desk && (
            <>
              <CaseTools key={row.id} row={row} />
              <h1>{title}</h1>
            </>
          )}
          {staff && <Context row={row} inbox={inbox} />}
          {staff && knowledgeEnabled() && <Handoff row={row} />}
          {desk && reply}
          <section className="panel timeline">
            {!desk && opening}
            {(desk ? [...row.messages].reverse() : row.messages).map((m) => (
              <article
                key={m.id}
                id={"message-" + m.id}
                tabIndex={-1}
                className={"entry " + (m.internal ? "note" : "")}
              >
                <div className="bar">
                  <span className="row">
                    <span className="avatar">{m.author.slice(0, 1)}</span>
                    <strong>{m.author}</strong>
                    {m.internal && (
                      <span className="row">
                        <LockKeyhole />
                        {t("Internal note", "內部備註")}
                      </span>
                    )}
                  </span>
                  <small>{date(m.created_at)}</small>
                </div>
                <MessageText text={m.body} />
                {m.files.map((file) => (
                  <a
                    key={file.position}
                    className="row"
                    download
                    href={deskApi(
                      "files/" +
                        m.id +
                        (file.position === 1
                          ? ""
                          : "?position=" + file.position),
                    )}
                  >
                    <FileDown />
                    {file.filename}
                  </a>
                ))}
              </article>
            ))}
            {desk && opening}{" "}
          </section>
          {row.origin && (
            <div className="panel pad stack">
              <strong>{row.origin.source}</strong>
              <span>
                {t(
                  "Delivery depends on connector settings. Internal notes stay here. Check the original ticket for delivery.",
                  "公開回覆同步依連接設定而定，內部備註僅保留於此。請到原工單核對投遞結果。",
                )}
              </span>
              {row.origin.url?.startsWith("https://") && (
                <a href={row.origin.url} target="_blank" rel="noreferrer">
                  {t("Open original ticket", "開啟原始工單")} ↗
                </a>
              )}
            </div>
          )}
          {!desk && reply}{" "}
          {staff && (
            <details id="relations" className="panel pad">
              <summary>{t("Link, merge or split", "關聯、合併或分拆")}</summary>
              <Relations row={row} />
            </details>
          )}
          {staff && <Delivery key={row.id} id={row.id} />}
          {!staff && !open(row) && !row.merged_into && (
            <a className="button" href="#portal/feedback">
              {t("Rate support", "服務評分")}
            </a>
          )}
          {staff && (
            <div id="ticket-history">
              <History entries={row.history} />
            </div>
          )}
        </div>
        <aside className="panel">
          <div className="bar">
            {desk ? (
              <div className="row">
                <span className="avatar">{row.requester.slice(0, 1)}</span>
                <strong>{row.requester}</strong>
              </div>
            ) : (
              <h2>{t("Ticket details", "工單資訊")}</h2>
            )}
            {staff && !row.merged_into && (
              <button onClick={() => edit(row)}>
                <Pencil />
                {t("Edit", "編輯")}
              </button>
            )}
          </div>
          {desk && !row.merged_into && <Properties row={row} />}
          {staff &&
            !desk &&
            !row.merged_into &&
            row.assignee_id !== actor.id && (
              <Form
                className="pad"
                onSave={async () => {
                  await api("tickets/" + id, "PATCH", {
                    version: row.version,
                    assignee_id: actor.id,
                  });
                }}
              >
                <button type="submit">{t("Assign to me", "指派給我")}</button>
              </Form>
            )}
          <dl>
            {(!desk || !!row.merged_into) && (
              <>
                <dt>{t("Requester", "申請人")}</dt>
                <dd>{row.requester}</dd>
                <dt>{t("Assigned to", "負責人")}</dt>
                <dd>
                  {row.assignee ??
                    row.group_name ??
                    t("Unassigned", "尚未指派")}
                </dd>
                <dt>{t("Priority", "優先度")}</dt>
                <dd>
                  <Badge value={row.priority} />
                </dd>
                <dt>{t("Category", "分類")}</dt>
                <dd>{row.category}</dd>
              </>
            )}{" "}
            {inventoryEnabled() && (
              <>
                <dt>{t("Asset", "資產")}</dt>
                <dd>
                  {row.asset_id ? (
                    <a href={"#assets/" + row.asset_id}>{row.asset_tag}</a>
                  ) : (
                    "—"
                  )}
                </dd>
              </>
            )}
            <dt>
              <Clock /> {t("SLA due", "SLA 到期")}
            </dt>
            <dd>
              <Due row={row} />
            </dd>
            <dt>{t("First response", "首次回覆")}</dt>
            <dd>
              {row.first_reply
                ? date(row.first_reply)
                : row.paused_at
                  ? t("Paused", "暫停中")
                  : t("Due ", "到期 ") + date(row.reply_due)}
            </dd>
            {row.resolved_at && (
              <>
                <dt>{t("Resolved", "解決時間")}</dt>
                <dd>{date(row.resolved_at)}</dd>
              </>
            )}
          </dl>

          {staff && !row.merged_into && <Macros row={row} />}
          {!staff && !row.merged_into && (
            <div className="pad">
              <Form
                onSave={async () => {
                  await api("tickets/" + id, "PATCH", {
                    version: row.version,
                    status: open(row) ? "Closed" : "Open",
                  });
                }}
              >
                <button type="submit">
                  {open(row)
                    ? t("Close ticket", "關閉工單")
                    : t("Reopen ticket", "重新開啟")}
                </button>
              </Form>
            </div>
          )}
        </aside>
      </div>
      {editing && (
        <Dialog title={t("Edit ticket", "編輯工單")} close={() => edit(null)}>
          <TicketForm record={editing} done={() => edit(null)} />
        </Dialog>
      )}
    </>
  );
}
export function Tickets({
  id,
  params,
}: {
  id?: string;
  params: URLSearchParams;
}) {
  const staff = useStaff();
  if (id === "new")
    return (
      <>
        {staff ? (
          <div className="commands new-menu">
            <a
              className="button"
              href={"#tickets" + (sessionStorage.getItem("desk.queue") || "")}
            >
              ← {t("Tickets", "工單")}
            </a>
            <h1>{t("New ticket", "新增工單")}</h1>
          </div>
        ) : (
          <Heading back="tickets" title={t("New ticket", "新增工單")} />
        )}
        <section className={staff ? "new-request" : "panel pad narrow"}>
          <TicketForm
            key={params.toString()}
            from={params.get("from")}
            asset={params.get("asset")}
          />
        </section>
      </>
    );
  if (id) return <TicketDetail key={id} id={Number(id)} />;
  return staff ? <ListView params={params} /> : <TicketList params={params} />;
}

export function InboxView({ id }: { id?: string }) {
  return (
    <Stream id={id}>
      {id ? (
        <TicketDetail key={id} id={Number(id)} inbox />
      ) : (
        <>
          <Heading title={t("Inbox", "收件匣")}>
            <NewTicket />
          </Heading>
          <div className="panel pad">
            {t(
              "Open a conversation or select tickets to assign and prioritize.",
              "選擇一張工單查看對話，或勾選多張工單批次指派與調整優先度。",
            )}
          </div>
        </>
      )}
    </Stream>
  );
}
