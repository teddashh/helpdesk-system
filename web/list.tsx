import { deskLink, ticketLabel } from "./scope.js";
import { LinkIncident } from "./coordination.js";
import { type SearchHit, messageLink, SavedViews } from "./queue-search.js";
import { Pagination } from "./ui.js";
import { createContext, useContext, useState, useEffect } from "react";
import { createPortal } from "react-dom";
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  Check,
  Download,
  Filter,
  Grid2X2,
  Mail,
  MailOpen,
  Plus,
  Share2,
  UserCheck,
  Users,
  X,
  Search,
} from "lucide-react";
import { type Ticket, priorities, statuses } from "./models.js";
import {
  api,
  t,
  Session,
  Options,
  errorText,
  label,
  useData,
  useSessionValue,
} from "./ui.js";

export const homeViews = [
  ["mine", t("My tickets", "我的工單")],
  ["my-overdue", t("My overdue", "我的逾期工單")],
  ["group", t("Group tickets", "群組工單")],
  ["unassigned", t("Unassigned", "未指派")],
  ["unread", t("Unread", "未讀")],
];
export type DeskWork = {
  list: string | null;
  counts: Record<string, number>;
  categories: string[];
  groups: { id: number; name: string }[];
  mail: string | null;
};
export const Work = createContext<DeskWork | undefined>(undefined);
export function ticketState(row: Ticket) {
  if (row.status === "Open")
    return row.assignee_id || row.group_id
      ? t("In progress", "處理中")
      : t("New", "新單");
  return row.status === "Resolved" ? t("Solved", "已解決") : label(row.status);
}
type Row = SearchHit & { activity: number; unread: boolean };
const headings = [
  ["id", t("Ticket ID", "工單編號")],
  ["status", t("Status", "狀態")],
  ["subject", t("Title", "標題")],
  ["priority", t("Priority", "優先度")],
  ["due", t("Due date", "到期日")],
  ["category", t("Category", "分類")],
  ["assignee", t("Assigned to", "負責人")],
  ["requester", t("Requester", "申請人")],
];
const fields = (r: Row) => [
  ticketLabel(r.external_number || r.id).slice(1),
  ticketState(r),
  r.subject,
  label(r.priority),
  new Date(r.due_at).toLocaleDateString(t("en-US", "zh-TW")),
  r.category,
  r.assignee || r.group_name || "",
  r.requester,
];
function download(rows: Row[]) {
  const csv = [headings.map((h) => h[1]), ...rows.map(fields)]
    .map((row) =>
      row
        .map(
          (v) =>
            '"' +
            (/^\s*[=+@-]/.test(v) ? "'" : "") +
            v.replaceAll('"', '""') +
            '"',
        )
        .join(","),
    )
    .join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" }),
  );
  a.download = "tickets.csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
type Edit = Pick<Row, "id" | "version" | "priority" | "category">;
export function ListView({ params }: { params: URLSearchParams }) {
  const user = useContext(Session)!,
    work = useContext(Work);
  const filter = params.get("filter") || "all",
    prefix = "list." + user.id + "." + filter + ".";
  const [priority, setPriority] = useSessionValue(prefix + "priority"),
    [q, search] = useSessionValue(prefix + "q"),
    [sort, order] = useSessionValue(prefix + "order", "updated"),
    [asc, setAsc] = useSessionValue(prefix + "asc", "0"),
    [category, setCategory] = useSessionValue(prefix + "category"),
    [from, setFrom] = useSessionValue(prefix + "from"),
    [to, setTo] = useSessionValue(prefix + "to"),
    [page, go] = useSessionValue(prefix + "page", "1"),
    [size, resize] = useSessionValue(prefix + "size", "25");
  const [term, settle] = useState(q);
  const [selected, select] = useState<Row[]>([]);
  const [draft, edit] = useState<Edit[]>();
  const [panel, toggle] = useState(Boolean(priority || category || from || to));
  const [busy, lock] = useState(false),
    [feedback, say] = useState(""),
    [error, report] = useState("");
  const [host, mount] = useState<HTMLElement | null>(null);
  useEffect(() => {
    mount(document.getElementById("ticket-search"));
    sessionStorage.setItem(
      "desk.queue",
      filter === "all" ? "" : "?filter=" + encodeURIComponent(filter),
    );
  }, [filter]);
  useEffect(() => {
    const timer = setTimeout(() => settle(q), 180);
    return () => clearTimeout(timer);
  }, [q]);
  const url = new URLSearchParams({
    filter,
    priority,
    q: term,
    from,
    to,
    sort,
    asc,
    category,
    page,
    size,
  });
  const { value, notice } = useData<{ total: number; items: Row[] }>(
    "tickets/page?" + url,
  );
  const rows = value?.items ?? [],
    total = value?.total ?? 0,
    limit = Number(size),
    index = Number(page);
  const allMine =
    selected.length > 0 && selected.every((r) => r.assignee_id === user.id);
  const locked = busy || !!draft;
  useEffect(() => {
    if (
      value &&
      selected.some(
        (v) =>
          !value.items.some(
            (row) =>
              row.id === v.id &&
              row.version === v.version &&
              row.activity === v.activity,
          ),
      )
    ) {
      select([]);
      if (!busy)
        say(
          t(
            "The list changed. Select the tickets again.",
            "清單已更新，請重新選取工單。",
          ),
        );
    }
  }, [value, selected, busy]);
  const reset = (n = 1) => {
    go(String(n));
    select([]);
    report("");
    say("");
  };
  const change = (fn: (s: string) => void) => (v: string) => {
    fn(v);
    reset();
  };
  const pick = (row: Row, checked: boolean) =>
    select((old) =>
      checked ? [...old, row] : old.filter((v) => v.id !== row.id),
    );
  const execute = async (action: () => Promise<void>) => {
    if (busy) return;
    lock(true);
    report("");
    say("");
    try {
      await action();
      select([]);
    } catch (e) {
      report(errorText(e));
    } finally {
      lock(false);
    }
  };
  const assign = (group?: number) =>
    execute(async () => {
      await api("triage", "POST", {
        items: selected.map(({ id, version }) => ({ id, version })),
        assign: !group,
        group_id: group,
      });
      say(t("Assigned", "已指派") + " · " + selected.length);
    });
  const mark = (read: boolean) =>
    execute(async () => {
      await api("tickets/read", "POST", {
        items: selected.map(({ id, activity }) => ({ id, activity })),
        read,
      });
      say(
        (read
          ? t("Marked as read", "已標記為已讀")
          : t("Marked as unread", "已標記為未讀")) +
          " · " +
          selected.length,
      );
    });
  const save = () =>
    execute(async () => {
      if (draft?.length) await api("tickets/grid", "POST", { rows: draft });
      edit(undefined);
      say(t("Saved", "已儲存"));
    });
  const update = (r: Row, changes: Partial<Edit>) =>
    edit((old) => {
      const entry = old?.find((e) => e.id === r.id) ?? {
        id: r.id,
        version: r.version,
        priority: r.priority,
        category: r.category,
      };
      return [
        ...(old || []).filter((e) => e.id !== r.id),
        { ...entry, ...changes },
      ];
    });
  const share = () =>
    execute(async () => {
      await navigator.clipboard.writeText(
        selected.map((r) => deskLink("tickets/" + r.id)).join("\n"),
      );
      say(t("Ticket links copied", "已複製工單連結"));
    });
  const searchField = (
    <label className="ticket-search">
      <Search />
      <input
        type="search"
        aria-label={t("Search tickets", "搜尋工單")}
        placeholder={t("Search tickets", "搜尋工單")}
        title={t(
          "Search ticket text, messages, notes and filenames",
          "搜尋工單、訊息、內部備註與檔名",
        )}
        value={q}
        maxLength={240}
        disabled={locked}
        onChange={(e) => change(search)(e.target.value)}
      />
    </label>
  );
  const ordered = (key: string) => {
    setAsc(sort === key && asc === "1" ? "0" : "1");
    order(key);
    reset();
  };
  const menu = (
    <div className="commands">
      {draft ? (
        <>
          <button className="primary" disabled={busy} onClick={save}>
            <Check />
            {t("Save changes", "儲存變更")}
          </button>
          <button
            disabled={busy}
            onClick={() => {
              edit(undefined);
              report("");
            }}
          >
            <X />
            {t("Cancel", "取消")}
          </button>
        </>
      ) : (
        <>
          {!selected.length && (
            <>
              {" "}
              <a className="button primary" href="#tickets/new">
                <Plus />
                {t("New", "新增")}
              </a>
              <button
                aria-label={t("Edit in grid view", "在格線中編輯")}
                onClick={() => edit([])}
                disabled={!rows.length || busy}
              >
                <Grid2X2 />
                <span className="full-command">
                  {t("Edit in grid view", "在格線中編輯")}
                </span>
                <span className="short-command">{t("Grid", "格線")}</span>
              </button>
            </>
          )}{" "}
          {!!selected.length && (
            <button disabled={busy} onClick={share}>
              <Share2 />
              {t("Share", "共用")}
            </button>
          )}
          <button
            disabled={!rows.length || busy}
            onClick={() => download(selected.length ? selected : rows)}
            title={
              selected.length
                ? t("Export selected rows", "匯出選取項目")
                : t("Export current page", "匯出本頁")
            }
          >
            <Download />
            {t("Export", "匯出")}
          </button>
          {!!selected.length && (
            <>
              <LinkIncident
                tickets={selected}
                done={(id) => {
                  select([]);
                  say(
                    t("Linked to incident #", "已連結事件 #") +
                      id +
                      t(
                        ". Open a linked ticket and select Team to post progress.",
                        "。請至工單「協作」更新進度。",
                      ),
                  );
                }}
              />
              <button disabled={busy} onClick={() => assign()}>
                <UserCheck />
                {t("Assign to me", "指派給我")}
              </button>
              {!!work?.groups.length && (
                <label className="team-choice">
                  <Users />
                  <select
                    disabled={!selected.length || busy}
                    aria-label={t("Assign to group", "指派給群組")}
                    value=""
                    onChange={(e) => {
                      if (e.target.value) void assign(Number(e.target.value));
                    }}
                  >
                    <option value="">{t("Group", "群組")}</option>
                    {work.groups.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {allMine && (
                <>
                  <button disabled={busy} onClick={() => mark(true)}>
                    <MailOpen />
                    {t("Mark as Read", "標記為已讀")}
                  </button>
                  <button disabled={busy} onClick={() => mark(false)}>
                    <Mail />
                    {t("Mark as Unread", "標記為未讀")}
                  </button>
                </>
              )}
            </>
          )}
          {!!work?.counts.attention && (
            <a className="button" href="#tickets?filter=attention">
              {t("Team updates", "協作更新")} ({work.counts.attention})
            </a>
          )}
          <button
            className="filter-toggle"
            aria-expanded={panel}
            onClick={() => toggle(!panel)}
          >
            <Filter />
            {t("Filters", "篩選")}
            {priority || category || from || to ? " •" : ""}
          </button>
        </>
      )}
    </div>
  );
  return (
    <section className="ticket-sheet">
      <h1 className="sr-only">{t("Tickets", "工單")}</h1>
      {host && createPortal(searchField, host)}
      {menu}
      {panel && (
        <div className="criteria">
          <select
            aria-label={t("Filter priority", "篩選優先度")}
            disabled={locked}
            value={priority}
            onChange={(e) => change(setPriority)(e.target.value)}
          >
            <option value="">{t("All priorities", "所有優先度")}</option>
            <Options values={priorities} />
          </select>
          <input
            placeholder={t("Category", "分類")}
            aria-label={t("Category", "分類")}
            list="list-categories"
            value={category}
            maxLength={120}
            disabled={locked}
            onChange={(e) => change(setCategory)(e.target.value)}
          />
          <select
            aria-label={t("Queue", "佇列")}
            value={filter}
            disabled={locked}
            onChange={(e) =>
              (location.hash = "tickets?filter=" + e.target.value)
            }
          >
            <option value="all">{t("All tickets", "所有工單")}</option>
            {homeViews.map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
            <option value="attention">{t("Team updates", "協作更新")}</option>
            <option value="following">{t("Following", "追蹤中")}</option>
            <option value="active">{t("Active tickets", "處理中")}</option>
            <option value="team">
              {t("My teams · all active", "我的團隊 · 處理中")}
            </option>
            <option value="risk">
              {t("SLA due within 30 min", "30 分鐘內即將逾時")}
            </option>
            <option value="overdue">{t("Overdue", "逾期")}</option>
            <Options values={statuses} />
          </select>
          <label>
            {t("Created from (UTC)", "建立日期起 (UTC)")}
            <input
              disabled={locked}
              type="date"
              value={from}
              max={to || "9999-12-31"}
              onChange={(e) => change(setFrom)(e.target.value)}
            />
          </label>
          <label>
            {t("Through (UTC)", "建立日期迄 (UTC)")}
            <input
              disabled={locked}
              type="date"
              value={to}
              min={from}
              max="9999-12-31"
              onChange={(e) => change(setTo)(e.target.value)}
            />
          </label>
          <SavedViews
            disabled={locked}
            filter={filter}
            criteria={{ q, priority, category, from, to, asc, sort }}
            apply={(c) => {
              setFrom(c.from);
              setTo(c.to);
              setPriority(c.priority);
              setCategory(c.category);
              search(c.q);
              settle(c.q);
              order(c.sort);
              setAsc(c.asc || "0");
              reset();
            }}
          />
          <button
            disabled={locked}
            onClick={() => {
              setPriority("");
              setCategory("");
              setFrom("");
              setTo("");
              search("");
              reset();
            }}
          >
            {t("Clear filters", "清除篩選")}
          </button>
        </div>
      )}
      <datalist id="list-categories">
        {work?.categories.map((c) => (
          <option key={c}>{c}</option>
        ))}
      </datalist>
      {notice}
      {error && (
        <div className="alert" role="alert">
          {error}
        </div>
      )}
      {(feedback || selected.length > 0) && (
        <div role="status" className="chosen">
          {selected.length ? (
            <button onClick={() => select([])}>
              {selected.length} {t("selected", "個已選取")} <X />
            </button>
          ) : (
            feedback
          )}
        </div>
      )}
      <div className="compact-sort">
        <label className="row">
          <input
            type="checkbox"
            disabled={locked || !rows.length}
            checked={!!rows.length && selected.length === rows.length}
            onChange={(e) => select(e.target.checked ? rows : [])}
          />
          {t("Select page", "選取本頁")}
        </label>
        <select
          value={sort}
          disabled={locked}
          aria-label={t("Sort by", "排序欄位")}
          onChange={(e) => ordered(e.target.value)}
        >
          <option value="updated">{t("Last updated", "最近更新")}</option>
          {headings.map(([k, title]) => (
            <option key={k} value={k}>
              {title}
            </option>
          ))}
        </select>
        <button
          className="bare"
          disabled={locked}
          aria-label={
            asc === "1" ? t("Ascending", "升冪") : t("Descending", "降冪")
          }
          onClick={() => ordered(sort)}
        >
          {asc === "1" ? <ArrowUp /> : <ArrowDown />}
        </button>
      </div>
      <div className="sheet-scroll">
        <table aria-label={t("Tickets", "工單")}>
          <thead>
            <tr>
              <th>
                <input
                  type="checkbox"
                  disabled={locked || !rows.length}
                  aria-label={t("Select page", "選取本頁")}
                  checked={
                    !!rows.length &&
                    rows.every((r) => selected.some((item) => item.id === r.id))
                  }
                  onChange={(e) => select(e.target.checked ? rows : [])}
                />
              </th>
              {headings.map(([key, title]) => (
                <th
                  key={key}
                  aria-sort={
                    sort !== key
                      ? "none"
                      : asc === "1"
                        ? "ascending"
                        : "descending"
                  }
                >
                  <button disabled={locked} onClick={() => ordered(key)}>
                    {title}
                    {key === sort ? (
                      asc === "1" ? (
                        <ArrowUp />
                      ) : (
                        <ArrowDown />
                      )
                    ) : (
                      <ChevronDown />
                    )}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const picked = selected.some((v) => v.id === r.id),
                ticketNumber = ticketLabel(r.external_number || r.id).slice(1),
                link = "#" + messageLink(r),
                entry = draft?.find((e) => e.id === r.id);
              return (
                <tr
                  key={r.id}
                  className={r.unread ? "unread" : ""}
                  aria-selected={picked}
                  onClick={(e) => {
                    if (
                      !locked &&
                      !(e.target as HTMLElement).closest(
                        "a,button,input,select",
                      )
                    )
                      pick(r, !picked);
                  }}
                >
                  <td>
                    <label className="select-ticket">
                      <input
                        type="checkbox"
                        aria-label={
                          t("Select ticket ", "選取工單 ") + ticketNumber
                        }
                        disabled={locked}
                        checked={picked}
                        onChange={(e) => pick(r, e.target.checked)}
                      />
                    </label>
                  </td>
                  <td>
                    <a
                      href={link}
                      style={{ whiteSpace: "normal", overflowWrap: "anywhere" }}
                    >
                      {ticketNumber}
                    </a>
                  </td>
                  <td>
                    <span
                      className={
                        "state " +
                        r.status +
                        (!r.assignee_id && !r.group_id ? " unowned" : "")
                      }
                    >
                      {ticketState(r)}
                    </span>
                  </td>
                  <td>
                    <a href={link} title={r.snippet || r.subject}>
                      {r.subject}
                    </a>
                    {r.snippet && (
                      <small
                        title={r.snippet}
                        style={{
                          display: "block",
                          textOverflow: "ellipsis",
                          overflow: "hidden",
                        }}
                      >
                        {r.snippet}
                      </small>
                    )}
                  </td>
                  <td>
                    {draft ? (
                      <select
                        disabled={busy}
                        aria-label={t("Priority", "優先度") + " " + r.id}
                        value={entry?.priority ?? r.priority}
                        onChange={(e) =>
                          update(r, {
                            priority: e.target.value as Row["priority"],
                          })
                        }
                      >
                        <Options values={priorities} />
                      </select>
                    ) : (
                      label(r.priority)
                    )}
                  </td>
                  <td
                    className={
                      Date.parse(r.due_at) < Date.now() &&
                      !r.paused_at &&
                      ["Open", "Pending"].includes(r.status)
                        ? "danger"
                        : ""
                    }
                  >
                    {fields(r)[4]}
                  </td>
                  <td>
                    {draft ? (
                      <input
                        disabled={busy}
                        aria-label={t("Category", "分類") + " " + r.id}
                        list="list-categories"
                        maxLength={120}
                        value={entry?.category ?? r.category}
                        onChange={(e) =>
                          update(r, { category: e.target.value })
                        }
                      />
                    ) : (
                      r.category
                    )}
                  </td>
                  <td data-label={headings[6][1]}>
                    {r.assignee || r.group_name || ""}
                  </td>
                  <td data-label={headings[7][1]}>{r.requester}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {value && total === 0 && (
        <p className="no-records">
          {q || priority || category || from || to
            ? t("No matching tickets.", "沒有符合條件的工單。")
            : t(
                "There are no tickets in this view.",
                "這個檢視中尚無工單。",
              )}{" "}
          {filter !== "all" && (
            <a href="#tickets">{t("All tickets", "所有工單")}</a>
          )}
        </p>
      )}
      {value && (
        <Pagination
          page={index}
          size={limit}
          total={total}
          disabled={locked}
          go={reset}
          resize={(n) => change(resize)(String(n))}
        />
      )}
    </section>
  );
}
