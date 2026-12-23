import { useContext, useState } from "react";
import { LockKeyhole, Pencil, Plus, Trash2 } from "lucide-react";
import {
  type Article,
  priorities,
  roles,
  type Settings,
  type User,
} from "./models.js";
import {
  api,
  Badge,
  date,
  Dialog,
  Empty,
  Form,
  Heading,
  label,
  Options,
  Pager,
  SearchBox,
  Session,
  t,
  text,
  useData,
  useStaff,
} from "./ui.js";

const save = t("Save changes", "儲存變更");
const edit = t("Edit", "編輯");
const remove = t("Delete", "刪除");
const role = t("Role", "角色");
const email = t("Email", "電子郵件");
const name = t("Name", "姓名");
const password = t("Password", "密碼");

export function Articles() {
  const staff = useStaff();
  const { value: access } = useData<{ knowledge: boolean }>("portal/access");
  const editable = staff && access?.knowledge;
  const { value, notice } = useData<Article[]>("articles");
  const [query, search] = useState("");
  const [editing, open] = useState<Article | "new" | null>(null);
  const [deleting, discard] = useState<Article | null>(null);
  const records = value?.filter((row) =>
    [row.title, row.body].join(" ").toLowerCase().includes(query.toLowerCase()),
  );
  const current = editing === "new" ? null : editing;
  const create = t("New article", "新增文章");
  return (
    <>
      <Heading title={t("Knowledge base", "知識庫")}>
        {editable && (
          <button className="primary" onClick={() => open("new")}>
            <Plus />
            {create}
          </button>
        )}
      </Heading>
      <section className="panel">
        <div className="toolbar">
          <SearchBox
            hint={t("Search articles", "搜尋文章")}
            value={query}
            change={search}
          />
        </div>
        {notice}
        {records && (
          <Pager
            key={query}
            items={records}
            render={(rows) =>
              rows.map((row) => (
                <details className="entry" key={row.id}>
                  <summary>
                    {row.title}{" "}
                    {row.internal && (
                      <small>
                        <LockKeyhole /> {t("Staff only", "僅限客服人員")}
                      </small>
                    )}
                  </summary>
                  <p className="prose">{row.body}</p>
                  <div className="bar">
                    <small>{date(row.created_at)}</small>
                    {editable && (
                      <div className="row">
                        <button onClick={() => open(row)}>
                          <Pencil />
                          {edit}
                        </button>
                        <button className="danger" onClick={() => discard(row)}>
                          <Trash2 />
                          {remove}
                        </button>
                      </div>
                    )}
                  </div>
                </details>
              ))
            }
          />
        )}
      </section>
      {editing && (
        <Dialog title={current ? edit : create} close={() => open(null)}>
          <Form
            onSave={async (data) => {
              await api(
                current ? "articles/" + current.id : "articles",
                current ? "PUT" : "POST",
                {
                  title: text(data, "title"),
                  body: text(data, "body"),
                  internal: data.has("internal"),
                },
              );
              open(null);
            }}
          >
            <label>
              {t("Title", "標題")}
              <input
                name="title"
                required
                maxLength={240}
                defaultValue={current?.title}
              />
            </label>
            <label>
              {t("Article", "文章")}
              <textarea
                required
                name="body"
                rows={9}
                maxLength={40000}
                defaultValue={current?.body}
              />
            </label>
            <label className="row">
              <input
                type="checkbox"
                name="internal"
                defaultChecked={current?.internal ?? true}
              />
              {t("Visible to support staff only", "僅客服人員可見")}
            </label>
            <button type="submit" className="primary">
              {save}
            </button>
          </Form>
        </Dialog>
      )}
      {deleting && (
        <Dialog
          title={t("Delete article?", "刪除文章？")}
          close={() => discard(null)}
        >
          <Form
            onSave={async () => {
              await api("articles/" + deleting.id, "DELETE");
              discard(null);
            }}
          >
            <p>{deleting.title}</p>
            <button className="danger" type="submit">
              {remove}
            </button>
          </Form>
        </Dialog>
      )}
    </>
  );
}

export function People() {
  const user = useContext(Session);
  const admin = user?.role === "admin";
  const { value, notice } = useData<User[]>("users");
  const [query, search] = useState("");
  const [editing, open] = useState<User | "new" | null>(null);
  const records = value?.filter((row) =>
    [row.name, row.email, label(row.role)]
      .join(" ")
      .toLowerCase()
      .includes(query.toLowerCase()),
  );
  const current = editing === "new" ? null : editing;
  const create = t("New user", "新增使用者");
  return (
    <>
      <Heading title={t("People", "人員")}>
        {admin && (
          <button className="primary" onClick={() => open("new")}>
            <Plus />
            {create}
          </button>
        )}
      </Heading>
      <section className="panel">
        <div className="toolbar">
          <SearchBox
            value={query}
            change={search}
            hint={t("Search people", "搜尋人員")}
          />
        </div>
        {notice}
        {records && (
          <Pager
            items={records}
            key={query}
            render={(rows) => (
              <div className="scroll">
                <table>
                  <thead>
                    <tr>
                      <th>{name}</th>
                      <th>{email}</th>
                      <th>{role}</th>
                      <th>{t("Status", "狀態")}</th>
                      {admin && <th />}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr key={row.id}>
                        <td>{row.name}</td>
                        <td>{row.email}</td>
                        <td>{label(row.role)}</td>
                        <td>
                          <Badge value={row.active ? "Active" : "Disabled"} />
                        </td>
                        {admin && (
                          <td>
                            <button onClick={() => open(row)}>
                              <Pencil />
                              {edit}
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          />
        )}
      </section>
      {editing && (
        <Dialog title={current ? edit : create} close={() => open(null)}>
          <Form
            onSave={async (data) => {
              const pass = data.get("password");
              await api(
                current ? "users/" + current.id : "users",
                current ? "PATCH" : "POST",
                {
                  name: text(data, "name"),
                  role: text(data, "role"),
                  ...(pass ? { password: pass } : {}),
                  ...(current
                    ? { active: data.has("active"), version: current.version }
                    : { email: text(data, "email") }),
                },
              );
              open(null);
            }}
          >
            <label>
              {name}
              <input
                name="name"
                required
                maxLength={150}
                defaultValue={current?.name}
              />
            </label>
            <label>
              {email}
              <input
                name="email"
                type="email"
                required
                maxLength={254}
                readOnly={!!current}
                defaultValue={current?.email}
              />
            </label>
            <label>
              {role}
              <select name="role" defaultValue={current?.role ?? "requester"}>
                <Options values={roles} />
              </select>
            </label>
            <label>
              {current
                ? t("Reset password (optional)", "重設密碼（選填）")
                : password}
              <input
                type="password"
                name="password"
                minLength={12}
                maxLength={256}
                required={!current}
                autoComplete="new-password"
                placeholder={t("At least 12 characters", "至少 12 字元")}
              />
            </label>
            {current && (
              <>
                <label className="row">
                  <input
                    type="checkbox"
                    name="active"
                    defaultChecked={current.active}
                  />
                  {t("Active account", "啟用帳號")}
                </label>
                <small>
                  {t(
                    "Saving signs this user out on all devices.",
                    "儲存後，這位使用者的所有裝置都會登出。",
                  )}
                </small>
              </>
            )}
            <button type="submit" className="primary">
              {current ? save : t("Create user", "建立使用者")}
            </button>
          </Form>
        </Dialog>
      )}
    </>
  );
}

export function Administration() {
  const { value, notice } = useData<Settings>("admin");
  const [saved, set] = useState(false);
  return (
    <>
      <Heading title={t("Settings", "設定")} />
      {notice}
      {value && (
        <div className="split">
          <section className="panel pad stack">
            <h2>{t("SLA targets", "服務時限")}</h2>
            <p>
              {t(
                "Resolution time in hours by priority for new tickets.",
                "依新工單的優先度設定解決時限（小時）。",
              )}
            </p>
            <Form
              onSave={async (data) => {
                await api(
                  "admin/sla",
                  "PUT",
                  Object.fromEntries(
                    priorities.map((p) => [p, Number(data.get(p))]),
                  ),
                );
                set(true);
              }}
            >
              <div className="fields">
                {priorities.map((p) => (
                  <label key={p}>
                    {label(p)}
                    <input
                      name={p}
                      required
                      type="number"
                      min={1}
                      max={8760}
                      defaultValue={value.sla[p]}
                      onChange={() => set(false)}
                    />
                  </label>
                ))}
              </div>
              <div className="row">
                <button type="submit" className="primary">
                  {save}
                </button>
                {saved && <span role="status">{t("Saved", "已儲存")}</span>}
              </div>
            </Form>
          </section>
          <section className="panel">
            <div className="bar">
              <h2>{t("Integrations", "整合服務")}</h2>
            </div>
            <dl>
              <dt>{t("Email delivery", "郵件寄送")}</dt>
              <dd>
                <Badge value={value.smtp ? "Active" : "Disabled"} />
              </dd>
              <dt>{t("Undelivered messages", "未投遞訊息")}</dt>
              <dd>{value.failed}</dd>
            </dl>
            {value.integrations.length ? (
              value.integrations.map((i) => (
                <article className="entry" key={i.name}>
                  <strong>{i.name}</strong>
                  <p>
                    {i.state} · {i.message}
                  </p>
                  <small>{date(i.updated_at)}</small>
                </article>
              ))
            ) : (
              <Empty>{t("No sync reports yet.", "尚無同步報告。")}</Empty>
            )}
          </section>
        </div>
      )}
    </>
  );
}

export function Account({ user }: { user: User }) {
  const [saved, set] = useState(false);
  return (
    <>
      <Heading title={t("My account", "我的帳號")} />
      <section className="panel pad stack narrow">
        <h2>{user.name}</h2>
        <p>
          {user.email} · {label(user.role)}
        </p>
        <Form
          onSave={async (data, form) => {
            set(false);
            if (data.get("password") !== data.get("repeat"))
              throw new Error(t("Passwords do not match.", "密碼不一致。"));
            await api("password", "POST", {
              current: data.get("current"),
              password: data.get("password"),
            });
            form.reset();
            set(true);
          }}
        >
          <label>
            {t("Current password", "目前密碼")}
            <input
              required
              type="password"
              autoComplete="current-password"
              name="current"
            />
          </label>
          <label>
            {t("New password", "新密碼")}
            <input
              required
              type="password"
              autoComplete="new-password"
              minLength={12}
              maxLength={256}
              name="password"
              placeholder={t("At least 12 characters", "至少 12 字元")}
            />
          </label>
          <label>
            {t("Confirm password", "確認密碼")}
            <input
              required
              type="password"
              autoComplete="new-password"
              name="repeat"
            />
          </label>
          <div className="row">
            <button type="submit" className="primary">
              {t("Change password", "變更密碼")}
            </button>
            {saved && (
              <span role="status">
                {t("Password changed.", "密碼已變更。")}
              </span>
            )}
          </div>
        </Form>
      </section>
    </>
  );
}
