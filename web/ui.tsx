import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  LoaderCircle,
  Search,
  X,
} from "lucide-react";
import { deskApi } from "./scope.js";
import type { Conversation, SessionUser } from "./models.js";

export const chinese = localStorage.getItem("relay.locale") === "zh-TW";
export function t(en: string, zh: string) {
  return chinese ? zh : en;
}
const zhLabels: Record<string, string> = {
  Low: "低",
  Normal: "一般",
  High: "高",
  Urgent: "緊急",
  Open: "處理中",
  Pending: "待回覆",
  Resolved: "已解決",
  Closed: "已關閉",
  Hardware: "硬體",
  License: "軟體授權",
  Accessory: "配件",
  Consumable: "耗材",
  Component: "零組件",
  Ready: "可借用",
  Deployed: "已配發",
  Repair: "送修中",
  Retired: "已報廢",
  admin: "管理員",
  agent: "客服人員",
  requester: "申請人",
  Active: "啟用",
  Disabled: "停用",
  Overdue: "已逾期",
};
export function label(value: string) {
  return chinese ? (zhLabels[value] ?? value) : value;
}
export function date(value?: string | null) {
  if (!value) return "—";
  if (/^\d{4}-\d\d-\d\d$/.test(value)) return value;
  return new Date(value).toLocaleString(t("en-US", "zh-TW"), {
    dateStyle: "medium",
    timeStyle: "short",
  });
}
export function text(data: FormData, key: string) {
  return String(data.get(key) ?? "").trim();
}
export function errorText(e: unknown) {
  return e instanceof Error ? e.message : t("Operation failed", "操作失敗");
}
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export async function api<T = unknown>(
  path: string,
  method = "GET",
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const workspace = sessionStorage.getItem("desk.actor");
  const res = await fetch(deskApi(path), {
    headers: {
      ...(method === "GET" ? {} : { "Content-Type": "application/json" }),
      ...(workspace && path !== "login" && path !== "me"
        ? { "X-Workspace-User": workspace }
        : {}),
    },
    method,
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(20000)])
      : AbortSignal.timeout(20000),
    ...(method === "GET"
      ? {}
      : {
          body: JSON.stringify(body ?? {}),
        }),
  });
  if (
    res.status === 401 &&
    path !== "login" &&
    path !== "me" &&
    path !== "password"
  )
    window.dispatchEvent(new Event("relay-expired"));
  if (res.status === 403 && path !== "login" && path !== "me")
    window.dispatchEvent(new Event("relay-check-session"));
  const bytes = await res.text();
  if (!res.ok) {
    let msg = res.statusText;
    try {
      msg = JSON.parse(bytes).message ?? msg;
    } catch {
      msg = t("Request failed", "請求失敗") + " (" + res.status + ")";
    }
    throw new ApiError(res.status, msg);
  }
  if (method !== "GET" && !path.endsWith("/presence")) refresh();
  return JSON.parse(bytes || "null");
}
export function refresh() {
  window.dispatchEvent(new Event("relay-refresh"));
}
export const Session = createContext<SessionUser | null>(null);
export function useStaff() {
  return useContext(Session)?.role !== "requester";
}
export function useData<T>(path: string) {
  const [state, set] = useState<{ path: string; value?: T; error?: string }>({
    path,
  });
  useEffect(() => {
    if (!path) return;
    let request: AbortController;
    const load = () => {
      request?.abort();
      request = new AbortController();
      const signal = request.signal;
      api<T>(path, "GET", undefined, signal)
        .then((value) => {
          if (!signal.aborted) set({ path, value });
        })
        .catch((e) => {
          if (!signal.aborted)
            set((prev) => ({
              path,
              ...(prev.path === path ? { value: prev.value } : {}),
              error: errorText(e),
            }));
        });
    };
    load();
    window.addEventListener("relay-refresh", load);
    return () => {
      request.abort();
      window.removeEventListener("relay-refresh", load);
    };
  }, [path]);
  const value = state.path === path ? state.value : undefined;
  const failed = state.path === path ? state.error : undefined;
  return {
    value,
    notice: failed ? (
      <div className="alert" role="alert">
        <CircleAlert />
        {failed}
        <button type="button" onClick={refresh}>
          {t("Retry", "重試")}
        </button>
      </div>
    ) : path && !value ? (
      <div className="loading" role="status">
        <LoaderCircle className="spin" />
        {t("Loading…", "載入中…")}
      </div>
    ) : null,
  };
}
export function Form({
  onSave,
  children,
  className = "stack",
}: {
  onSave: (data: FormData, form: HTMLFormElement) => Promise<void>;
  children: ReactNode;
  className?: string;
}) {
  const [busy, lock] = useState(false);
  const [error, setError] = useState("");
  return (
    <form
      className={className}
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        lock(true);
        setError("");
        const form = e.currentTarget;
        try {
          await onSave(new FormData(form), form);
        } catch (err) {
          setError(errorText(err));
        } finally {
          lock(false);
        }
      }}
    >
      <fieldset disabled={busy} className={className}>
        {children}
      </fieldset>
      {busy && <span role="status">{t("Saving…", "儲存中…")}</span>}
      {error && (
        <div role="alert" className="alert">
          <CircleAlert />
          {error}
        </div>
      )}
    </form>
  );
}
export function Dialog({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  return (
    <dialog
      aria-label={title}
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div className="bar">
        <h2>{title}</h2>
        <button
          type="button"
          className="bare"
          aria-label={t("Cancel", "取消")}
          onClick={close}
        >
          <X />
        </button>
      </div>
      {children}
    </dialog>
  );
}
export function Heading({
  title,
  back,
  children,
}: {
  title: string;
  back?: string;
  children?: ReactNode;
}) {
  return (
    <div className="bar heading">
      <h1>
        {back && (
          <a aria-label={t("Back", "返回")} href={"#" + back}>
            <ArrowLeft />
          </a>
        )}
        {title}
      </h1>
      {children}
    </div>
  );
}
export function Badge({ value }: { value: string }) {
  return <span className={"badge " + value}>{label(value)}</span>;
}
export function Options({ values }: { values: readonly string[] }) {
  return values.map((v) => (
    <option key={v} value={v}>
      {label(v)}
    </option>
  ));
}
export function SearchBox({
  value,
  change,
  hint,
}: {
  value: string;
  change: (q: string) => void;
  hint: string;
}) {
  return (
    <label className="search">
      <Search />
      <input
        type="search"
        value={value}
        onChange={(e) => change(e.target.value)}
        placeholder={hint}
        aria-label={hint}
      />
    </label>
  );
}
export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}
export function Pagination({
  page,
  size,
  total,
  go,
  resize,
  disabled = false,
  compact = false,
}: {
  page: number;
  size: number;
  total: number;
  go: (page: number) => void;
  resize?: (size: number) => void;
  disabled?: boolean;
  compact?: boolean;
}) {
  const count = Math.max(1, Math.ceil(total / size));
  const target = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!disabled && page > count) go(count);
  }, [count, page, disabled, go]);
  if (!total) return null;
  const move = (n: number) => {
    if (disabled || n < 1 || n > count || page === n) return;
    const list = target.current?.parentElement;
    go(n);
    if (list && list.getBoundingClientRect().top < 0)
      list.scrollIntoView({ block: "start" });
  };
  const first = Math.max(1, Math.min(page - 2, count - 4));
  const numbers = Array.from(
    { length: Math.min(5, count) },
    (_, i) => first + i,
  );
  return (
    <div
      ref={target}
      className={
        "pagination" +
        (compact ? " compact" : "") +
        (count > 1 ? " multipage" : "")
      }
      role="group"
      aria-label={t("Pagination", "分頁")}
    >
      {!compact && (
        <span role="status">
          {(page - 1) * size + 1}–{Math.min(page * size, total)} / {total}
        </span>
      )}
      {resize && total > 25 && (
        <label>
          {t("Rows", "每頁")}
          <select
            aria-label={t("Rows per page", "每頁筆數")}
            value={size}
            disabled={disabled}
            onChange={(e) => resize(Number(e.target.value))}
          >
            {[25, 50, 100].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
      )}
      {count > 1 && (
        <div className="page-links">
          <button
            type="button"
            disabled={disabled || page <= 1}
            onClick={() => move(page - 1)}
            aria-label={t("Previous page", "上一頁")}
          >
            <ChevronLeft />
          </button>
          {!compact && (
            <div className="page-index">
              {first > 1 && (
                <>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => move(1)}
                  >
                    1
                  </button>
                  {first > 2 && <span>…</span>}
                </>
              )}
              {numbers.map((n) => (
                <button
                  type="button"
                  key={n}
                  disabled={disabled}
                  onClick={() => move(n)}
                  aria-current={n === page ? "page" : undefined}
                >
                  {n}
                </button>
              ))}
              {first + 4 < count && (
                <>
                  {first + 5 < count && <span>…</span>}
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => move(count)}
                  >
                    {count}
                  </button>
                </>
              )}
            </div>
          )}
          <label className="page-jump">
            {t("Page", "頁碼")}
            <input
              key={page}
              type="number"
              min={1}
              max={count}
              disabled={disabled}
              aria-label={t("Go to page", "跳至頁碼")}
              defaultValue={page}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (e.currentTarget.reportValidity())
                    move(e.currentTarget.valueAsNumber);
                }
                if (e.key === "Escape") e.currentTarget.value = String(page);
              }}
              onBlur={(e) => {
                e.currentTarget.value = String(page);
              }}
              required
            />{" "}
            <span className="page-of">/ {count}</span>
          </label>
          <button
            type="button"
            disabled={disabled || page >= count}
            onClick={() => move(page + 1)}
            aria-label={t("Next page", "下一頁")}
          >
            <ChevronRight />
          </button>
        </div>
      )}
    </div>
  );
}
export function Pager<T>({
  items,
  render,
}: {
  items: T[];
  render: (slice: T[]) => ReactNode;
}) {
  const [size, setSize] = useState(25);
  const [page, setPage] = useState(0);
  const last = Math.max(0, Math.ceil(items.length / size) - 1),
    current = Math.min(page, last),
    start = current * size;
  if (!items.length)
    return (
      <Empty>{t("No records match this view.", "沒有符合條件的資料。")}</Empty>
    );
  return (
    <>
      {render(items.slice(start, start + size))}
      <Pagination
        total={items.length}
        page={current + 1}
        size={size}
        go={(n) => setPage(n - 1)}
        resize={(n) => {
          setPage(0);
          setSize(n);
        }}
      />
    </>
  );
}
export function History({ entries }: { entries: Conversation["history"] }) {
  return (
    <details className="panel">
      <summary>
        {t("Activity history", "活動記錄")} ({entries.length})
      </summary>
      {entries.map((entry, i) => (
        <article key={i} className="entry">
          <div className="bar">
            <strong>
              {entry.author ?? entry.actor_name ?? t("System", "系統")}
            </strong>
            <small>{date(entry.created_at)}</small>
          </div>
          <p>{entry.action}</p>
          {Object.keys(entry.data ?? {}).length > 0 && (
            <pre>{JSON.stringify(entry.data, null, 2)}</pre>
          )}
        </article>
      ))}
    </details>
  );
}

export function clearWorkspace() {
  for (const key of Object.keys(sessionStorage))
    if (key.startsWith("desk.") || key.startsWith("relay.inventory."))
      sessionStorage.removeItem(key);
}
export function useSessionValue(key: string, initial = "") {
  const full = "desk." + key;
  const [value, set] = useState(() => sessionStorage.getItem(full) ?? initial);
  return [
    value,
    (next: string) => {
      set(next);
      if (next === initial) sessionStorage.removeItem(full);
      else sessionStorage.setItem(full, next);
    },
  ] as const;
}
