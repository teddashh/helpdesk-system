import { Feedback } from "./portalFeedback.js";
import { Directory } from "./portalDirectory.js";
import { Equipment, Requests, Receipts } from "./portalEquipment.js";
import { Catalog } from "./portalCatalog.js";
import { useState, useContext } from "react";
import { ShieldCheck, BookOpen, Ticket, Monitor } from "lucide-react";
import {
  api,
  Form,
  Heading,
  Pager,
  SearchBox,
  Session,
  t,
  useData,
} from "./ui.js";
import "./portal.css";

const privileges = {
  catalog: t("Manage catalog", "管理服務目錄"),
  approval: t("Approve equipment", "審批設備"),
  directory: t("Manage directory", "管理組織"),
  knowledge: t("Edit articles", "編輯知識庫"),
  feedback: t("Review feedback", "檢視意見"),
};
type Grants = Record<keyof typeof privileges, boolean>;
const keys = Object.keys(privileges) as (keyof Grants)[];
interface PermissionRow {
  id: number;
  name: string;
  email: string;
  version: number;
  grants: Grants;
}
function Permission({ agent }: { agent: PermissionRow }) {
  const [saved, set] = useState(false);
  return (
    <Form
      className="portal-matrix entry"
      onSave={async (data) => {
        await api("portal/permissions/" + agent.id, "PUT", {
          version: agent.version,
          grants: Object.fromEntries(keys.map((k) => [k, data.has(k)])),
        });
        set(true);
      }}
    >
      <div>
        <strong>{agent.name}</strong>
        <small>{agent.email}</small>
      </div>
      {keys.map((key) => (
        <label className="row" key={key}>
          <input
            type="checkbox"
            name={key}
            onChange={() => set(false)}
            defaultChecked={agent.grants[key]}
          />
          {privileges[key]}
        </label>
      ))}
      <button>{saved ? t("Saved", "已儲存") : t("Save", "儲存")}</button>
    </Form>
  );
}
function Permissions() {
  const [query, set] = useState("");
  const { value, notice } = useData<PermissionRow[]>("portal/permissions");
  return (
    <section className="panel">
      <div className="bar">
        <h2>
          <ShieldCheck /> {t("Agent permissions", "客服人員權限")}
        </h2>
        <SearchBox
          value={query}
          change={set}
          hint={t("Find an agent", "搜尋客服人員")}
        />
      </div>
      <p className="pad">
        {t(
          "Administrators have all portal permissions. Employees can only submit and track their own requests. Save each agent separately.",
          "管理員擁有全部入口權限。員工僅能提出及追蹤自己的申請。請分別儲存每位客服人員的設定。",
        )}
      </p>
      {notice}
      {value && (
        <Pager
          key={query}
          items={value.filter((x) =>
            (x.name + " " + x.email)
              .toLowerCase()
              .includes(query.toLowerCase()),
          )}
          render={(rows) =>
            rows.map((agent) => (
              <Permission key={agent.id + "-" + agent.version} agent={agent} />
            ))
          }
        />
      )}
    </section>
  );
}
export function Portal() {
  const user = useContext(Session);
  const { value, notice } = useData<Grants>("portal/access");
  const tab = location.hash.split("/")[1] || "catalog";
  const links = [
    ["catalog", t("Services", "服務目錄"), true],
    ["equipment", t("Equipment", "設備申請"), true],
    ["requests", t("Requests", "申請紀錄"), true],
    ["receipts", t("Receipts", "設備簽收"), true],
    ["organization", t("Organization", "組織"), value?.directory],
    ["feedback", t("Feedback", "滿意度"), true],
    ["permissions", t("Permissions", "權限"), user?.role === "admin"],
  ] as const;
  return (
    <div className="stack">
      <Heading title={t("Service portal", "服務入口")}>
        <a className="button primary" href="#tickets/new">
          <Ticket />
          {t("Report a problem", "回報問題")}
        </a>
      </Heading>
      {notice}
      {value && (
        <>
          <div className="portal-tabs">
            {links
              .filter((row) => row[2])
              .map(([key, title]) => (
                <a
                  key={key}
                  href={"#portal/" + key}
                  aria-current={tab === key ? "page" : undefined}
                >
                  {title}
                </a>
              ))}
          </div>
          {tab === "permissions" && user?.role === "admin" ? (
            <Permissions />
          ) : tab === "feedback" ? (
            <Feedback manage={value.feedback} />
          ) : tab === "organization" && value.directory ? (
            <Directory />
          ) : tab === "equipment" ? (
            <Equipment manage={value.catalog} />
          ) : tab === "requests" ? (
            <Requests review={value.approval} />
          ) : tab === "receipts" ? (
            <Receipts />
          ) : (
            <>
              <div className="portal-actions">
                <a className="button" href="#tickets">
                  <Ticket /> {t("Track tickets", "追蹤工單")}
                </a>
                <a className="button" href="#assets">
                  <Monitor /> {t("Equipment", "設備")}
                </a>
                <a className="button" href="#articles">
                  <BookOpen /> {t("Knowledge base", "知識庫")}
                </a>
              </div>
              <Catalog manage={value.catalog} />
            </>
          )}
        </>
      )}
    </div>
  );
}
