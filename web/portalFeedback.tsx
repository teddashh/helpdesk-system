import { ticketLabel } from "./scope.js";
import { useState } from "react";
import { Star } from "lucide-react";
import { api, date, Dialog, Empty, Form, t, text, useData } from "./ui.js";

type Rating = {
  id: number;
  subject: string;
  score: number | null;
  comment: string | null;
  resolved_at: string;
  created_at: string | null;
};
type Survey = {
  total: number;
  rated: number;
  average: number | null;
  items: Rating[];
};
export function Feedback({ manage }: { manage: boolean }) {
  const [review, set] = useState(false);
  const [page, go] = useState(1);
  const { value, notice } = useData<Survey>(
    "portal/ratings?review=" + (manage && review ? 1 : 0) + "&page=" + page,
  );
  const [current, edit] = useState<Rating | null>(null);
  return (
    <section className="panel">
      <div className="bar">
        <h2>{t("Service satisfaction", "服務滿意度")}</h2>
        {manage && (
          <div className="row">
            <button
              aria-pressed={!review}
              onClick={() => {
                set(false);
                go(1);
              }}
            >
              {t("My tickets", "我的工單")}
            </button>
            <button
              aria-pressed={review}
              onClick={() => {
                set(true);
                go(1);
              }}
            >
              {t("All responses", "全部回覆")}
            </button>
          </div>
        )}
      </div>
      {notice}
      {value && (
        <>
          <div className="bar">
            <span>
              <Star /> {value.average ?? "—"} / 5 · {value.rated}{" "}
              {t("responses", "則評價")}
            </span>
            <small>
              {t("Most recent rating per ticket", "每張工單採用最近一次評價")}
            </small>
          </div>
          {!value.items.length && (
            <Empty>
              {review
                ? t("No responses yet.", "目前無評價。")
                : t(
                    "You can rate your tickets once resolved.",
                    "工單解決後即可提供評價。",
                  )}
            </Empty>
          )}
          {value.items.map((row) => (
            <article key={row.id} className="entry">
              <div className="bar">
                <a href={"#tickets/" + row.id}>
                  {ticketLabel(row.id)} · {row.subject}
                </a>
                <div className="row">
                  {row.score && <strong>{row.score} / 5</strong>}
                  {!review && (
                    <button onClick={() => edit(row)}>
                      {row.score
                        ? t("Edit rating", "編輯評價")
                        : t("Rate service", "評價服務")}
                    </button>
                  )}
                </div>
              </div>
              <small>{date(row.created_at ?? row.resolved_at)}</small>
              {row.comment && <p className="prose">{row.comment}</p>}
            </article>
          ))}
          {(page > 1 || value.total > 25) && (
            <div className="bar">
              <button disabled={page === 1} onClick={() => go(page - 1)}>
                {t("Previous", "上一頁")}
              </button>
              {page}
              <button
                disabled={page * 25 >= value.total}
                onClick={() => go(page + 1)}
              >
                {t("Next", "下一頁")}
              </button>
            </div>
          )}
        </>
      )}
      {current && (
        <Dialog
          title={ticketLabel(current.id) + " · " + current.subject}
          close={() => edit(null)}
        >
          <Form
            onSave={async (d) => {
              await api("portal/ratings/" + current.id, "PUT", {
                score: Number(d.get("score")),
                comment: text(d, "comment"),
              });
              edit(null);
            }}
          >
            <strong>
              {t(
                "How satisfied were you with this service?",
                "您對這次的服務滿意嗎？",
              )}
            </strong>
            <div className="row">
              {[1, 2, 3, 4, 5].map((n) => (
                <label className="row" key={n}>
                  <input
                    type="radio"
                    name="score"
                    required
                    value={n}
                    defaultChecked={n === current.score}
                  />
                  {n}
                </label>
              ))}
            </div>
            <small>
              {t(
                "1 means very dissatisfied. 5 means very satisfied.",
                "1 代表非常不滿意，5 代表非常滿意。",
              )}
            </small>
            <label>
              {t("Comments (optional)", "意見（選填）")}
              <textarea
                name="comment"
                maxLength={2000}
                defaultValue={current.comment ?? ""}
              />
            </label>
            <button className="primary">
              {t("Submit rating", "送出評價")}
            </button>
          </Form>
        </Dialog>
      )}
    </section>
  );
}
