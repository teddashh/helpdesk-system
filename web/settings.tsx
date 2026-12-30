import { Permissions } from "./portal.js";
import { Directory } from "./portalDirectory.js";
import { Assistant, AssistantStatus } from "./assistant.js";
import { deskId, inventoryEnabled, knowledgeEnabled } from "./scope.js";
import { DeskSettings } from "./desks.js";
import { Controls } from "./controls.js";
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

const stages = {
  draft: t("Draft", "草稿"),
  published: t("Published", "已發布"),
  archived: t("Archived", "已封存"),
};
type Knowledge = Article & {
  external: boolean;
  stage: keyof typeof stages;
  category: string;
  version: number;
  updated_at: string | null;
  votes: number;
  positive: number;
  helpful: boolean | null;
};
type Revision = Pick<
  Knowledge,
  | "title"
  | "body"
  | "stage"
  | "internal"
  | "version"
  | "category"
  | "created_at"
> & { author: string | null };
const restore = t("Restore as draft", "還原為草稿");
const history = t("Revisions", "版本紀錄");
function Versions({
  article,
  close,
  load,
}: {
  article: Knowledge;
  close: () => void;
  load: (version: Knowledge) => void;
}) {
  const { value, notice } = useData<Revision[]>(
    "articles/" + article.id + "/revisions",
  );
  return (
    <Dialog title={history + " · " + article.title} close={close}>
      {notice}
      {value?.map((row) => (
        <details
          key={row.version}
          className="entry"
          open={row.version === article.version}
        >
          <summary>
            v{row.version} · {row.title} · {stages[row.stage]}
          </summary>
          <small>
            {row.author} · {date(row.created_at)} · {row.category}
          </small>
          <p className="prose">{row.body}</p>
          {row.version < article.version && (
            <button
              onClick={() =>
                load({
                  ...article,
                  ...row,
                  version: article.version,
                  stage: "draft",
                  external: false,
                })
              }
            >
              {restore}
            </button>
          )}
        </details>
      ))}
    </Dialog>
  );
}
function Citation({
  row,
  params,
}: {
  row: Knowledge;
  params: URLSearchParams;
}) {
  const start = Number(params.get("start")),
    end = Number(params.get("end"));
  if (!params.has("v")) return row.body;
  if (Number(params.get("v")) !== row.version)
    return (
      <>
        <strong>
          {t(
            "This guide has changed since the answer. Review the latest instructions.",
            "文章已更新，請核對最新指示。",
          )}
        </strong>
        <br />
        {row.body}
      </>
    );
  if (
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    end > row.body.length ||
    end <= start
  )
    return row.body;
  return (
    <>
      {row.body.slice(0, start)}
      <mark
        ref={(element) => {
          element?.scrollIntoView({ block: "center" });
        }}
      >
        {row.body.slice(start, end)}
      </mark>
      {row.body.slice(end)}
    </>
  );
}
export function Articles({
  id,
  params,
}: {
  id?: string;
  params: URLSearchParams;
}) {
  const user = useContext(Session);
  const canShare =
    user?.role === "admin" && deskId > 1 && user.desk.template === "support";
  const staff = useStaff();
  const { value: access } = useData<{ knowledge: boolean }>("portal/access");
  const editable = staff && access?.knowledge;
  const { value, notice } = useData<Knowledge[]>(
    editable ? "articles?manage=1" : "articles",
  );
  const [query, search] = useState("");
  const [category, filter] = useState("");
  const [stage, select] = useState("");
  const [versions, inspect] = useState<Knowledge | null>(null);
  const [editing, open] = useState<Knowledge | "new" | null>(null);
  const [deleting, discard] = useState<Knowledge | null>(null);
  const categories = Array.from(new Set(value?.map((r) => r.category)));
  const records = value?.filter(
    (row) =>
      (!id || String(row.id) === id) &&
      (!category || row.category === category) &&
      (!stage || row.stage === stage) &&
      [row.title, row.body, row.category]
        .join(" ")
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  const current = editing === "new" ? null : editing;
  const create = t("New article", "新增文章");
  const stageOptions = Object.entries(stages).map(([k, v]) => (
    <option value={k} key={k}>
      {v}
    </option>
  ));
  return (
    <>
      {id && <a href="#articles">{t("All articles", "所有文章")}</a>}
      <Heading title={t("Knowledge base", "知識庫")}>
        {editable && (
          <button className="primary" onClick={() => open("new")}>
            <Plus />
            {create}
          </button>
        )}
      </Heading>
      <Assistant />
      <section className="panel">
        <div className="toolbar">
          <SearchBox
            hint={t("Search articles", "搜尋文章")}
            value={query}
            change={search}
          />
          <select
            aria-label={t("Category", "分類")}
            value={category}
            onChange={(e) => filter(e.target.value)}
          >
            <option value="">{t("All categories", "所有分類")}</option>
            {categories.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
          {editable && (
            <select
              aria-label={t("Publication", "發布狀態")}
              value={stage}
              onChange={(e) => select(e.target.value)}
            >
              <option value="">{t("All stages", "所有狀態")}</option>
              {stageOptions}
            </select>
          )}
        </div>
        {notice}
        {records && (
          <Pager
            key={JSON.stringify([query, category, stage])}
            items={records}
            render={(rows) =>
              rows.map((row) => (
                <details
                  className="entry"
                  key={row.id}
                  open={!!id || undefined}
                >
                  <summary>
                    {row.title}{" "}
                    <small>
                      {row.category} · {editable && stages[row.stage]}{" "}
                      {editable &&
                        row.external &&
                        t(" · Shared with customers", " · 已開放給客戶")}
                      {row.internal && (
                        <>
                          <LockKeyhole /> {t("Staff only", "僅限客服人員")}
                        </>
                      )}
                    </small>
                  </summary>
                  <p className="prose">
                    {id ? <Citation row={row} params={params} /> : row.body}
                  </p>
                  <div className="bar">
                    <small>
                      {date(row.updated_at ?? row.created_at)} · v{row.version}
                    </small>
                    {editable && (
                      <div className="row">
                        <button onClick={() => inspect(row)}>{history}</button>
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
                  {row.stage === "published" && (
                    <div className="row">
                      <small>
                        {t("Helpful?", "對您有幫助嗎？")} ({row.positive}/
                        {row.votes})
                      </small>
                      {[true, false].map((helpful) => (
                        <Form
                          className="row"
                          key={String(helpful)}
                          onSave={async () => {
                            await api("articles/" + row.id + "/vote", "PUT", {
                              helpful,
                            });
                          }}
                        >
                          <button aria-pressed={row.helpful === helpful}>
                            {helpful ? t("Yes", "有") : t("No", "沒有")}
                          </button>
                        </Form>
                      ))}
                    </div>
                  )}
                </details>
              ))
            }
          />
        )}
      </section>
      {versions && editable && (
        <Versions
          article={versions}
          close={() => inspect(null)}
          load={(item) => {
            inspect(null);
            open(item);
          }}
        />
      )}
      {editing && editable && (
        <Dialog title={current ? edit : create} close={() => open(null)}>
          <Form
            onSave={async (d) => {
              await api(
                current ? "articles/" + current.id : "articles",
                current ? "PUT" : "POST",
                {
                  title: text(d, "title"),
                  body: text(d, "body"),
                  internal: d.has("internal"),
                  external:
                    d.has("external") &&
                    !d.has("internal") &&
                    text(d, "stage") === "published",
                  version: current?.version,
                  category: text(d, "category"),
                  stage: text(d, "stage"),
                },
              );
              select("");
              filter("");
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
            <div className="fields">
              <label>
                {t("Category", "分類")}
                <input
                  name="category"
                  list="articleCategories"
                  required
                  maxLength={100}
                  defaultValue={current?.category ?? t("General", "一般")}
                />
                <datalist id="articleCategories">
                  {categories.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </datalist>
              </label>
              <label>
                {t("Publication stage", "發布狀態")}
                <select name="stage" defaultValue={current?.stage ?? "draft"}>
                  {stageOptions}
                </select>
              </label>
            </div>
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
            {canShare && (
              <label className="row">
                <input type="checkbox" name="external" />
                {t(
                  "Share this published revision with verified customers",
                  "將這個已發布版本分享給已驗證客戶",
                )}
              </label>
            )}
            {current?.external && (
              <small>
                {t(
                  "Saving removes customer access unless an administrator explicitly shares the new public revision.",
                  "儲存後將停止對外分享，除非管理員重新勾選分享公開版本。",
                )}
              </small>
            )}
            <button type="submit" className="primary">
              {save}
            </button>
          </Form>
        </Dialog>
      )}
      {deleting && editable && (
        <Dialog
          title={t("Delete all article versions?", "刪除文章所有版本？")}
          close={() => discard(null)}
        >
          <Form
            onSave={async () => {
              await api(
                "articles/" + deleting.id + "?version=" + deleting.version,
                "DELETE",
              );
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

export function People({ person }: { person?: string }) {
  const user = useContext(Session);
  const admin = user?.role === "admin" && deskId === 1;
  const { value, notice } = useData<User[]>("users");
  const [query, search] = useState("");
  const [editing, open] = useState<User | "new" | null>(null);
  const [linking, link] = useState<User>();
  const linkTitle = t("Link Microsoft SSO", "綁定 Microsoft SSO");
  const records = value?.filter(
    (row) =>
      (!person || String(row.id) === person) &&
      [
        row.name,
        row.email,
        label(row.role),
        ...Object.values(row.inventory_profile ?? {}),
      ]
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
          {person && <a href="#people">{t("All people", "所有人員")} ×</a>}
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
                      <th>{t("Workplace", "工作單位")}</th>
                      {inventoryEnabled() && (
                        <th>{t("Assets / seats", "資產 / 授權席位")}</th>
                      )}
                      <th>{role}</th>
                      <th>{t("Status", "狀態")}</th>
                      {admin && <th />}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr key={row.id}>
                        <td>
                          {row.name}
                          <br />
                          <small>
                            {[
                              row.inventory_profile?.username,
                              row.inventory_profile?.employee,
                              row.inventory_profile?.title,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </small>
                        </td>
                        <td>
                          {row.email}{" "}
                          {row.sso && (
                            <span className="badge">Microsoft SSO</span>
                          )}
                        </td>
                        <td>
                          {[
                            row.inventory_profile?.company,
                            row.inventory_profile?.department,
                            row.inventory_profile?.location,
                          ]
                            .filter(Boolean)
                            .join(" · ") || "—"}
                        </td>
                        {inventoryEnabled() && (
                          <td>
                            <a href={"#assets?kind=Hardware&owner=" + row.id}>
                              {row.hardware} {t("assets", "資產")}
                            </a>{" "}
                            /{" "}
                            <a href={"#assets?kind=License&owner=" + row.id}>
                              {row.licenses} {t("seats", "席位")}
                            </a>
                          </td>
                        )}
                        <td>{label(row.role)}</td>
                        <td>
                          <Badge value={row.active ? "Active" : "Disabled"} />
                          {row.inventory_person && !row.active && (
                            <small> · {t("Custodian", "保管人")}</small>
                          )}
                        </td>
                        {admin && (
                          <td>
                            <button onClick={() => open(row)}>
                              <Pencil />
                              {edit}
                            </button>
                            {row.can_link && (
                              <button onClick={() => link(row)}>
                                {linkTitle}
                              </button>
                            )}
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
      {linking && (
        <Dialog title={linkTitle} close={() => link(undefined)}>
          <Form
            onSave={async (data) => {
              await api("users/" + linking.id + "/entra", "POST", {
                email: text(data, "email"),
                objectId: text(data, "objectId"),
                version: linking.version,
              });
              link(undefined);
            }}
          >
            <strong>
              {linking.name} · {linking.email}
            </strong>
            <p>
              {t(
                "Verify this employee in Microsoft Entra before linking. The selected identity will gain access to this person's tickets and assets.",
                "請先在 Microsoft Entra 核對員工身分。綁定後，該身分可以存取這位員工的工單與資產。",
              )}
            </p>
            <label>
              {t("Entra user object ID", "Entra 使用者物件識別碼")}
              <input
                required
                name="objectId"
                autoComplete="off"
                pattern="[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}"
              />
            </label>
            <label>
              {t("Retype the requester email", "重新輸入申請人的電子郵件")}
              <input required type="email" name="email" autoComplete="off" />
            </label>
            <button className="primary" type="submit">
              {linkTitle}
            </button>
          </Form>
        </Dialog>
      )}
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
            {current?.sso ? (
              <MicrosoftAccount />
            ) : (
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
            )}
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

export function Administration({
  tab,
  target,
}: {
  tab?: string;
  target?: string;
}) {
  const manager = useContext(Session)?.manage;
  const primary = deskId === 1;
  const links = [
    ...(primary ? [["delivery", t("Delivery & sync", "投遞與同步")]] : []),
    ...(manager && primary ? [["desks", t("Workspaces", "工作區")]] : []),
    ["sla", t("SLA targets", "服務時限")],
    ...(knowledgeEnabled()
      ? [["assistant", t("Knowledge & AI", "知識庫與 AI")]]
      : []),
    ["permissions", t("Agent permissions", "客服權限")],
    ["organization", t("Organization", "組織")],
  ];
  const active = links.some(([key]) => key === tab) ? tab : links[0][0];
  return (
    <>
      <Heading title={t("Settings", "設定")} />
      <div className="section-links">
        {links.map(([key, title]) => (
          <a
            key={key}
            href={"#settings/" + key}
            aria-current={active === key ? "page" : undefined}
          >
            {title}
          </a>
        ))}
      </div>
      {active === "desks" ? (
        <DeskSettings target={target} />
      ) : active === "organization" ? (
        <Directory />
      ) : active === "permissions" ? (
        <Permissions />
      ) : active === "assistant" ? (
        <AssistantStatus />
      ) : (
        <ServiceSettings sla={active === "sla"} />
      )}
    </>
  );
}
function ServiceSettings({ sla }: { sla: boolean }) {
  const { value, notice } = useData<Settings>("admin");
  const [saved, set] = useState(false);
  return (
    <>
      {notice}
      {value &&
        (sla ? (
          <section className="panel pad stack narrow">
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
            <a href="#policy/calendar">
              {t("Edit service hours and holidays", "編輯上班時段及假日")} →
            </a>
          </section>
        ) : (
          <Controls integrations={value.integrations} />
        ))}
    </>
  );
}

function MicrosoftAccount() {
  return (
    <p>
      {t(
        "Microsoft Entra manages sign-in and password changes for this account.",
        "這個帳號由 Microsoft Entra 管理登入與密碼變更。",
      )}
    </p>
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
        {user.sso ? (
          <MicrosoftAccount />
        ) : (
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
        )}
      </section>
    </>
  );
}
