import { useRef, useState, useEffect } from "react";
import { Form, api, errorText, t, useData } from "./ui.js";
type Suggestion = {
  answer: string;
  mode: string;
  sources: { id: number; title: string; version: number }[];
};
export function Assistant({
  ticket,
  insert,
  opening = false,
}: {
  ticket?: number;
  insert?: (body: string) => void;
  opening?: boolean;
}) {
  const [thread] = useState(() => crypto.randomUUID());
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
    set(undefined);
    try {
      set(
        await api<Suggestion>(
          "assistant",
          "POST",
          { ticket, question: input || undefined, thread },
          controller.current.signal,
        ),
      );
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
            aria-label={title}
            placeholder={t(
              "Describe a problem or ask a follow-up",
              "描述問題或繼續追問",
            )}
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
                      "Daily limit reached · article excerpt",
                      "已達每日額度 · 文章摘錄",
                    )
                  : t("Knowledge base", "知識庫")}
          </strong>
          <div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
            {result.answer ||
              t(
                "No confirmed answer. Send a request to IT.",
                "沒有足夠的資料，請向 IT 提交工單。",
              )}
          </div>
          {result.sources.map((s) => (
            <a
              key={s.id}
              href={"#articles/" + s.id}
              target="_blank"
              rel="noreferrer"
            >
              {s.title} · v{s.version} ↗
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
            {!opening && !ticket && (
              <a href="#tickets/new">{t("New ticket", "新增工單")}</a>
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
  const { value, notice } = useData<{
    model: string | null;
    teams: boolean;
    failed: number;
    calls: number;
    limit: number;
  }>("assistant/status");
  return (
    <section className="panel pad stack">
      <h2>{t("Knowledge assistant", "知識庫助理")}</h2>
      {notice}
      {value && (
        <>
          <div>
            {value.teams && value.failed > 0 && (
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
            {value.model || t("Local article excerpts", "本機文章摘錄")} · Teams{" "}
            {value.teams ? t("configured", "已設定") : t("off", "未設定")}
          </div>
          <div>
            {t("Model requests today (UTC)", "今日模型呼叫次數（UTC）")} ·{" "}
            {value.calls} / {t("daily per person", "每人每日上限")}{" "}
            {value.limit}
          </div>
        </>
      )}
    </section>
  );
}
