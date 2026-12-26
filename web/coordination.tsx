import { ticketLabel } from "./scope.js";
import { useState } from "react";
import { Person } from "./person.js";
import { api, date, Dialog, Form, t, text, useData } from "./ui.js";
import type { Ticket } from "./models.js";

type Summary = { id: number; title: string; version: number };
type Incident = Summary & {
  impact: string;
  cause: string;
  workaround: string;
  resolved: boolean;
  members: { id: number; subject: string; eligible: boolean }[];
  updates: { author: string; body: string; posted: number; at: string }[];
};

export function LinkIncident({
  tickets,
  done,
}: {
  tickets: Ticket[];
  done: (id: number) => void;
}) {
  const [open, toggle] = useState(false),
    [selection, choose] = useState("");
  const { value, notice } = useData<Summary[]>(open ? "incidents" : "");
  const title = t("Major incident", "重大事件");
  return (
    <>
      <button
        onClick={() => {
          choose("");
          toggle(true);
        }}
      >
        {title}
      </button>
      {open && (
        <Dialog title={title} close={() => toggle(false)}>
          {notice}
          <Form
            onSave={async (d) => {
              const existing = value?.find((i) => String(i.id) === selection);
              if (selection && !existing)
                throw new Error(
                  t("Select an active incident", "請選擇進行中的事件"),
                );
              const result = await api<Summary>("incidents", "POST", {
                items: tickets.map(({ id, version }) => ({ id, version })),
                ...(existing
                  ? { incident: existing.id, version: existing.version }
                  : { title: text(d, "title") }),
              });
              toggle(false);
              done(result.id);
            }}
          >
            <small>
              {t(
                "Link active tickets privately. Each requester keeps a separate conversation.",
                "以內部事件連結處理中的工單，各申請人的對話保持獨立。",
              )}
            </small>
            {tickets.map((r) => (
              <span key={r.id}>
                {ticketLabel(r.id)} · {r.subject}
              </span>
            ))}
            <label>
              {t("Incident", "事件")}
              <select
                value={selection}
                onChange={(e) => choose(e.target.value)}
              >
                <option value="">{t("Create new", "建立新事件")}</option>
                {value?.map((i) => (
                  <option key={i.id} value={i.id}>
                    #{i.id} · {i.title}
                  </option>
                ))}
              </select>
            </label>
            {!selection && (
              <label>
                {t("Internal title", "內部標題")}
                <input name="title" required maxLength={180} />
              </label>
            )}
            <button className="primary" type="submit">
              {t("Link tickets", "連結工單")}
            </button>
          </Form>
        </Dialog>
      )}
    </>
  );
}

function Progress({
  incident,
  done,
}: {
  incident: Incident;
  done: () => void;
}) {
  const [current] = useState(incident);
  const [publish, toggle] = useState(false);
  const recipients = current.members.filter((m) => m.eligible).map((m) => m.id);
  const notes = [
    ["impact", t("Impact", "影響")],
    ["cause", t("Root cause", "根本原因")],
    ["workaround", t("Workaround", "暫時解法")],
  ] as const;
  return (
    <section className="stack">
      <h3>
        #{current.id} · {current.title}
      </h3>
      <div className="stack">
        {current.members.map((m) => (
          <a key={m.id} href={"#tickets/" + m.id} onClick={done}>
            {ticketLabel(m.id)} · {m.subject}{" "}
            {!m.eligible && t("(excluded)", "（已排除）")}
          </a>
        ))}
      </div>
      {current.resolved ? (
        <>
          <strong>{t("Incident resolved", "事件已解決")}</strong>
          {notes.map(([key, label]) => (
            <p className="prose" key={key}>
              {label} · {current[key] || "—"}
            </p>
          ))}
        </>
      ) : (
        <Form
          onSave={async (d) => {
            await api("incidents/" + current.id, "POST", {
              version: current.version,
              impact: text(d, "impact"),
              cause: text(d, "cause"),
              workaround: text(d, "workaround"),
              resolved: d.has("resolved"),
              publicMessage: publish ? text(d, "publicMessage") : "",
              audience: publish ? recipients : [],
            });
            done();
          }}
        >
          <small>
            {t(
              "Incident notes are for staff only.",
              "事件筆記僅供客服人員查看。",
            )}
          </small>
          {notes.map(([key, label]) => (
            <label key={key}>
              {label}
              <textarea
                name={key}
                rows={2}
                defaultValue={current[key]}
                maxLength={4000}
              />
            </label>
          ))}
          <label className="row">
            <input name="resolved" type="checkbox" />
            {t(
              "Resolve incident and keep individual tickets unchanged",
              "解決事件，保留各工單狀態",
            )}
          </label>
          {!!recipients.length && (
            <label className="row">
              <input
                type="checkbox"
                checked={publish}
                onChange={(e) => toggle(e.target.checked)}
              />
              {t(
                "Post a public update to each active ticket",
                "分別向各處理中的工單傳送公開進度",
              )}
            </label>
          )}
          {publish && (
            <label>
              {t("Public reply · tickets", "公開回覆 · 工單")}{" "}
              {recipients.map(ticketLabel).join(", ")}
              <textarea name="publicMessage" required maxLength={4000} />
            </label>
          )}
          <button className="primary" type="submit">
            {publish
              ? t("Send separate replies", "分別傳送回覆") +
                " (" +
                recipients.length +
                ")"
              : t("Save internal update", "儲存內部更新")}
          </button>
        </Form>
      )}
      {current.updates.map((u, i) => (
        <p className="prose" key={i}>
          <small>
            {u.author} · {date(u.at)} · {u.posted} {t("replies", "則回覆")}
          </small>
          <br />
          {u.body}
        </p>
      ))}
    </section>
  );
}

type Team = {
  activity: number;
  following: boolean;
  pending: boolean;
  incident: Incident | null;
};
export function Coordination({ row }: { row: Ticket }) {
  const path = "tickets/" + row.id + "/coordination";
  const [open, toggle] = useState(false);
  const { value, notice } = useData<Team>(path);
  const title = t("Team", "協作");
  const close = () => toggle(false);
  const active = row.status === "Open" || row.status === "Pending";
  const watch = (following: boolean, label: string) => (
    <Form
      className="row"
      onSave={async () => {
        await api(path, "PUT", { activity: row.activity, following });
        close();
      }}
    >
      <button type="submit">{label}</button>
    </Form>
  );
  return (
    <>
      <button type="button" aria-haspopup="dialog" onClick={() => toggle(true)}>
        {title}
        {value?.pending ? " •" : ""}
        {value?.incident && !value.incident.resolved
          ? " · #" + value.incident.id
          : ""}
      </button>
      {open && (
        <Dialog title={title + " · " + ticketLabel(row.id)} close={close}>
          {notice}
          {value && (
            <>
              <div className="row">
                {value.pending && watch(true, t("Mark reviewed", "標記已查看"))}
                {watch(
                  !value.following,
                  value.following
                    ? t("Unfollow", "取消追蹤")
                    : t("Follow updates", "追蹤更新"),
                )}
              </div>
              {active && (
                <details>
                  <summary>
                    {t("Hand off with a private note", "以內部備註交接工單")}
                  </summary>
                  <Form
                    onSave={async (d) => {
                      if (!text(d, "assignee_id"))
                        throw new Error(
                          t("Select a staff member", "請選擇客服人員"),
                        );
                      await api(path, "POST", {
                        version: row.version,
                        assignee: Number(text(d, "assignee_id")),
                        body: text(d, "body"),
                      });
                      close();
                    }}
                  >
                    <Person name="assignee_id" />
                    <label>
                      {t("Private handoff note", "內部交接備註")}
                      <textarea name="body" required maxLength={4000} />
                    </label>
                    <small>
                      {t(
                        "The new owner will follow this ticket and see an update in the queue.",
                        "新負責人將追蹤此工單並在佇列看到更新。",
                      )}
                    </small>
                    <button type="submit">
                      {t("Assign and send private note", "指派並送出內部備註")}
                    </button>
                  </Form>
                </details>
              )}
              {active && (!value.incident || value.incident.resolved) && (
                <LinkIncident tickets={[row]} done={close} />
              )}
              {value.incident && (
                <Progress incident={value.incident} done={close} />
              )}
            </>
          )}
        </Dialog>
      )}
    </>
  );
}
