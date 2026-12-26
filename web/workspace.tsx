import { parseTicketId, ticketLabel } from "./scope.js";
import { useEffect, useState, useRef } from "react";
import { X, Layers, Users } from "lucide-react";
import type { Conversation } from "./models.js";
import { api, date, Form, label, t, text, useData } from "./ui.js";
type Tab = { id: number; subject: string };
function readTabs() {
  try {
    const data: unknown = JSON.parse(
      sessionStorage.getItem("desk.tabs") || "[]",
    );
    if (Array.isArray(data))
      return data
        .filter(
          (v) =>
            v && Number.isSafeInteger(v.id) && typeof v.subject === "string",
        )
        .slice(-12);
  } catch {
    sessionStorage.removeItem("desk.tabs");
  }
  return [];
}
function save(tabs: Tab[]) {
  sessionStorage.setItem("desk.tabs", JSON.stringify(tabs));
  window.dispatchEvent(new Event("desk-tabs"));
}
export function TicketTabs({ active }: { active?: string }) {
  const base = location.hash.startsWith("#inbox") ? "inbox" : "tickets";
  const [tabs, set] = useState(readTabs);
  useEffect(() => {
    const update = () => set(readTabs());
    window.addEventListener("desk-tabs", update);
    return () => window.removeEventListener("desk-tabs", update);
  }, []);
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const host = strip.current,
      tab = host?.querySelector<HTMLElement>(".current");
    if (host && tab) {
      const offset =
        tab.getBoundingClientRect().left - host.getBoundingClientRect().left;
      if (offset < 0 || offset + tab.offsetWidth > host.clientWidth)
        host.scrollLeft += offset;
    }
  }, [active, tabs]);
  const queue =
    base === "inbox"
      ? base
      : base + (sessionStorage.getItem("desk.queue") || "");
  if (!tabs.length) return null;
  return (
    <div
      ref={strip}
      className="case-tabs"
      aria-label={t("Open work", "工作分頁")}
    >
      {active && (
        <a href={"#" + queue}>
          <Layers />
          {t("Queue", "佇列")}
        </a>
      )}
      {tabs.map((tab) => (
        <div
          key={tab.id}
          className={active === String(tab.id) ? "current" : ""}
        >
          <a
            aria-current={active === String(tab.id) ? "page" : undefined}
            href={"#" + base + "/" + tab.id}
            title={tab.subject}
          >
            {ticketLabel(tab.id)} {tab.subject}
          </a>
          <button
            className="bare"
            aria-label={t("Close tab", "關閉分頁") + " " + tab.id}
            onClick={() => {
              const kept = tabs.filter((x) => x.id !== tab.id);
              save(kept);
              if (active === String(tab.id))
                location.hash = kept.length
                  ? base + "/" + kept.at(-1)!.id
                  : queue;
            }}
          >
            <X />
          </button>
        </div>
      ))}
    </div>
  );
}
export function useTab(row?: Conversation) {
  const id = row?.id,
    subject = row?.subject;
  useEffect(() => {
    if (id && subject) {
      const tabs = readTabs();
      const found = tabs.find((t) => t.id === id);
      if (found) found.subject = subject;
      else tabs.push({ id, subject });
      save(tabs.slice(-12));
    }
  }, [id, subject]);
}
export function Presence({ id, editing }: { id: number; editing: boolean }) {
  const [peers, set] = useState<{ name: string; editing: boolean }[]>([]);
  const [offline, warn] = useState(false);
  useEffect(() => {
    const ctl = new AbortController();
    let timer: number;
    async function poll() {
      try {
        const users = await api<typeof peers>(
          "tickets/" + id + "/presence",
          "PUT",
          { editing },
          ctl.signal,
        );
        if (!ctl.signal.aborted) {
          set(users);
          warn(false);
        }
      } catch {
        if (!ctl.signal.aborted) warn(true);
      }
      if (!ctl.signal.aborted) timer = window.setTimeout(poll, 7000);
    }
    void poll();
    return () => {
      ctl.abort();
      clearTimeout(timer);
    };
  }, [id, editing]);
  return offline ? (
    <small>{t("Presence unavailable", "協作狀態無法取得")}</small>
  ) : peers.length ? (
    <div className="row note pad" role="status">
      <Users />
      {peers.map((p, i) => (
        <span key={i}>
          {p.name} ·{" "}
          {p.editing
            ? t("composing a reply", "正在撰寫")
            : t("viewing", "正在檢視")}
        </span>
      ))}
    </div>
  ) : null;
}
export function Relations({ row }: { row: Conversation }) {
  const path = "tickets/" + row.id + "/relations";
  const { value, notice } =
    useData<(Tab & { kind: string; status: string })[]>(path);
  const [mode, choose] = useState("link");
  const replies = row.messages.filter((m) => !m.internal);
  return (
    <section className="panel pad stack">
      <h2>{t("Related tickets", "關聯工單")}</h2>
      {notice}
      {value?.map((r) => (
        <div className="row" key={r.id}>
          <a href={"#tickets/" + r.id}>
            {ticketLabel(r.id)} {r.subject}
          </a>
          <small>
            {label(r.status)} · {r.kind}
          </small>
          {r.kind === "link" && (
            <Form
              onSave={async () => {
                await api(path, "POST", { mode: "unlink", target: r.id });
              }}
            >
              <button type="submit">{t("Unlink", "解除")}</button>
            </Form>
          )}
        </div>
      ))}
      {!row.merged_into && (
        <Form
          onSave={async (data, form) => {
            const target = parseTicketId(text(data, "target"));
            if (mode !== "split" && !Number.isSafeInteger(target))
              throw new Error(
                t(
                  "Enter a ticket number from this workspace.",
                  "請輸入此工作區內的工單編號。",
                ),
              );
            const body =
              mode === "split"
                ? {
                    message: Number(data.get("message")),
                    subject: text(data, "subject"),
                  }
                : {
                    target,
                    ...(mode === "merge" ? { version: row.version } : {}),
                  };
            const { id } = await api<{ id: number }>(path, "POST", {
              mode,
              ...body,
            });
            if (mode !== "link") location.hash = "tickets/" + id;
            else form.reset();
          }}
        >
          <select
            aria-label={t("Relationship", "關聯方式")}
            value={mode}
            onChange={(e) => choose(e.target.value)}
          >
            <option value="link">
              {t("Link another ticket", "關聯其他工單")}
            </option>
            <option value="merge">
              {t("Merge into another ticket", "合併至其他工單")}
            </option>
            {!!replies.length && (
              <option value="split">
                {t("Split a reply into a new ticket", "將回覆拆分為新工單")}
              </option>
            )}
          </select>
          {mode === "split" ? (
            <>
              <select
                name="message"
                aria-label={t("Reply to copy", "選擇回覆")}
              >
                {replies.map((m) => (
                  <option key={m.id} value={m.id}>
                    {date(m.created_at)} {m.body.slice(0, 60)}
                  </option>
                ))}
              </select>
              <input
                name="subject"
                required
                maxLength={240}
                placeholder={t("New subject", "新主旨")}
              />
            </>
          ) : (
            <input
              name="target"
              maxLength={24}
              placeholder={t("Ticket number", "工單編號")}
              required
            />
          )}
          {mode === "merge" && (
            <label className="row">
              <input required type="checkbox" />
              {t(
                "Move replies and close this ticket permanently.",
                "移入所有回覆並永久關閉本工單。",
              )}
            </label>
          )}
          <button type="submit">
            {mode === "merge"
              ? t("Merge", "合併")
              : mode === "link"
                ? t("Link", "關聯")
                : t("Split", "拆分")}
          </button>
        </Form>
      )}
    </section>
  );
}
