import { useState } from "react";
import { Person } from "./person.js";
import {
  api,
  Dialog,
  Form,
  Heading,
  Pagination,
  SearchBox,
  t,
  useData,
  date,
} from "./ui.js";
type Conflict = {
  id: number;
  tenant: string;
  device_id: string;
  kind: string;
  detail: string;
  first_seen: string;
  last_seen: string;
  resolved_at: string | null;
  assignee_id: number | null;
  owner: string | null;
  ticket_id: number | null;
  reason: string | null;
  version: number;
};
const path = "assets/conflicts";
const title = t("Device discrepancies", "裝置差異");
const reason = t("Review note", "處理說明");
function Review({ item, close }: { item: Conflict; close: () => void }) {
  const key = path + "/" + item.id;
  const { value, notice } =
    useData<
      {
        name: string;
        created_at: string;
        reason: string;
        ticket: string | null;
      }[]
    >(key);
  const [create, choose] = useState(false);
  return (
    <Dialog title={title + " #" + item.id} close={close}>
      <div className="stack">
        <strong>
          {item.kind} · {item.device_id}
        </strong>
        <div>{item.detail}</div>
        <small>
          {item.tenant} · {date(item.first_seen)} – {date(item.last_seen)}
        </small>
        {item.ticket_id && (
          <a href={"#tickets/" + item.ticket_id}>
            {t("Ticket", "工單")} #{item.ticket_id}
          </a>
        )}
        {!item.resolved_at && (
          <Form
            onSave={async (data) => {
              const ticket = Number(data.get("ticket"));
              await api(key, "PUT", {
                version: item.version,
                reason: data.get("reason"),
                create,
                assignee_id: Number(data.get("assignee_id")) || null,
                ...(ticket ? { ticket_id: ticket } : {}),
              });
              close();
            }}
          >
            <Person name="assignee_id" initial={item.assignee_id} />
            <label>
              {reason}
              <textarea name="reason" required maxLength={2000} />
            </label>
            {!item.ticket_id && (
              <label className="row">
                <input
                  type="checkbox"
                  checked={create}
                  onChange={(e) => choose(e.target.checked)}
                />
                {t(
                  "Create a ticket without device details or review notes",
                  "新增工單，不包含裝置細節或處理說明",
                )}
              </label>
            )}
            {!create && (
              <label>
                {t("Link ticket number", "關聯工單編號")}
                <input
                  name="ticket"
                  type="number"
                  min={1}
                  max={2147483647}
                  defaultValue={item.ticket_id ?? ""}
                />
              </label>
            )}
            <button className="primary">
              {t("Save review", "儲存處理紀錄")}
            </button>
          </Form>
        )}
        {notice}
        {value?.map((h, i) => (
          <div key={i}>
            <small>
              {h.name} · {date(h.created_at)} {h.ticket && "#" + h.ticket}
            </small>
            <p>{h.reason}</p>
          </div>
        ))}
      </div>
    </Dialog>
  );
}
export function Reconciliation() {
  const [state, set] = useState("open"),
    [page, go] = useState(1),
    [q, search] = useState(""),
    [item, review] = useState<Conflict>();
  const { value, notice } = useData<{ total: number; items: Conflict[] }>(
    path + "?" + new URLSearchParams({ state, q, page: String(page) }),
  );
  return (
    <>
      <Heading title={title} back="assets?view=reports" />
      <section className="panel">
        <div className="bar">
          <SearchBox
            value={q}
            hint={t("Search device, issue or owner", "搜尋裝置、問題或負責人")}
            change={(v) => {
              search(v);
              go(1);
            }}
          />
          <select
            value={state}
            aria-label={t("Review status", "複核狀態")}
            onChange={(e) => {
              set(e.target.value);
              go(1);
            }}
          >
            <option value="open">{t("Open", "尚未解除")}</option>
            <option value="mine">{t("Assigned to me", "指派給我")}</option>
            <option value="resolved">
              {t("Verified clear", "已複核解除")}
            </option>
          </select>
        </div>
        <p className="pad muted">
          {t(
            "Only a complete Intune scan can clear a discrepancy. Reviews never write to Intune.",
            "僅完整的 Intune 掃描能解除差異。處理紀錄不會寫回 Intune。",
          )}
        </p>
        {notice}
        {value &&
          (value.total ? (
            <>
              <div className="scroll">
                <table>
                  <thead>
                    <tr>
                      {[
                        t("Device", "裝置"),
                        t("Finding", "差異"),
                        t("Last seen", "最後發現"),
                        t("Owner", "負責人"),
                        t("Ticket", "工單"),
                        t("Review", "處理"),
                      ].map((h) => (
                        <th key={h}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {value.items.map((c) => (
                      <tr key={c.id}>
                        <td>{c.device_id}</td>
                        <td>
                          <strong>{c.kind}</strong>
                          <div>{c.detail}</div>
                        </td>
                        <td>{date(c.last_seen)}</td>
                        <td>{c.owner || "—"}</td>
                        <td>
                          {c.ticket_id ? (
                            <a href={"#tickets/" + c.ticket_id}>
                              #{c.ticket_id}
                            </a>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td>
                          <button onClick={() => review(c)}>
                            {t("Review", "處理")} #{c.id}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pagination total={value.total} size={25} page={page} go={go} />
            </>
          ) : (
            <p className="pad">
              {t(
                "No matching observations. Check the last scan in settings.",
                "沒有符合的觀察紀錄。請在設定查看上次掃描。",
              )}
            </p>
          ))}
      </section>
      {item && <Review item={item} close={() => review(undefined)} />}
    </>
  );
}
