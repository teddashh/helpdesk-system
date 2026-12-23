import { useState } from "react";
import {
  api,
  Dialog,
  Empty,
  Form,
  t,
  text,
  useData,
  SearchBox,
  Options,
} from "./ui.js";
const kinds = {
  Model: t("Models & fieldsets", "型號與欄位組"),
  Manufacturer: t("Manufacturers", "製造商"),
  Supplier: t("Suppliers", "供應商"),
};
type Kind = keyof typeof kinds;
type Field = {
  name: string;
  type: string;
  required: boolean;
  options: string[];
};
type Entry = {
  id: number;
  version: number;
  name: string;
  kind: Kind;
  email: string;
  maker: string;
  notes: string;
  archived: boolean;
  fields: Field[];
};
export type CatalogData = { entries: Entry[]; locations: string[] };
export function Catalog() {
  const { value, notice } = useData<CatalogData>("assets/catalog");
  const [kind, setKind] = useState<Kind>("Model");
  const [editing, edit] = useState<{ entry?: Entry } | null>(null);
  const [query, search] = useState("");
  const rows = value?.entries.filter(
    (v) =>
      v.kind === kind &&
      [v.name, v.maker, v.email, v.notes]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  return (
    <>
      <div className="stock-tabs">
        {(Object.keys(kinds) as Kind[]).map((k) => (
          <button
            key={k}
            aria-pressed={k === kind}
            onClick={() => {
              setKind(k);
              search("");
            }}
          >
            {kinds[k]}
          </button>
        ))}
      </div>
      {notice}
      {value && (
        <section className="panel">
          <div className="bar">
            <SearchBox
              value={query}
              change={search}
              hint={t("Search directory", "搜尋名錄")}
            />
            <button className="primary" onClick={() => edit({})}>
              {t("New entry", "新增項目")}
            </button>
          </div>
          {rows?.map((v) => (
            <article key={v.id} className="entry">
              <div className="bar">
                <strong>
                  {v.name}{" "}
                  {v.archived && (
                    <span className="badge">{t("Archived", "已封存")}</span>
                  )}
                </strong>
                <button onClick={() => edit({ entry: v })}>
                  {t("Edit", "編輯")}
                </button>
              </div>
              <p>{[v.maker, v.email, v.notes].filter(Boolean).join(" · ")}</p>
              <div className="row">
                {v.fields.map((f) => (
                  <span key={f.name} className="badge">
                    {f.name}
                    {f.required ? " *" : ""}
                  </span>
                ))}
              </div>
            </article>
          ))}
          {!rows?.length && (
            <Empty>
              {t("No directory entries match.", "沒有符合條件的名錄項目。")}
            </Empty>
          )}
          {editing && (
            <EntryForm
              entry={editing.entry}
              kind={kind}
              catalog={value}
              close={() => edit(null)}
            />
          )}
        </section>
      )}
    </>
  );
}
function EntryForm({
  entry,
  kind,
  catalog,
  close,
}: {
  entry?: Entry;
  kind: Kind;
  catalog: CatalogData;
  close: () => void;
}) {
  const [fields, setFields] = useState<Field[]>(entry?.fields ?? []);
  function update(i: number, changes: Partial<Field>) {
    setFields(fields.map((f, j) => (i === j ? { ...f, ...changes } : f)));
  }
  return (
    <Dialog title={kinds[kind]} close={close}>
      <Form
        onSave={async (d) => {
          await api("assets/catalog", "POST", {
            id: entry?.id,
            version: entry?.version,
            kind,
            name: text(d, "name"),
            email: text(d, "email"),
            notes: text(d, "notes"),
            maker: text(d, "maker"),
            archived: d.has("archive"),
            fields: fields.map((f) => ({
              ...f,
              options:
                f.type === "choice"
                  ? f.options.map((v) => v.trim()).filter(Boolean)
                  : [],
            })),
          });
          close();
        }}
      >
        <label>
          {t("Name", "名稱")}
          <input
            name="name"
            readOnly={!!entry}
            required
            maxLength={200}
            defaultValue={entry?.name}
          />
        </label>
        {kind === "Model" ? (
          <>
            <label>
              {t("Manufacturer", "製造商")}
              <select name="maker" defaultValue={entry?.maker ?? ""}>
                <option value="">—</option>
                {catalog.entries
                  .filter(
                    (e) =>
                      e.kind === "Manufacturer" &&
                      (!e.archived || e.name === entry?.maker),
                  )
                  .map((e) => (
                    <option key={e.id}>{e.name}</option>
                  ))}
              </select>
            </label>
            <div className="bar">
              <strong>{t("Fieldset", "欄位組")}</strong>
              <button
                type="button"
                disabled={fields.length >= 48}
                onClick={() =>
                  setFields([
                    ...fields,
                    { name: "", type: "text", required: false, options: [] },
                  ])
                }
              >
                {t("Add field", "新增欄位")}
              </button>
            </div>
            {fields.map((f, i) => (
              <div className="fields" key={i}>
                <label>
                  {t("Field name", "欄位名")}
                  <input
                    required
                    maxLength={128}
                    value={f.name}
                    onChange={(e) => update(i, { name: e.target.value })}
                  />
                </label>
                <label>
                  {t("Input", "類型")}
                  <select
                    value={f.type}
                    onChange={(e) => update(i, { type: e.target.value })}
                  >
                    {Object.entries({
                      text: t("Text", "文字"),
                      date: t("Date", "日期"),
                      number: t("Number", "數值"),
                      choice: t("Choice", "選單"),
                    }).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </label>
                {f.type === "choice" && (
                  <label>
                    {t("Options, comma separated", "選項，以逗號分隔")}
                    <input
                      required
                      value={f.options.join(",")}
                      onChange={(e) =>
                        update(i, { options: e.target.value.split(",") })
                      }
                    />
                  </label>
                )}
                <label className="row">
                  <input
                    type="checkbox"
                    checked={f.required}
                    onChange={(e) => update(i, { required: e.target.checked })}
                  />
                  {t("Required", "必填")}
                </label>
                <button
                  className="danger"
                  type="button"
                  onClick={() => setFields(fields.filter((_, j) => j !== i))}
                >
                  {t("Remove field", "移除欄位")}
                </button>
              </div>
            ))}
          </>
        ) : (
          <label>
            {t("Contact email", "聯絡信箱")}
            <input
              type="email"
              name="email"
              maxLength={254}
              defaultValue={entry?.email}
            />
          </label>
        )}
        <label>
          {t("Notes", "備註")}
          <textarea
            name="notes"
            rows={2}
            maxLength={2000}
            defaultValue={entry?.notes}
          />
        </label>
        {entry && (
          <label className="row">
            <input
              type="checkbox"
              defaultChecked={entry.archived}
              name="archive"
            />
            {t("Archive", "封存")}
          </label>
        )}
        <button type="submit" className="primary">
          {t("Save entry", "儲存項目")}
        </button>
      </Form>
    </Dialog>
  );
}

export function ModelFields({
  catalog,
  model,
  values,
}: {
  catalog?: CatalogData;
  model?: Entry;
  values?: Record<string, unknown>;
}) {
  return (
    <>
      <datalist id="asset-models">
        {catalog?.entries
          .filter((e) => e.kind === "Model" && !e.archived)
          .map((e) => (
            <option key={e.id} value={e.name}>
              {e.maker}
            </option>
          ))}
      </datalist>
      <datalist id="asset-locations">
        {catalog?.locations.map((v) => (
          <option key={v}>{v}</option>
        ))}
      </datalist>
      <div className="fields">
        {(["Manufacturer", "Supplier"] as const).map((kind) => {
          const k = kind.toLowerCase();
          return (
            <label key={kind}>
              {kinds[kind]}
              <input
                key={k === "manufacturer" ? model?.id : kind}
                name={k}
                list={"asset-" + k}
                maxLength={200}
                defaultValue={String(
                  (kind === "Manufacturer" && model?.maker) ||
                    values?.[k] ||
                    "",
                )}
              />
              <datalist id={"asset-" + k}>
                {catalog?.entries
                  .filter((e) => e.kind === kind && !e.archived)
                  .map((e) => (
                    <option key={e.id}>{e.name}</option>
                  ))}
              </datalist>
            </label>
          );
        })}
        {model?.fields.map((field, i) => {
          const value = String(values?.[field.name] ?? "");
          const props = {
            name: "model_field_" + i,
            required: field.required,
            defaultValue: value,
          };
          return (
            <label key={model.id + "-" + field.name}>
              {field.name}
              {field.required ? " *" : ""}
              {field.type === "choice" ? (
                <select {...props}>
                  <option value="">—</option>
                  <Options values={field.options} />
                </select>
              ) : (
                <input
                  {...props}
                  type={field.type}
                  maxLength={4000}
                  step="any"
                />
              )}
            </label>
          );
        })}
      </div>
    </>
  );
}
