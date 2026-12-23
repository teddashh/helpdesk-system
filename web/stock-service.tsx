import { useState } from "react";
import type { Asset } from "./models.js";
import {
  api,
  Badge,
  date,
  Dialog,
  Empty,
  Form,
  t,
  text,
  useData,
} from "./ui.js";
type Order = {
  id: number;
  name: string;
  type: string;
  cost: string;
  notes: string;
  supplier: string;
  start_date: string;
  expected_completion_date: string;
  completed_at: string;
  archived: boolean;
};
const today = () => new Date().toISOString().slice(0, 10);
export function Maintenance({ asset }: { asset: Asset }) {
  const path = "assets/" + asset.id + "/maintenance";
  const { value, notice } = useData<Order[]>(path);
  const [editing, set] = useState<{ order?: Order; version: number } | null>(
    null,
  );
  const job = editing?.order;
  const archived = job?.archived ?? false;
  const add = t("Log service", "登記維修");
  const edit = t("Edit service", "編輯維修");
  return (
    <section className="panel">
      <div className="bar">
        <h2>
          {t("Maintenance", "維修保養")} ({value?.length ?? 0})
        </h2>
        <button
          onClick={() => set({ version: asset.version })}
          className="primary"
        >
          {add}
        </button>
      </div>
      {notice}
      {value?.length === 0 && (
        <Empty>{t("No service records.", "尚無維修紀錄。")}</Empty>
      )}
      {value?.map((v) => (
        <article key={v.id} className="entry">
          <div className="bar">
            <strong>{v.name || v.type || "#" + v.id}</strong>
            <div className="row">
              <Badge
                value={
                  v.archived
                    ? t("Archived", "已封存")
                    : v.completed_at
                      ? "Resolved"
                      : v.expected_completion_date &&
                          v.expected_completion_date < today()
                        ? "Overdue"
                        : "Open"
                }
              />
              <button onClick={() => set({ order: v, version: asset.version })}>
                {edit}
              </button>
            </div>
          </div>
          <p>{[v.type, v.supplier, v.cost].filter(Boolean).join(" · ")}</p>
          <small>
            {t("Started", "開始日")} {date(v.start_date)} ·{" "}
            {t("Expected", "預計完成")} {date(v.expected_completion_date)} ·{" "}
            {t("Completed", "實際完成")} {date(v.completed_at)}
          </small>
          <p className="prose">{v.notes}</p>
        </article>
      ))}
      {editing && (
        <Dialog title={job ? edit : add} close={() => set(null)}>
          <Form
            onSave={async (data) => {
              await api(path, "POST", {
                version: editing.version,
                id: job?.id,
                ...Object.fromEntries(
                  [
                    "name",
                    "type",
                    "supplier",
                    "cost",
                    "start_date",
                    "expected_completion_date",
                    "completed_at",
                    "notes",
                  ].map((k) => [k, text(data, k)]),
                ),
                archived: data.has("archived"),
              });
              set(null);
            }}
          >
            <label>
              {t("Work order", "維修項目")}
              <input
                required
                name="name"
                maxLength={255}
                defaultValue={job?.name ?? ""}
              />
            </label>
            <div className="fields">
              <label>
                {t("Service type", "維修類型")}
                <input
                  required
                  name="type"
                  maxLength={100}
                  defaultValue={job?.type ?? t("Repair", "維修")}
                />
              </label>
              <label>
                {t("Supplier", "供應商")}
                <input
                  name="supplier"
                  maxLength={255}
                  defaultValue={job?.supplier ?? ""}
                />
              </label>
              <label>
                {t("Start date", "開始日期")}
                <input
                  required
                  name="start_date"
                  type="date"
                  defaultValue={job?.start_date ?? today()}
                />
              </label>
              <label>
                {t("Cost", "費用")}
                <input
                  type="number"
                  min="0"
                  step="0.0001"
                  name="cost"
                  defaultValue={job?.cost ?? ""}
                />
              </label>
              <label>
                {t("Expected completion", "預計完成日")}
                <input
                  type="date"
                  name="expected_completion_date"
                  defaultValue={job?.expected_completion_date ?? ""}
                />
              </label>
              <label>
                {t("Completed on", "實際完成日")}
                <input
                  type="date"
                  max={today()}
                  name="completed_at"
                  defaultValue={job?.completed_at ?? ""}
                />
              </label>
            </div>
            <label>
              {t("Notes", "備註")}
              <textarea
                name="notes"
                rows={3}
                maxLength={4000}
                defaultValue={job?.notes ?? ""}
              />
            </label>
            {job && (
              <label className="row">
                <input
                  type="checkbox"
                  defaultChecked={archived}
                  name="archived"
                />
                {t("Archive service", "封存此維修")}
              </label>
            )}
            <button className="primary">{t("Save service", "儲存維修")}</button>
          </Form>
        </Dialog>
      )}
    </section>
  );
}
