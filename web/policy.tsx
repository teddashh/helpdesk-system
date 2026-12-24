import { useState } from "react";
import { api, Heading, Form, label, t, text, useData, Options } from "./ui.js";
import {
  type User,
  type Conversation,
  statuses,
  priorities,
} from "./models.js";
const fields = {
  header: t("Subject or category", "主旨或分類"),
  subject: t("Subject", "主旨"),
  body: t("Description", "說明"),
  any: t("Any field above", "以上任一欄位"),
};
type Config = {
  response: Record<string, number | null>;
  calendar: {
    zone: string;
    days: number[];
    start: number;
    end: number;
    response: number;
    holidays: string[];
    pause: boolean;
  };
  teams: { id: number; name: string; members: number[] }[];
  rules: {
    id: number;
    name: string;
    event: string;
    contains: string;
    position: number;
    match_field: keyof typeof fields;
    category: string | null;
    team: number;
    owner: number;
    priority: string;
    status: string;
    reply: string;
    runs: number;
  }[];
};
const actions = {
  created: t("On creation", "新工單"),
  overdue: t("Resolution overdue", "解決逾時"),
  unanswered: t("First reply overdue", "首回逾時"),
  at_risk: t("SLA due within 30 min", "30 分鐘內即將逾時"),
  macro: t("Manual macro", "手動巨集"),
};
export function Macros({ row }: { row: Conversation }) {
  const { value, notice } = useData<Config>("policy");
  const [selected, choose] = useState("");
  const list = value?.rules.filter((r) => r.event === "macro");
  const active = list?.find((r) => String(r.id) === selected);
  if (!list?.length) return notice;
  return (
    <div className="pad">
      <Form
        onSave={async () => {
          await api("tickets/" + row.id + "/macro", "POST", {
            id: Number(selected),
            version: row.version,
          });
          choose("");
        }}
      >
        <label>
          {t("Run macro", "執行巨集")}
          <select
            required
            value={selected}
            onChange={(e) => choose(e.target.value)}
          >
            <option value="">{t("Select", "選擇")}</option>
            {list.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </label>
        {active && (
          <>
            <small>
              {[
                active.status,
                active.priority,
                active.team &&
                  value?.teams.find((t) => t.id === active.team)?.name,
                active.owner && "#" + active.owner,
              ]
                .filter(Boolean)
                .join(" · ")}
            </small>
            {active.reply && <p className="prose">{active.reply}</p>}
            <button type="submit">
              {active.reply
                ? t("Apply and send public reply", "套用並傳送公開回覆")
                : t("Apply", "套用")}
            </button>
          </>
        )}
      </Form>
    </div>
  );
}
export function Policy({ tab }: { tab?: string }) {
  const active = tab === "calendar" || tab === "teams" ? tab : "rules";
  const { value, notice } = useData<Config>("policy");
  const users = useData<User[]>("users");
  const [event, select] = useState("created");
  const [msg, show] = useState("");
  if (!value) return notice;
  const c = value.calendar;
  const staff = (users.value || []).filter(
    (u) => u.active && u.role !== "requester",
  );
  const remove = (kind: string, id: number) => (
    <Form
      className="row"
      onSave={async () => {
        if (window.confirm(t("Remove this configuration?", "移除此設定？")))
          await api("policy/" + kind + "/" + id, "DELETE");
      }}
    >
      <button type="submit">{t("Remove", "移除")}</button>
    </Form>
  );
  return (
    <>
      <Heading title={t("Automation", "自動化")}>
        {active === "rules" && (
          <Form
            onSave={async () => {
              const r = await api<{ processed: number }>(
                "policy/run",
                "POST",
                {},
              );
              show(t("Escalations", "已升級") + " " + r.processed);
            }}
          >
            <button type="submit">
              {t("Run escalations now", "立即檢查逾期")}
            </button>
          </Form>
        )}
      </Heading>
      <div className="section-links">
        {[
          ["rules", t("Routing and macros", "自動分派與巨集")],
          ["teams", t("Support teams", "客服團隊")],
          ["calendar", t("SLA calendar", "服務時段")],
        ].map(([key, title]) => (
          <a
            key={key}
            href={"#policy/" + key}
            aria-current={key === active ? "page" : undefined}
          >
            {title}
          </a>
        ))}
      </div>
      {notice}
      {users.notice}
      {msg && <span role="status">{msg}</span>}
      <div className="stack narrow">
        {active === "rules" ? (
          <section className="panel">
            <div className="bar">
              <h2>{t("Routing and macros", "自動分派與巨集")}</h2>
            </div>
            <div className="stack pad">
              <small>
                {t(
                  "The first matching creation rule applies. Timed rules run once per ticket. Teams route to the least loaded active member.",
                  "建立時採用第一條符合的規則。逾期規則每張工單各執行一次。團隊分派給處理中工單最少的啟用成員。",
                )}
              </small>
              <details>
                <summary>
                  {t(
                    "Preview routing without creating a ticket",
                    "預覽分派結果，不建立工單",
                  )}
                </summary>
                <Form
                  onSave={async (d) => {
                    const result = await api<{
                      name: string | null;
                      position: number;
                      priority: string | null;
                      team: number | null;
                      assignee: number | null;
                    }>("policy/preview", "POST", Object.fromEntries(d));
                    show(
                      result.name
                        ? [
                            t("First match", "首個符合規則") +
                              " #" +
                              result.position,
                            result.name,
                            result.priority && label(result.priority),
                            value.teams.find((g) => g.id === result.team)?.name,
                            staff.find((u) => u.id === result.assignee)?.name,
                          ]
                            .filter(Boolean)
                            .join(" · ")
                        : t("No creation rule matched", "無符合的分派規則"),
                    );
                  }}
                >
                  <label>
                    {t("Subject", "主旨")}
                    <input name="subject" required maxLength={240} />
                  </label>
                  <label>
                    {t("Category", "分類")}
                    <input name="category" required maxLength={120} />
                  </label>
                  <label>
                    {t("Description", "說明")}
                    <textarea name="body" maxLength={40000} />
                  </label>
                  <button type="submit">{t("Preview", "預覽")}</button>
                </Form>
              </details>
              {value.rules.map((r) => (
                <div key={r.id} className="bar">
                  <div>
                    <strong>{r.name}</strong> ·{" "}
                    {actions[r.event as keyof typeof actions]}
                    <small>
                      {[
                        "#" + r.position,
                        r.category && t("Category = ", "分類 = ") + r.category,
                        r.contains &&
                          fields[r.match_field] + " ∋ " + r.contains,
                        r.priority && label(r.priority),
                        r.status && label(r.status),
                        value.teams.find((g) => g.id === r.team)?.name,
                        staff.find((p) => p.id === r.owner)?.name,
                        r.runs ? t("Runs ", "執行 ") + r.runs : "",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </small>
                    {r.reply && <p className="prose">{r.reply}</p>}
                  </div>
                  {remove("rules", r.id)}
                </div>
              ))}
              <Form
                onSave={async (d, f) => {
                  const [kind, id] = text(d, "route").split("/");
                  await api("policy/rules", "POST", {
                    name: text(d, "name"),
                    event,
                    position: Number(text(d, "position")) || 100,
                    category: text(d, "category") || undefined,
                    match_field: text(d, "match_field") || undefined,
                    contains: text(d, "contains"),
                    priority: text(d, "priority") || undefined,
                    status: text(d, "status") || undefined,
                    reply: text(d, "reply") || undefined,
                    ...(id ? { [kind]: Number(id) } : {}),
                  });
                  f.reset();
                  select("created");
                  show(t("Rule saved", "規則已儲存"));
                }}
              >
                <div className="fields">
                  <label>
                    {t("Rule name", "規則名稱")}
                    <input name="name" maxLength={120} required />
                  </label>
                  <label>
                    {t("Trigger", "觸發時機")}
                    <select
                      value={event}
                      onChange={(e) => select(e.target.value)}
                    >
                      {Object.entries(actions).map(([v, k]) => (
                        <option value={v} key={v}>
                          {k}
                        </option>
                      ))}
                    </select>
                  </label>
                  {event !== "macro" && (
                    <>
                      <label>
                        {t("Order · lowest first", "順序 · 由小到大")}
                        <input
                          name="position"
                          type="number"
                          min={1}
                          max={9999}
                          defaultValue={100}
                          required
                        />
                      </label>
                      <label>
                        {t("Exact category (optional)", "指定分類（選填）")}
                        <input name="category" maxLength={120} />
                      </label>
                      <label>
                        {t("Search in", "比對欄位")}
                        <select name="match_field">
                          {Object.entries(fields).map(([id, v]) => (
                            <option key={id} value={id}>
                              {v}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        {t("Contains", "包含")}
                        <input
                          name="contains"
                          maxLength={180}
                          placeholder={t("All", "全部")}
                        />
                      </label>
                    </>
                  )}
                  <label>
                    {t("Assign to", "分派")}
                    <select name="route">
                      <option value="">{t("Keep owner", "保留負責人")}</option>
                      {value.teams.map((g) => (
                        <option key={g.id} value={"team/" + g.id}>
                          {g.name}
                        </option>
                      ))}
                      {staff.map((u) => (
                        <option key={u.id} value={"owner/" + u.id}>
                          {u.name} · {u.email}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    {t("Priority", "優先級")}
                    <select name="priority">
                      <option value="">—</option>
                      <Options values={priorities} />
                    </select>
                  </label>
                  {event === "macro" && (
                    <label>
                      {t("Status", "狀態")}
                      <select name="status">
                        <option value="">—</option>
                        <Options values={statuses} />
                      </select>
                    </label>
                  )}
                </div>
                {event === "macro" && (
                  <label>
                    {t("Public reply", "公開回覆")}
                    <textarea name="reply" rows={4} maxLength={40000} />
                  </label>
                )}
                <button className="primary" type="submit">
                  {t("Add rule", "新增規則")}
                </button>
              </Form>
            </div>
          </section>
        ) : active === "teams" ? (
          <section className="panel pad stack">
            <h2>{t("Support teams", "客服團隊")}</h2>
            {value.teams.map((g) => (
              <div key={g.id} className="bar">
                <div>
                  <strong>{g.name}</strong> ·{" "}
                  {staff
                    .filter((s) => g.members.includes(s.id))
                    .map((s) => s.name)
                    .join(", ")}
                </div>
                {remove("teams", g.id)}
              </div>
            ))}
            <Form
              onSave={async (d, f) => {
                await api("policy/teams", "POST", {
                  name: text(d, "name"),
                  members: d.getAll("members").map(Number),
                });
                f.reset();
                show(t("Team saved", "團隊已儲存"));
              }}
            >
              <label>
                {t(
                  "Team name · reuse to replace members",
                  "團隊名稱 · 同名會替換成員",
                )}
                <input name="name" required maxLength={120} />
              </label>
              <label>
                {t("Members", "成員")}
                <select name="members" multiple required>
                  {staff.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} · {u.email}
                    </option>
                  ))}
                </select>
              </label>
              <button type="submit">{t("Save team", "儲存團隊")}</button>
            </Form>
          </section>
        ) : (
          <section className="panel pad stack">
            <h2>{t("SLA calendar", "服務時段")}</h2>
            <small>
              {t(
                "Local hours for new deadlines. Resolution targets are in Settings.",
                "新期限依此時區計算。各優先級解決時數請至設定調整。",
              )}
            </small>
            <Form
              key={JSON.stringify(c)}
              onSave={async (d) => {
                await api("policy/calendar", "PUT", {
                  zone: text(d, "zone"),
                  days: d.getAll("days").map(Number),
                  start: Number(d.get("start")),
                  end: Number(d.get("end")),
                  holidays: text(d, "holidays")
                    .split(/[,\s]+/)
                    .filter(Boolean),
                  response: Number(d.get("response")),
                  pause: d.has("pause"),
                });
                show(t("Calendar saved", "行事曆已儲存"));
              }}
            >
              <label>
                {t("Time zone", "時區")}
                <input
                  required
                  name="zone"
                  defaultValue={c.zone}
                  list="zones"
                />
                <datalist id="zones">
                  {Intl.supportedValuesOf("timeZone").map((z) => (
                    <option key={z}>{z}</option>
                  ))}
                </datalist>
              </label>
              <label>
                {t("First reply · minutes", "首次回覆 · 分鐘")}
                <input
                  required
                  name="response"
                  defaultValue={c.response}
                  type="number"
                  min="1"
                  max="10080"
                />
              </label>
              <div className="fields">
                {(["start", "end"] as const).map((k) => (
                  <label key={k}>
                    {k === "start"
                      ? t("From", "開始時間")
                      : t("Until", "結束時間")}
                    <input
                      name={k}
                      type="number"
                      min={0}
                      max={24}
                      defaultValue={c[k]}
                      required
                    />
                  </label>
                ))}
              </div>
              <div className="row">
                {t("Mon Tue Wed Thu Fri Sat Sun", "一 二 三 四 五 六 日")
                  .split(" ")
                  .map((day, i) => (
                    <label className="row" key={day}>
                      <input
                        type="checkbox"
                        name="days"
                        defaultChecked={c.days.includes(i + 1)}
                        value={i + 1}
                      />
                      {day}
                    </label>
                  ))}
              </div>
              <label>
                {t("Holidays · YYYY-MM-DD", "假日 · YYYY-MM-DD")}
                <textarea
                  name="holidays"
                  rows={4}
                  defaultValue={c.holidays.join("\n")}
                />
              </label>
              <label className="row">
                <input type="checkbox" name="pause" defaultChecked={c.pause} />
                {t("Pause while pending", "待回覆時暫停計時")}
              </label>
              <button type="submit">{t("Save calendar", "儲存行事曆")}</button>
            </Form>
            <details>
              <summary>
                {t(
                  "First reply by priority · minutes",
                  "依優先度設定首回時限 · 分鐘",
                )}
              </summary>
              <Form
                key={JSON.stringify(value.response)}
                onSave={async (d) => {
                  await api(
                    "policy/response",
                    "PUT",
                    Object.fromEntries(
                      priorities.map((k) => [k, Number(text(d, k)) || null]),
                    ),
                  );
                  show(t("Response targets saved", "首回時限已儲存"));
                }}
              >
                <small>
                  {t(
                    "Leave blank to use calendar default.",
                    "留白套用行事曆預設值。",
                  )}
                </small>
                <div className="fields">
                  {priorities.map((k) => (
                    <label key={k}>
                      {label(k)}
                      <input
                        type="number"
                        name={k}
                        defaultValue={value.response[k] ?? ""}
                        placeholder={String(c.response)}
                        min={1}
                        max={10080}
                      />
                    </label>
                  ))}
                </div>
                <button type="submit">
                  {t("Save reply targets", "儲存首回時限")}
                </button>
              </Form>
            </details>
            <a href="#settings/sla">
              {t("Edit resolution targets", "編輯解決時限")} →
            </a>
          </section>
        )}
      </div>
    </>
  );
}
