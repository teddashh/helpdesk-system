import { useContext, useState } from "react";
import { FileText, Pencil, Plus, Trash2 } from "lucide-react";
import {
  api,
  Session,
  Dialog,
  Empty,
  Form,
  SearchBox,
  t,
  text,
  useData,
} from "./ui.js";

import {
  answers,
  type Field,
  kinds,
  ServiceFields,
  type ServiceForm,
} from "./serviceFields.js";

type Service = ServiceForm & {
  published: boolean;
  external?: boolean;
};
function blank(): Field {
  return { title: "", kind: "text", required: true, choices: [] };
}
const create = t("New service", "新增服務");
function Designer({
  canShare,
  item,
  close,
}: {
  canShare: boolean;
  item: Service | null;
  close: () => void;
}) {
  const [published, publish] = useState(item?.published ?? false);
  const [external, share] = useState(!!item?.published && !!item.external);
  const [fields, update] = useState(item?.fields ?? [blank()]);
  const set = (i: number, changes: Partial<Field>) =>
    update(fields.map((f, index) => (index === i ? { ...f, ...changes } : f)));
  return (
    <Dialog title={item ? item.name : create} close={close}>
      <Form
        onSave={async (d) => {
          await api(
            "portal/catalog" + (item ? "/" + item.id : ""),
            item ? "PUT" : "POST",
            {
              version: item?.version,
              name: text(d, "name"),
              description: text(d, "description"),
              published,
              ...(canShare ? { external: published && external } : {}),
              fields: fields.map((f) => ({
                ...f,
                choices:
                  f.kind === "select"
                    ? f.choices.map((s) => s.trim()).filter(Boolean)
                    : [],
              })),
            },
          );
          close();
        }}
      >
        <label>
          {t("Service name", "服務名稱")}
          <input
            name="name"
            defaultValue={item?.name}
            required
            maxLength={120}
          />
        </label>
        <label>
          {t("Description", "說明")}
          <textarea
            name="description"
            rows={2}
            maxLength={1000}
            defaultValue={item?.description}
            required
          />
        </label>
        {fields.map((field, i) => (
          <section key={i} className="portal-field stack">
            <div className="fields">
              <label>
                {t("Field label", "欄位名稱")} {i + 1}
                <input
                  value={field.title}
                  required
                  maxLength={100}
                  onChange={(e) => set(i, { title: e.target.value })}
                />
              </label>
              <label>
                {t("Field type", "欄位類型")}
                <select
                  value={field.kind}
                  onChange={(e) =>
                    set(i, { kind: e.target.value as Field["kind"] })
                  }
                >
                  {Object.entries(kinds).map(([k, title]) => (
                    <option key={k} value={k}>
                      {title}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {field.kind === "select" && (
              <label>
                {t("Options, one per line", "選項，每行一個")}
                <textarea
                  required
                  value={field.choices.join("\n")}
                  onChange={(e) =>
                    set(i, { choices: e.target.value.split("\n") })
                  }
                />
              </label>
            )}
            <div className="bar">
              <label className="row">
                <input
                  type="checkbox"
                  checked={field.required}
                  onChange={(e) => set(i, { required: e.target.checked })}
                />
                {t("Required", "必填")}
              </label>
              {fields.length > 1 && (
                <button
                  type="button"
                  className="danger"
                  onClick={() => update(fields.filter((_, j) => j !== i))}
                >
                  <Trash2 />
                  {t("Remove field", "移除欄位")}
                </button>
              )}
            </div>
          </section>
        ))}
        {fields.length < 16 && (
          <button type="button" onClick={() => update([...fields, blank()])}>
            <Plus />
            {t("Add field", "新增欄位")}
          </button>
        )}
        <label className="row">
          <input
            name="published"
            type="checkbox"
            checked={published}
            onChange={(e) => {
              publish(e.target.checked);
              if (!e.target.checked) share(false);
            }}
          />
          {t("Publish to employees", "發布給員工")}
        </label>
        {canShare && (
          <>
            <label className="row">
              <input
                name="external"
                type="checkbox"
                disabled={!published}
                aria-describedby="external-visibility"
                checked={external}
                onChange={(e) => share(e.target.checked)}
              />
              {t("Show to external customers", "顯示給外部客戶")}
            </label>
            <small id="external-visibility" role="status">
              {external
                ? t(
                    "Customers will see the service name, description, field labels and options. Remove internal details before saving.",
                    "客戶將看到服務名稱、說明、欄位名稱與選項。儲存前請移除內部資訊。",
                  )
                : published
                  ? t(
                      "Only employees can see this form after you save.",
                      "儲存後，只有員工可看見此表單。",
                    )
                  : t(
                      "Publish to employees first. Unpublishing also removes this form from the customer portal.",
                      "請先發布給員工。取消發布也會從客戶入口移除此表單。",
                    )}
            </small>
          </>
        )}
        <div className="row">
          <button className="primary">{t("Save service", "儲存服務")}</button>
        </div>
      </Form>
    </Dialog>
  );
}
function Apply({ item, close }: { item: Service; close: () => void }) {
  return (
    <Dialog title={item.name} close={close}>
      <Form
        onSave={async (data) => {
          const { ticket_id } = await api<{ ticket_id: number }>(
            "portal/catalog/" + item.id + "/submit",
            "POST",
            {
              version: item.version,
              answers: answers(item, data),
            },
          );
          location.hash = "tickets/" + ticket_id;
        }}
      >
        <ServiceFields item={item} />
        <button className="primary">{t("Submit ticket", "送出工單")}</button>
      </Form>
    </Dialog>
  );
}
export function Catalog({ manage }: { manage: boolean }) {
  const user = useContext(Session);
  const canShare =
    manage &&
    user?.role === "admin" &&
    user.desk.id !== 1 &&
    user.desk.template === "support";
  const { value, notice } = useData<Service[]>("portal/catalog");
  const [query, set] = useState("");
  const [edit, design] = useState<Service | null | "new">(null);
  const [current, apply] = useState<Service | null>(null);
  const services = value?.filter((s) =>
    (s.name + " " + s.description).toLowerCase().includes(query.toLowerCase()),
  );
  return (
    <section className="panel">
      <div className="bar">
        <h2>{t("Request a service", "申請服務")}</h2>
        <div className="row">
          <SearchBox
            value={query}
            change={set}
            hint={t("Search services", "搜尋服務")}
          />
          {manage && (
            <button onClick={() => design("new")}>
              <Plus />
              {create}
            </button>
          )}
        </div>
      </div>
      {notice}
      {services?.length === 0 ? (
        <Empty>
          {query
            ? t("No matches", "沒有搜尋結果")
            : t(
                "No services listed yet. Use Report a problem to reach the team.",
                "目前尚無服務。請透過「回報問題」聯絡服務團隊。",
              )}
        </Empty>
      ) : (
        <div className="service-list">
          {services?.map((s) => (
            <article className="service-row" key={s.id}>
              <div className="row">
                <FileText />
                <h2>{s.name}</h2>
                {canShare && s.published && s.external && (
                  <small className="badge">
                    {t("External customers", "外部客戶")}
                  </small>
                )}
              </div>
              <p>{s.description}</p>
              <div className="bar">
                {s.published ? (
                  <button onClick={() => apply(s)}>
                    {t("Start request", "提出申請")}
                  </button>
                ) : (
                  <small>{t("Draft", "草稿")}</small>
                )}
                {manage && (!s.external || canShare) && (
                  <button className="bare" onClick={() => design(s)}>
                    <Pencil />
                    {t("Edit", "編輯")}
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
      {edit && manage && (
        <Designer
          canShare={canShare}
          item={edit === "new" ? null : edit}
          close={() => design(null)}
        />
      )}
      {current && <Apply item={current} close={() => apply(null)} />}
    </section>
  );
}
