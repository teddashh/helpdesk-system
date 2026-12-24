import { useState } from "react";
import { api, Dialog, Form, t, text, useData } from "./ui.js";
import type { Ticket } from "./models.js";

export type SearchHit = Ticket & { match_id?: number; snippet?: string };
export function messageLink(row: SearchHit, base = "tickets") {
  return base + "/" + row.id + (row.match_id ? "?message=" + row.match_id : "");
}

type Criteria = {
  q: string;
  from: string;
  to: string;
  priority: string;
  category: string;
  sort: string;
  asc: string;
};
type Saved = { id: number; name: string; criteria: Criteria };
export function SavedViews({
  filter,
  criteria,
  apply,
  disabled,
}: {
  filter: string;
  criteria: Criteria;
  apply: (c: Criteria) => void;
  disabled: boolean;
}) {
  const [open, toggle] = useState(false);
  const { value, notice } = useData<Saved[]>(
    open ? "tickets/views?filter=" + encodeURIComponent(filter) : "",
  );
  const title = t("Saved views", "已儲存的檢視");
  return (
    <>
      <button disabled={disabled} onClick={() => toggle(true)}>
        {title}
      </button>
      {open && (
        <Dialog close={() => toggle(false)} title={title}>
          <small>
            {t(
              "Personal to this queue. Saves the search, dates, filters and sorting.",
              "僅本人可在此佇列使用。儲存搜尋、日期、篩選與排序。",
            )}
          </small>
          {notice}
          {value?.map((v) => (
            <div key={v.id} className="bar">
              <button
                onClick={() => {
                  apply(v.criteria);
                  toggle(false);
                }}
              >
                {v.name}
              </button>
              <Form
                className="row"
                onSave={async () => {
                  if (confirm(t("Remove this view?", "移除此檢視？")))
                    await api("tickets/views/" + v.id, "DELETE");
                }}
              >
                <button type="submit">{t("Remove", "移除")}</button>
              </Form>
            </div>
          ))}
          <Form
            onSave={async (d) => {
              await api("tickets/views", "POST", {
                ...criteria,
                name: text(d, "name"),
                filter,
              });
              toggle(false);
            }}
          >
            <label>
              {t("View name", "檢視名稱")}
              <input name="name" maxLength={70} required />
            </label>
            <button className="primary" type="submit">
              {t("Save current view", "儲存目前檢視")}
            </button>
          </Form>
        </Dialog>
      )}
    </>
  );
}
