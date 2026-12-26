import { deskLink } from "./scope.js";
import {
  ArrowLeft,
  Clipboard,
  GitMerge,
  History as ClockHistory,
  Printer,
  UserCheck,
} from "lucide-react";
import { useContext, useEffect, useId, useState } from "react";
import { priorities, type Conversation } from "./models.js";
import { api, errorText, Form, Options, Session, t, text } from "./ui.js";
import { Work } from "./list.js";
import { Person } from "./person.js";

export function Category({ value }: { value?: string }) {
  const id = useId(),
    work = useContext(Work);
  return (
    <label>
      {t("Category", "分類")}
      <input
        required
        list={id}
        name="category"
        maxLength={120}
        defaultValue={value ?? t("General", "一般")}
      />
      <datalist id={id}>
        {work?.categories.map((c) => (
          <option key={c}>{c}</option>
        ))}
      </datalist>
    </label>
  );
}

function reveal(selector: string) {
  const pane = document.querySelector<HTMLDetailsElement>(selector);
  if (pane) {
    pane.open = true;
    pane.scrollIntoView({ block: "center" });
    pane.querySelector("summary")?.focus({ preventScroll: true });
  }
}
export function CaseTools({ row }: { row: Conversation }) {
  const actor = useContext(Session)!;
  const [error, report] = useState(""),
    [copied, confirm] = useState(false);
  const mine = row.assignee_id === actor.id;
  const [opening] = useState(row);
  useEffect(() => {
    if (opening.assignee_id !== actor.id || !opening.activity) return;
    void api("tickets/read", "POST", {
      items: [{ id: opening.id, activity: opening.activity }],
      read: true,
    }).catch((e) => report(errorText(e)));
  }, [opening, actor.id]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(deskLink("tickets/" + row.id));
      confirm(true);
      report("");
    } catch (e) {
      report(errorText(e));
    }
  };
  return (
    <>
      <div className="commands case-tools">
        <a
          className="button"
          href={"#tickets" + (sessionStorage.getItem("desk.queue") || "")}
        >
          <ArrowLeft />
          {t("Tickets", "工單")}
        </a>
        <button onClick={copy}>
          <Clipboard />
          {copied ? t("Copied", "已複製") : t("Copy link", "複製連結")}
        </button>
        {!row.merged_into && (
          <button onClick={() => reveal("#relations")}>
            <GitMerge />
            {t("Merge", "合併")}
          </button>
        )}
        {!row.merged_into && !mine && (
          <Form
            className="inline-action"
            onSave={async () => {
              await api("tickets/" + row.id, "PATCH", {
                version: row.version,
                assignee_id: actor.id,
              });
            }}
          >
            <button>
              <UserCheck />
              {t("Assign to me", "指派給我")}
            </button>
          </Form>
        )}
        <button onClick={() => reveal("#ticket-history details")}>
          <ClockHistory />
          {t("History", "歷程")}
        </button>
        <button onClick={() => window.print()}>
          <Printer />
          {t("Print", "列印")}
        </button>
      </div>
      {error && (
        <div role="alert" className="alert">
          {error}
        </div>
      )}
    </>
  );
}

export function Properties({ row }: { row: Conversation }) {
  const [dirty, set] = useState<Conversation>();
  const record = dirty ?? row;
  return (
    <div className="properties" onChange={() => set(record)}>
      <Form
        key={record.version}
        onSave={async (data) => {
          await api("tickets/" + record.id, "PATCH", {
            version: record.version,
            status: text(data, "status"),
            category: text(data, "category"),
            assignee_id: Number(data.get("assignee_id")) || null,
            priority: text(data, "priority"),
          });
          set(undefined);
        }}
      >
        <label>
          {t("Status", "狀態")}
          <select name="status" defaultValue={record.status}>
            <option value="Open">
              {record.assignee_id || record.group_id
                ? t("In progress", "處理中")
                : t("New", "新單")}
            </option>
            <option value="Pending">{t("Pending", "待回覆")}</option>
            <option value="Resolved">{t("Solved", "已解決")}</option>
            <option value="Closed">{t("Closed", "已關閉")}</option>
          </select>
        </label>
        <Person name="assignee_id" initial={record.assignee_id} />
        {record.group_name && (
          <span>
            {t("Group", "群組")} · {record.group_name}
          </span>
        )}
        <label>
          {t("Priority", "優先度")}
          <select name="priority" defaultValue={record.priority}>
            <Options values={priorities} />
          </select>
        </label>
        <Category value={record.category} />
        {dirty && record.version !== row.version && (
          <div className="alert" role="alert">
            {t(
              "Another update arrived. Reload to discard these edits and review it.",
              "有新變更，請重新載入以放棄此編輯並核對。",
            )}
            <button type="button" onClick={() => set(undefined)}>
              {t("Reload", "重新載入")}
            </button>
          </div>
        )}
        <button
          className="primary"
          disabled={!dirty || record.version !== row.version}
        >
          {t("Save", "儲存")}
        </button>
      </Form>
    </div>
  );
}
