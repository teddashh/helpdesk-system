import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  ChevronsUpDown,
  Copy,
  Layers,
  ListChecks,
  Plus,
  Settings2,
  Users,
} from "lucide-react";
import type { ServiceDesk, SessionUser, User } from "./models.js";
import { roles } from "./models.js";
import { deskId, deskLink } from "./scope.js";
import {
  api,
  chinese,
  Dialog,
  Form,
  label,
  Options,
  Pager,
  SearchBox,
  t,
  text,
  useData,
} from "./ui.js";

interface Workspace extends ServiceDesk {
  canOpen: boolean;
  canInitialize: boolean;
  publicPortal: boolean;
}
type Template = Pick<
  ServiceDesk,
  "name" | "prefix" | "inventory" | "knowledge" | "categories"
> & {
  forms: {
    name: string;
    description: string;
    fields: {
      title: string;
      kind: string;
      required: boolean;
      choices: string[];
    }[];
  }[];
};
type Directory = { desks: Workspace[]; templates: Record<string, Template> };
type Member = Pick<User, "id" | "name" | "role" | "email" | "active">;
const manage = t("Manage workspaces", "管理工作區");
const add = t("New workspace", "新增工作區");
const open = t("Open workspace", "開啟工作區");
const locale = chinese ? "zh-TW" : "en";
const base = "settings/desks";

function Picker({ user, close }: { user: SessionUser; close: () => void }) {
  const { value, notice } = useData<Directory>("desks?locale=" + locale);
  const [query, search] = useState("");
  const available = value?.desks.filter((d) => d.canOpen);
  const matched = available?.filter((d) =>
    (d.name + " " + d.prefix)
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  return (
    <Dialog title={t("Switch workspace", "切換工作區")} close={close}>
      <div className="space-picker">
        {notice}
        {available && available.length > 6 && (
          <SearchBox
            hint={t("Find a workspace", "搜尋工作區")}
            value={query}
            change={search}
          />
        )}
        {matched?.map((d) => (
          <a
            className="space-choice"
            key={d.id}
            aria-current={d.id === deskId ? "true" : undefined}
            href={deskLink("", d.id)}
            onClick={d.id === deskId ? close : undefined}
          >
            <span className="space-code">{d.prefix}</span>
            <strong>{d.name}</strong>
            {d.id === deskId && <Check />}
          </a>
        ))}
        {matched?.length === 0 && (
          <p>{t("No matching workspaces", "找不到符合的工作區")}</p>
        )}
        {user.manage && (
          <div className="bar space-actions">
            <a href={deskLink(base, 1)}>
              <Settings2 /> {manage}
            </a>
            <a className="button primary" href={deskLink(base + "/new", 1)}>
              <Plus />
              {add}
            </a>
          </div>
        )}
      </div>
    </Dialog>
  );
}

export function DeskSwitcher({ user }: { user: SessionUser }) {
  const [shown, show] = useState(false);
  useEffect(() => {
    if (!shown) return;
    const close = () => show(false);
    window.addEventListener("hashchange", close);
    return () => window.removeEventListener("hashchange", close);
  }, [shown]);
  return (
    <>
      <button
        className="space-switch"
        aria-expanded={shown}
        aria-haspopup="dialog"
        aria-label={t("Switch workspace", "切換工作區")}
        onClick={() => show(true)}
      >
        <Layers />
        <span>
          <small>{t("Workspace", "工作區")}</small>
          <strong title={user.desk.name}>{user.desk.name}</strong>
        </span>
        <ChevronsUpDown />
      </button>
      {shown &&
        createPortal(
          <Picker user={user} close={() => show(false)} />,
          document.body,
        )}
    </>
  );
}

function ShareLink({ desk }: { desk: Workspace }) {
  const [copied, set] = useState(false);
  const link = deskLink("portal", desk.id);
  return (
    <div className="stack">
      <h2>{t("Share the service portal", "分享服務入口")}</h2>
      <p>
        {t(
          "Members use this link to submit a request. Sharing the link does not grant access.",
          "成員可以用此連結提出申請。分享連結不會授予存取權。",
        )}
      </p>
      <label>
        {t("Portal URL", "入口網址")}
        <input
          readOnly
          value={link}
          onFocus={(e) => e.currentTarget.select()}
        />
      </label>
      <Form
        className="row"
        onSave={async () => {
          try {
            await navigator.clipboard.writeText(link);
            set(true);
          } catch {
            throw Error(
              t(
                "Select and copy the portal URL above.",
                "請選取並複製上方的入口網址。",
              ),
            );
          }
        }}
      >
        <button>
          <Copy />
          {copied ? t("Copied", "已複製") : t("Copy link", "複製連結")}
        </button>
      </Form>
      {desk.template === "support" && desk.id > 1 && (
        <>
          <h2>{t("External customers", "外部客戶")}</h2>
          {desk.publicPortal ? (
            <a href={"/?support=" + desk.id}>
              {location.origin + "/?support=" + desk.id} <ArrowUpRight />
            </a>
          ) : (
            <p>
              {t(
                "Off. Configure the workspace mailbox, SMTP and PUBLIC_URL. Add this ID to PUBLIC_SUPPORT_DESKS",
                "尚未啟用。設定工作區信箱、SMTP 及 PUBLIC_URL，並將此編號加入 PUBLIC_SUPPORT_DESKS",
              )}{" "}
              <code>{desk.id}</code>
            </p>
          )}
        </>
      )}
    </div>
  );
}

function DirectoryRows({ directory }: { directory: Directory }) {
  return (
    <section className="panel">
      <div className="bar">
        <div>
          <h2>{manage}</h2>
          <p>
            {t(
              "Each workspace has its own members, forms, tickets and service targets.",
              "每個工作區有各自的成員、表單、工單與服務時限。",
            )}
          </p>
        </div>
        <a className="button primary" href={"#" + base + "/new"}>
          <Plus />
          {add}
        </a>
      </div>
      {directory.desks.map((d) => (
        <div className="space-entry" key={d.id}>
          <span className="space-code">{d.prefix}</span>
          <div>
            <a href={"#" + base + "/" + d.id}>{d.name}</a>
            <small>
              {[
                d.id === 1
                  ? t("Primary", "主要工作區")
                  : directory.templates[d.template]?.name,
                d.inventory && t("Inventory", "資產管理"),
                d.knowledge && t("Knowledge base", "知識庫"),
              ]
                .filter(Boolean)
                .join(" · ")}
            </small>
          </div>
          <div className="row">
            <a href={"#" + base + "/" + d.id} className="button">
              <Settings2 />
              {t("Configure", "設定工作區")}
            </a>
            {d.canOpen ? (
              <a href={deskLink("", d.id)} className="button">
                {open}
                <ArrowUpRight />
              </a>
            ) : (
              <small>{t("Membership required", "需加入工作區")}</small>
            )}
          </div>
        </div>
      ))}
    </section>
  );
}

function Preview({ template }: { template: Template }) {
  return (
    <section className="panel space-preview">
      <div className="bar">
        <h2>
          <ListChecks /> {t("Service forms", "服務表單")} ·{" "}
          {template.forms.length}
        </h2>
      </div>
      <div className="stack pad">
        <p>
          {template.forms.length
            ? t(
                "The service portal starts with these editable forms.",
                "服務入口將包含以下可編輯的表單。",
              )
            : t(
                "Build your first form in the service portal after creating the workspace.",
                "建立工作區後，可在服務入口建立第一份表單。",
              )}
        </p>
        {template.forms.map((form, index) => (
          <details open={index === 0} key={form.name}>
            <summary>{form.name}</summary>
            <p>{form.description}</p>
            <ul>
              {form.fields.map((f) => (
                <li key={f.title}>
                  {f.title}
                  {f.required && " *"}
                  {f.choices.length > 0 && (
                    <small>{f.choices.join(" · ")}</small>
                  )}
                </li>
              ))}
            </ul>
          </details>
        ))}
        {template.forms.length > 0 && (
          <small>{t("* Required field", "* 必填欄位")}</small>
        )}
      </div>
    </section>
  );
}

function nextPrefix(template: Template, desks: Workspace[]) {
  const used = new Set(desks.map((d) => d.prefix));
  let prefix = template.prefix;
  for (let i = 2; used.has(prefix); i++) {
    const suffix = String(i);
    prefix = template.prefix.slice(0, 10 - suffix.length) + suffix;
  }
  return prefix;
}

function WorkspaceForm({
  directory,
  desk,
}: {
  directory: Directory;
  desk?: Workspace;
}) {
  const [key, pick] = useState(desk?.template ?? "facilities");
  const [saved, set] = useState("");
  const [initial, reset] = useState<ServiceDesk | undefined>(desk);
  const template = directory.templates[key];
  const [apply, setApply] = useState(false);
  const initialize = !!desk?.canInitialize && apply;
  const defaults = initialize ? template : (desk ?? template);
  const primary = desk?.id === 1;
  return (
    <div className="space-columns">
      <section className="panel">
        <div className="bar">
          <h2>{desk ? t("Workspace settings", "工作區設定") : add}</h2>
        </div>
        <div className="pad stack">
          {desk?.canInitialize && (
            <label className="row">
              <input
                type="checkbox"
                checked={apply}
                onChange={(e) => setApply(e.target.checked)}
              />
              {t(
                "Start with a template and publish its forms",
                "使用範本並發布服務表單",
              )}
            </label>
          )}
          {(!desk || initialize) && (
            <label>
              {t("Template", "範本")}
              <select value={key} onChange={(e) => pick(e.target.value)}>
                {Object.entries(directory.templates).map(([k, t]) => (
                  <option key={k} value={k}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <Form
            key={key + String(initialize)}
            onSave={async (data) => {
              const details = {
                name: text(data, "name"),
                prefix: text(data, "prefix").toUpperCase(),
                mail: primary ? desk.mail : text(data, "mail") || null,
                inventory: data.has("inventory"),
                knowledge: data.has("knowledge"),
                categories: text(data, "categories")
                  .split("\n")
                  .map((c) => c.trim())
                  .filter(Boolean),
              };
              if (desk && initial) {
                // Membership changes also advance the workspace version.
                const unchanged =
                  initial.name === desk.name &&
                  initial.prefix === desk.prefix &&
                  initial.mail === desk.mail &&
                  initial.knowledge === desk.knowledge &&
                  initial.inventory === desk.inventory &&
                  JSON.stringify(initial.categories) ===
                    JSON.stringify(desk.categories);
                const updated = await api<ServiceDesk>(
                  "desks/" + desk.id + (initialize ? "/initialize" : ""),
                  "PUT",
                  {
                    ...details,
                    ...(initialize ? { template: key, locale } : {}),
                    version: unchanged ? desk.version : initial.version,
                  },
                );
                reset(updated);
                if (primary) {
                  location.reload();
                  return;
                }
                set(t("Workspace saved", "已儲存工作區設定"));
              } else {
                const result = await api<ServiceDesk>("desks", "POST", {
                  ...details,
                  template: key,
                  locale,
                });
                location.hash = base + "/" + result.id;
              }
            }}
          >
            <div className="space-fields" onChange={() => set("")}>
              <label>
                {t("Workspace name", "工作區名稱")}
                <input
                  name="name"
                  required
                  maxLength={80}
                  defaultValue={defaults.name}
                />
              </label>
              <label>
                {t("Ticket prefix", "工單前綴")}
                <input
                  name="prefix"
                  required
                  minLength={2}
                  maxLength={10}
                  pattern="[A-Za-z][A-Za-z0-9]{1,9}"
                  defaultValue={
                    initialize
                      ? nextPrefix(
                          template,
                          directory.desks.filter((d) => d.id !== 1),
                        )
                      : (desk?.prefix ?? nextPrefix(template, directory.desks))
                  }
                />
              </label>
            </div>
            <label>
              {t("Categories", "分類")}
              <textarea
                name="categories"
                defaultValue={defaults.categories.join("\n")}
                rows={3}
                onChange={() => set("")}
              />
              <small>
                {t("Enter one suggestion per line.", "每行輸入一個建議分類。")}
              </small>
            </label>
            <label>
              {t("Inbound address", "收件信箱")}
              <input
                name="mail"
                type="email"
                maxLength={254}
                readOnly={primary}
                defaultValue={desk?.mail ?? ""}
                onChange={() => set("")}
              />
              <small>
                {primary
                  ? t(
                      "The primary address is configured on the server.",
                      "主要收件信箱在伺服器設定。",
                    )
                  : t(
                      "Optional. Use a unique address on the trusted mail relay.",
                      "選填。請使用受信任郵件轉送器上的獨立收件信箱。",
                    )}
              </small>
            </label>
            <div className="stack space-modules" onChange={() => set("")}>
              <label className="row">
                <input
                  type="checkbox"
                  name="inventory"
                  defaultChecked={defaults.inventory}
                />
                {t("Inventory", "資產管理")}
              </label>
              <label className="row">
                <input
                  type="checkbox"
                  name="knowledge"
                  defaultChecked={defaults.knowledge}
                />
                {t("Knowledge base", "知識庫")}
              </label>
            </div>
            <div className="row">
              <button type="submit" className="primary">
                {initialize
                  ? t("Apply template", "套用範本")
                  : desk
                    ? t("Save changes", "儲存變更")
                    : t("Create workspace", "建立工作區")}
              </button>
              {saved && <span role="status">{saved}</span>}
            </div>
          </Form>
        </div>
      </section>
      {desk && !initialize ? (
        <section className="panel pad stack">
          <ShareLink desk={desk} />
          {desk.canOpen && (
            <a href={deskLink("portal", desk.id)}>
              {t("Go to service forms", "前往服務表單")} <ArrowUpRight />
            </a>
          )}
        </section>
      ) : (
        <Preview key={key} template={template} />
      )}
    </div>
  );
}

function Access({ desk }: { desk: Workspace }) {
  const path = "desks/" + desk.id + "/members";
  const { value, notice } = useData<Member[]>(path);
  const [query, search] = useState("");
  const [change, edit] = useState<{ member: Member; version: number }>();
  const [saved, set] = useState("");
  const grant = t("Grant access", "授予權限");
  const members = value?.filter((m) =>
    (m.name + " " + m.email).toLowerCase().includes(query.trim().toLowerCase()),
  );
  async function apply(email: string, role: string | null, version: number) {
    await api(path, "PUT", { email, role, version });
    set(
      email + " · " + (role ? label(role) : t("Access removed", "已撤銷權限")),
    );
    edit(undefined);
  }
  return (
    <section className="panel">
      <div className="bar">
        <h2>
          <Users /> {t("Members", "成員")} · {value?.length ?? "…"}
        </h2>
        <SearchBox
          hint={t("Find a member", "尋找成員")}
          value={query}
          change={search}
        />
      </div>
      <div className="pad stack">
        <p>
          {t(
            "Requesters see their own tickets. Agents and administrators see every ticket in this workspace. Administrators can also change its service policies.",
            "申請人只能查看自己的工單。客服人員與管理員能查看此工作區的所有工單，管理員還能調整服務政策。",
          )}
        </p>
        <Form
          className="row space-grant"
          onSave={async (data, form) => {
            const email = text(data, "email").toLowerCase();
            if (value?.some((m) => m.email.toLowerCase() === email))
              throw new Error(
                t(
                  "This account is already a member. Edit its role below.",
                  "此帳號已是成員。請在下方變更角色。",
                ),
              );
            await apply(email, text(data, "role"), desk.version);
            form.reset();
          }}
        >
          <label>
            {t("Account email", "帳號信箱")}
            <input
              required
              type="email"
              name="email"
              maxLength={254}
              autoComplete="off"
            />
          </label>
          <label>
            {t("Workspace role", "工作區角色")}
            <select name="role">
              <Options values={roles} />
            </select>
          </label>
          <button type="submit" disabled={!value}>
            <Plus />
            {grant}
          </button>
        </Form>
        <small>
          {t(
            "Use an existing account or create one in",
            "請使用現有帳號，或先到此處建立帳號",
          )}{" "}
          <a href="#people">{t("People", "人員")}</a>
        </small>
        {saved && <span role="status">{saved}</span>}
        {notice}
      </div>
      {members && (
        <Pager
          key={query}
          items={members}
          render={(rows) =>
            rows.map((m) => (
              <div className="list-item space-person" key={m.id}>
                <div>
                  <strong>{m.name}</strong>
                  <small>{m.email}</small>
                </div>
                <span>
                  {label(m.role)}
                  {!m.active && " · " + t("Disabled", "已停用")}
                </span>
                <button
                  onClick={() => edit({ member: m, version: desk.version })}
                >
                  {t("Edit access", "變更權限")}
                </button>
              </div>
            ))
          }
        />
      )}
      {change && (
        <Dialog
          title={t("Edit access", "變更權限")}
          close={() => edit(undefined)}
        >
          <Form
            className="stack pad"
            onSave={async (d) =>
              apply(
                change.member.email,
                text(d, "role") || null,
                change.version,
              )
            }
          >
            <strong>
              {change.member.name} · {change.member.email}
            </strong>
            <label>
              {t("Workspace role", "工作區角色")}
              <select name="role" defaultValue={change.member.role}>
                <Options values={roles} />
                <option value="">{t("Remove access", "撤銷權限")}</option>
              </select>
            </label>
            <p>
              {t(
                "Removing access preserves existing tickets and the person's account.",
                "撤銷權限會保留原有工單與個人帳號。",
              )}
            </p>
            <button type="submit" className="primary">
              {t("Save access", "儲存權限")}
            </button>
          </Form>
        </Dialog>
      )}
    </section>
  );
}

export function DeskSettings({ target }: { target?: string }) {
  const { value, notice } = useData<Directory>("desks?locale=" + locale);
  if (!value) return notice;
  if (!target)
    return (
      <>
        {notice}
        <DirectoryRows directory={value} />
      </>
    );
  const desk = value.desks.find((d) => String(d.id) === target);
  const back = (
    <a href={"#" + base}>
      <ArrowLeft /> {manage}
    </a>
  );
  if (!desk && target !== "new")
    return (
      <>
        {back}
        {notice}
        <p role="alert">{t("Workspace unavailable.", "工作區無法使用。")}</p>
      </>
    );
  return (
    <>
      {notice}
      <div className="bar">
        {back}
        {desk?.canOpen && (
          <a className="button primary" href={deskLink("", desk.id)}>
            {open}
            <ArrowUpRight />
          </a>
        )}
      </div>
      <WorkspaceForm
        key={"workspace-" + target}
        directory={value}
        desk={desk}
      />
      {desk && desk.id !== 1 && <Access key={desk.id} desk={desk} />}
      {desk?.id === 1 && (
        <p>
          {t(
            "The primary workspace uses account roles from",
            "主要工作區使用此處設定的帳號角色",
          )}{" "}
          <a href="#people">{t("People", "人員")}</a>
        </p>
      )}
    </>
  );
}
