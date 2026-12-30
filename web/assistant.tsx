import { deskId } from "./scope.js";
import { useContext, useRef, useState, useEffect } from "react";
import { Session, Form, api, errorText, t, useData } from "./ui.js";
import type { Conversation } from "./models.js";
export type Suggestion = {
  handoff: boolean;
  intent: "incident" | "request" | "question";
  reason: string;
  answer: string;
  mode: string;
  sources: {
    id: number;
    title: string;
    version: number;
    start: number;
    end: number;
    line: number;
    snippet: string;
  }[];
};
export function handoffLabel(reason: string) {
  switch (reason) {
    case "human_requested":
      return t("Human support requested", "已選擇真人支援");
    case "sensitive":
      return t("Remove secrets before sending", "請先移除機密資料再送出");
    case "supported":
      return t("Follow-up after reviewing a guide", "查閱指南後需要協助");
    case "provider_declined":
    case "unsafe_output":
      return t("Answer could not be verified", "無法驗證答案");
    default:
      return t("Insufficient evidence", "缺少足夠依據");
  }
}
export function intentLabel(intent: string) {
  return intent === "incident"
    ? t("Incident", "故障")
    : intent === "request"
      ? t("Service request", "服務申請")
      : t("Question", "諮詢");
}
export function Handoff({ row }: { row: Conversation }) {
  const item = row.history.find((h) => h.action === "Assistant handoff");
  if (!item) return null;
  const { reason, intent, sources } = item.data as {
    reason: string;
    intent: string;
    sources: { id: number; version: number; line: number }[];
  };
  return (
    <aside className="panel pad stack">
      <strong>
        {t("Assistant handoff", "助理轉交")} · {intentLabel(intent)}
      </strong>
      <span>{handoffLabel(reason)}</span>
      {sources.map((s) => (
        <a
          key={s.id}
          href={"#articles/" + s.id + "?v=" + s.version}
          target="_blank"
          rel="noreferrer"
        >
          KB #{s.id} · v{s.version} · {t("Line", "行")} {s.line} ↗
        </a>
      ))}
    </aside>
  );
}
export function Assistant({
  ticket,
  insert,
  opening = false,
}: {
  ticket?: number;
  insert?: (body: string) => void;
  opening?: boolean;
}) {
  const actor = useContext(Session)?.id;
  const standalone = !ticket && !opening;
  const [turns, remember] = useState<{ input: string; reply: Suggestion }[]>(
    [],
  );
  const [thread, restart] = useState(() => crypto.randomUUID());
  const [question, ask] = useState("");
  const [result, set] = useState<Suggestion>();
  const [busy, lock] = useState(false);
  const [error, report] = useState("");
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const title = ticket
    ? t("Suggest reply", "建議回覆")
    : t("Ask knowledge base", "詢問知識庫");
  async function run(button: HTMLButtonElement) {
    if (busy) return;
    const form = opening && button.form ? new FormData(button.form) : null;
    const input = form
      ? [form.get("subject"), form.get("body")].join(" ").trim().slice(0, 2000)
      : question.trim();
    if (!input && !ticket) {
      report(t("Enter the issue first.", "請先輸入問題。"));
      return;
    }
    controller.current = new AbortController();
    lock(true);
    report("");
    if (!standalone) set(undefined);
    try {
      const response = await api<Suggestion>(
        "assistant",
        "POST",
        { ticket, question: input || undefined, thread },
        controller.current.signal,
      );
      if (standalone) {
        remember((previous) => [
          ...previous.slice(-9),
          { input, reply: response },
        ]);
        ask("");
      }
      set(response);
    } catch (e) {
      report(errorText(e));
    } finally {
      lock(false);
    }
  }
  return (
    <div className="stack">
      <div className="row">
        {!opening && !ticket && (
          <input
            value={question}
            disabled={busy}
            aria-label={title}
            className="assistant-query"
            placeholder={
              turns.length
                ? t("Ask a follow-up", "繼續追問")
                : t("Describe the issue", "描述問題")
            }
            maxLength={2000}
            onChange={(e) => ask(e.target.value)}
            onKeyDown={(e) => {
              if (!e.nativeEvent.isComposing && e.key === "Enter")
                e.currentTarget.parentElement?.querySelector("button")?.click();
            }}
          />
        )}
        <button
          type="button"
          onClick={(e) => void run(e.currentTarget)}
          disabled={busy}
        >
          {busy ? t("Searching…", "查詢中…") : title}
        </button>
        {busy && (
          <button type="button" onClick={() => controller.current?.abort()}>
            {t("Cancel", "取消")}
          </button>
        )}
      </div>
      {standalone && turns.length > 0 && (
        <div className="stack">
          <div className="row">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                remember([]);
                set(undefined);
                ask("");
                restart(crypto.randomUUID());
                report("");
              }}
            >
              {t("New conversation", "重新提問")}
            </button>
            <button
              type="button"
              className={result?.handoff ? "primary" : undefined}
              disabled={busy}
              onClick={() => {
                sessionStorage.setItem(
                  "desk.handoff." + deskId + "." + actor + "." + thread,
                  JSON.stringify({
                    body: turns
                      .filter((turn) => turn.reply.reason !== "sensitive")
                      .map((turn) => turn.input)
                      .join("\n\n"),
                    intent: turns.at(-1)!.reply.intent,
                    reason: turns.at(-1)!.reply.reason,
                  }),
                );
                location.hash = "tickets/new?from=" + thread;
              }}
            >
              {t("Create ticket from questions", "將提問轉成工單")}
            </button>
          </div>
          <small>
            {t(
              "Review up to 10 questions and choose whether to share the reason and references. Answers stay here.",
              "送出前可編輯最近 10 次提問，並選擇是否分享原因和來源編號。回答只留在本頁。",
            )}
          </small>
          {turns.map(({ input, reply }, i) =>
            reply === result ? (
              <strong key={i}>{input}</strong>
            ) : (
              <details key={i}>
                <summary>{input}</summary>
                <p>{reply.answer || t("No match", "查無相符文章")}</p>
                {reply.sources.map((s) => (
                  <a
                    key={s.id}
                    href={
                      "#articles/" +
                      s.id +
                      "?v=" +
                      s.version +
                      "&start=" +
                      s.start +
                      "&end=" +
                      s.end
                    }
                    target="_blank"
                    rel="noreferrer"
                  >
                    {s.title} · v{s.version} · {t("Line", "行")} {s.line} ↗{" "}
                  </a>
                ))}
              </details>
            ),
          )}
        </div>
      )}
      {error && <div role="alert">{error}</div>}
      {result && (
        <div className="panel pad stack" role="status">
          <strong>
            {result.mode === "generated"
              ? t(
                  "AI suggestion · verify before using",
                  "AI 建議 · 使用前請核對",
                )
              : result.mode === "offline"
                ? t(
                    "Model unavailable · article excerpt",
                    "模型無法使用 · 文章摘錄",
                  )
                : result.mode === "limit"
                  ? t(
                      "Usage limit reached · article excerpt",
                      "已達用量上限 · 文章摘錄",
                    )
                  : t("Knowledge base", "知識庫")}
          </strong>
          <small>
            {intentLabel(result.intent)}
            {result.handoff && " · " + handoffLabel(result.reason)}
          </small>
          <div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
            {result.answer ||
              t(
                "No confirmed answer. Send a request to the support team.",
                "沒有足夠的資料，請向支援團隊提交工單。",
              )}
          </div>
          {result.sources.map((s) => (
            <a
              key={s.id}
              href={
                "#articles/" +
                s.id +
                "?v=" +
                s.version +
                "&start=" +
                s.start +
                "&end=" +
                s.end
              }
              target="_blank"
              rel="noreferrer"
            >
              {s.title} · v{s.version} · {t("Line", "行")} {s.line} ↗
            </a>
          ))}
          <div className="row">
            {result.answer && insert && (
              <button
                type="button"
                onClick={() => {
                  insert(result.answer);
                  set(undefined);
                }}
              >
                {t("Insert into draft", "插入草稿")}
              </button>
            )}
            <button type="button" onClick={() => set(undefined)}>
              {t("Dismiss", "關閉")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
export function AssistantStatus() {
  const [saved, setSaved] = useState(0);
  const { value, notice } = useData<{
    model: string | null;
    teams: boolean;
    failed: number;
    calls: number;
    defaultDaily: number;
    enabled: boolean;
    daily: number | null;
    monthly: number;
    monthCalls: number;
    unmatched: number;
    version: number;
  }>("assistant/status");
  return (
    <section className="panel pad stack">
      <h2>{t("Knowledge assistant", "知識庫助理")}</h2>
      {notice}
      {value && (
        <>
          <div>
            {deskId === 1 && value.teams && value.failed > 0 && (
              <Form
                onSave={async () => {
                  await api("admin/teams/retry", "POST");
                }}
              >
                <button type="submit">
                  {t("Retry failed Teams replies", "重試失敗的 Teams 回覆")} (
                  {value.failed})
                </button>
              </Form>
            )}
            {value.model || t("Local article excerpts", "本機文章摘錄")}
            {deskId === 1 && (
              <>
                {" "}
                · Teams{" "}
                {value.teams ? t("configured", "已設定") : t("off", "未設定")}
              </>
            )}
          </div>
          <p>
            {t("All users · model calls (UTC)", "全體使用者模型呼叫數（UTC）")}{" "}
            · {t("Today", "今日")} {value.calls} · {t("This month", "本月")}{" "}
            {value.monthCalls} · {t("No match (24h)", "24 小時內查無解答")}{" "}
            {value.unmatched}
          </p>
          <Form
            key={value.version}
            className="stack narrow"
            onSave={async (data) => {
              const daily = data.get("daily");
              const result = await api<{ version: number }>(
                "assistant/status",
                "PUT",
                {
                  version: value.version,
                  enabled: data.has("enabled"),
                  daily: daily ? Number(daily) : null,
                  monthly: Number(data.get("monthly")),
                },
              );
              setSaved(result.version);
            }}
          >
            <label className="row">
              <input
                type="checkbox"
                name="enabled"
                defaultChecked={value.enabled}
              />
              {t(
                "Allow generation when a model is configured",
                "設定模型後允許產生建議",
              )}
            </label>
            <label>
              {t("Daily calls per person", "每人每日上限")}
              <input
                name="daily"
                type="number"
                min={1}
                max={10000}
                defaultValue={value.daily ?? ""}
                placeholder={
                  t("Server default", "伺服器預設") + " · " + value.defaultDaily
                }
              />
            </label>
            <label>
              {t("Monthly calls per person", "每人每月上限")}
              <input
                name="monthly"
                type="number"
                required
                min={0}
                max={310000}
                defaultValue={value.monthly}
              />
            </label>
            <small>
              {deskId !== 1
                ? t(
                    "Leave daily blank to use the server default. Zero removes the monthly cap. Articles remain available.",
                    "每日留空採用伺服器預設值。每月填 0 取消月上限，超額後仍能查閱文章。",
                  )
                : t(
                    "Leave daily blank to use the server default. Zero removes the monthly cap. Web and Teams share both limits. Articles remain available.",
                    "每日留空採用伺服器預設值。每月填 0 取消月上限。網頁和 Teams 共用額度，超額後仍能查閱文章。",
                  )}
            </small>
            <div className="row">
              <button className="primary">
                {t("Save limits", "儲存額度")}
              </button>
              {saved === value.version && (
                <span role="status">{t("Limits saved", "已儲存額度")}</span>
              )}
            </div>
          </Form>
        </>
      )}
    </section>
  );
}
