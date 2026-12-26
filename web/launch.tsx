import { inventoryEnabled, knowledgeEnabled } from "./scope.js";
import { useState } from "react";
import { t, useData } from "./ui.js";
export const entries = [
  ["new", "tickets/new", t("New ticket", "新增工單")],
  ["tickets", "tickets", t("My tickets", "我的工單")],
  ["services", "portal", t("Service portal", "服務入口")],
  ["knowledge", "articles", t("Knowledge base", "知識庫")],
  ["equipment", "assets", t("My equipment", "我的設備")],
] as const;

type Readiness = {
  bridge: boolean | null;
  sso: boolean;
  teams: boolean;
  model: boolean;
  mapped: { hardware: number; licenses: number; people: number };
};
export function Launch() {
  const { value, notice } = useData<Readiness>("admin/readiness");
  const [entry, select] = useState("new");
  const [message, setMessage] = useState("");
  if (!value) return notice;
  const link = new URL("/?launch=" + entry, location.origin).href;
  return (
    <>
      {notice}
      <div className="row">
        <span>
          Microsoft SSO · {value.sso ? t("Enabled", "啟用") : t("Off", "停用")}
        </span>
        <span>
          Teams · {value.teams ? t("Configured", "已設定") : t("Off", "停用")}
        </span>
        {knowledgeEnabled() && (
          <span>
            {t("Knowledge", "知識庫")} ·{" "}
            {value.model
              ? t("Model configured", "已設定模型")
              : t("Local articles", "本機文章")}
          </span>
        )}
        {value.bridge !== null && (
          <>
            {inventoryEnabled() && (
              <a href="#assets?view=reconcile">
                {t("Device discrepancies", "裝置差異")}
              </a>
            )}
            <span>
              {t("Worker", "背景服務")} ·{" "}
              {value.bridge
                ? t("Online", "線上")
                : t("No heartbeat for 5 minutes", "已超過五分鐘未回報")}
            </span>
          </>
        )}
      </div>
      <div className="stack">
        <h3>{t("Web and SharePoint entry links", "網頁與 SharePoint 入口")}</h3>
        <p>
          {t(
            "Use a link directly or add it to SharePoint Quick Links. Staff and employees keep their own permissions.",
            "可直接使用連結或加入 SharePoint 快速連結。登入後依個人權限開啟。",
          )}
        </p>
        <div className="fields">
          <label>
            {t("Destination", "目的頁面")}
            <select
              value={entry}
              onChange={(e) => {
                select(e.target.value);
                setMessage("");
              }}
            >
              {entries
                .filter(
                  ([key]) =>
                    (key !== "equipment" || inventoryEnabled()) &&
                    (key !== "knowledge" || knowledgeEnabled()),
                )
                .map(([key, , name]) => (
                  <option value={key} key={key}>
                    {name}
                  </option>
                ))}
            </select>
          </label>
          <label>
            {t("Entry URL", "入口網址")}
            <input readOnly value={link} onFocus={(e) => e.target.select()} />
          </label>
        </div>
        <div className="row">
          <button
            type="button"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(link);
                setMessage(t("Link copied", "已複製連結"));
              } catch {
                setMessage(
                  t(
                    "Select the entry URL and copy it manually.",
                    "請選取入口網址並手動複製。",
                  ),
                );
              }
            }}
          >
            {t("Copy link", "複製連結")}
          </button>
          <a href={link} target="_blank" rel="noreferrer">
            {t("Open in new tab", "在新分頁開啟")} ↗
          </a>
          <span role="status">{message}</span>
        </div>
      </div>
      {inventoryEnabled() && (
        <div>
          <h3>{t("Snipe-IT source mappings", "Snipe-IT 來源對應")}</h3>
          <div className="row">
            <a href="#assets?kind=Hardware">
              {t("Hardware", "硬體")} · {value.mapped.hardware}
            </a>
            <a href="#assets?kind=License">
              {t("Licenses", "軟體授權")} · {value.mapped.licenses}
            </a>
            <a href="#people">
              {t("People", "人員")} · {value.mapped.people}
            </a>
          </div>
        </div>
      )}
    </>
  );
}
