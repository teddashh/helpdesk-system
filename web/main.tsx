import { Reports } from "./reports.js";
import { Portal } from "./portal.js";
import { PanelsTopLeft } from "lucide-react";
import { Policy } from "./policy.js";
import { Workflow } from "lucide-react";
import { TicketTabs } from "./workspace.js";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  BookOpen,
  ChartColumn,
  Globe,
  Headphones,
  Keyboard,
  LayoutDashboard,
  Inbox,
  LogOut,
  Menu,
  Monitor,
  RefreshCw,
  Settings,
  Ticket,
  Users,
  X,
} from "lucide-react";
import type { User } from "./models.js";
import {
  api,
  useData,
  clearWorkspace,
  ApiError,
  chinese,
  Dialog,
  errorText,
  Form,
  label,
  refresh,
  Session,
  t,
  text,
} from "./ui.js";
import { Dashboard, Tickets, InboxView } from "./tickets.js";
import { Inventory } from "./inventory.js";
import { Account, Administration, Articles, People } from "./settings.js";
import "./style.css";

document.documentElement.lang = t("en", "zh-TW");

function Language() {
  return (
    <button
      className="bare"
      onClick={() => {
        localStorage.setItem("relay.locale", chinese ? "en" : "zh-TW");
        location.reload();
      }}
    >
      <Globe />
      {t("繁中", "English")}
    </button>
  );
}
let brand = { name: "IT Helpdesk", organization: "", logo: false };
function Brand() {
  return (
    <a className="brand" href="#">
      {brand.logo ? (
        <img alt={brand.organization} src="/brand.svg" />
      ) : (
        <Headphones strokeWidth={2.3} />
      )}
      <span>
        {brand.organization && <small>{brand.organization}</small>}
        {brand.name}
      </span>
    </a>
  );
}
function SignIn({ login }: { login: (u: User) => void }) {
  const [entra, setEntra] = useState<boolean | null>();
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/auth/options", {
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(6000)]),
    })
      .then(async (res) => {
        if (!res.ok) throw new Error();
        setEntra((await res.json()).entra === true);
      })
      .catch(() => {
        if (!controller.signal.aborted) setEntra(null);
      });
    return () => controller.abort();
  }, []);
  return (
    <main className="signin">
      <section className="panel">
        <div className="bar">
          <Brand />
          <Language />
        </div>
        <div className="stack pad">
          <h1>{t("Sign in", "登入")}</h1>
          {location.hash === "#sso-error" && (
            <div role="alert" className="alert">
              {t(
                "Microsoft sign-in failed. Try again with your work account. If it still fails, contact your help desk.",
                "Microsoft 登入失敗。請使用公司帳號重試，若仍無法登入，請聯絡服務台。",
              )}
            </div>
          )}
          {entra === null && (
            <div className="alert" role="alert">
              {t("Could not load sign-in options.", "無法載入登入選項。")}
              <button onClick={() => location.reload()}>
                {t("Retry", "重試")}
              </button>
            </div>
          )}
          {entra && (
            <>
              <a className="button primary" href="/auth/entra/start">
                <svg viewBox="0 0 21 21" aria-hidden="true" fill="currentColor">
                  <path d="M0 0h10v10H0zm11 0h10v10H11zM0 11h10v10H0zm11 0h10v10H11z" />
                </svg>
                {t("Sign in with Microsoft", "使用 Microsoft 登入")}
              </a>
              <span className="local-option">
                {t("or use a local account", "或使用本機帳號")}
              </span>
            </>
          )}
          <Form
            onSave={async (data) => {
              const user = await api<User>("login", "POST", {
                email: text(data, "email"),
                password: data.get("password"),
              });
              login(user);
            }}
          >
            <label>
              {t("Email", "電子郵件")}
              <input
                required
                type="email"
                autoComplete="username"
                name="email"
                maxLength={254}
              />
            </label>
            <label>
              {t("Password", "密碼")}
              <input
                required
                type="password"
                autoComplete="current-password"
                name="password"
                maxLength={256}
              />
            </label>
            <button type="submit" className={entra ? "" : "primary"}>
              {t("Sign in", "登入")}
            </button>
          </Form>
        </div>
      </section>
    </main>
  );
}

function Workspace({ user, logout }: { user: User; logout: () => void }) {
  const [hash, navigate] = useState(location.hash);
  const [drawer, menu] = useState(false);
  const [help, showHelp] = useState(false);
  const [online, connect] = useState(false);
  const staff = user.role !== "requester",
    admin = user.role === "admin";
  const [route, query] = hash.slice(1).split("?");
  const [section, id] = (route || "tickets").split("/");
  const { value: work } = useData<{
    list: string | null;
    counts: Record<string, number>;
    mail: string | null;
  }>("work");
  const params = new URLSearchParams(query);
  useEffect(() => {
    const hashChange = () => {
      navigate(location.hash);
      menu(false);
      showHelp(false);
      window.scrollTo(0, 0);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") menu(false);
      if (
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        document.querySelector("dialog[open]") ||
        (e.target as HTMLElement).closest("input,textarea,select")
      )
        return;
      if (e.key === "?") showHelp(true);
      if (e.key === "n") location.hash = "tickets/new";
      if (e.key === "/") {
        e.preventDefault();
        document.querySelector<HTMLInputElement>("input[type=search]")?.focus();
      }
    };
    window.addEventListener("hashchange", hashChange);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("hashchange", hashChange);
      window.removeEventListener("keydown", key);
    };
  }, []);
  useEffect(() => {
    const stream = new EventSource("/api/events");
    let pending: number | undefined;
    const update = () => {
      window.clearTimeout(pending);
      pending = window.setTimeout(refresh, 250);
    };
    stream.onopen = () => {
      connect(true);
      update();
    };
    stream.onerror = () => {
      connect(false);
      update();
    };
    stream.onmessage = update;
    const heartbeat = window.setInterval(() => {
      if (stream.readyState !== EventSource.OPEN) update();
      void api<User>("me")
        .then((current) => {
          if (current.id !== user.id || current.role !== user.role)
            location.reload();
        })
        .catch((e) => {
          if (e instanceof ApiError && e.status === 401) logout();
        });
    }, 60000);
    return () => {
      stream.close();
      window.clearTimeout(pending);
      window.clearInterval(heartbeat);
    };
  }, [user, logout]);
  const entries = [
    ["inbox", Inbox, t("Conversation view", "對話檢視"), staff],
    ["portal", PanelsTopLeft, t("Service portal", "服務入口"), true],
    ["articles", BookOpen, t("Knowledge base", "知識庫"), true],
  ] as const;
  const queues = [
    ["active", t("Active tickets", "處理中")],
    ["mine", t("Assigned to me", "指派給我")],
    ["unassigned", t("Unassigned", "未指派")],
    ["overdue", t("Overdue", "已逾期")],
  ] as const;
  const valid = !id || id === "new" || /^\d+$/.test(id);
  const content =
    section === "inbox" && staff && (!id || /^\d+$/.test(id)) ? (
      <InboxView id={id} />
    ) : section === "portal" ? (
      <Portal />
    ) : section === "tickets" && valid ? (
      <Tickets params={params} id={id} />
    ) : section === "assets" && valid ? (
      <Inventory params={params} id={id} />
    ) : section === "articles" ? (
      <Articles key={id} id={id} />
    ) : section === "people" && staff ? (
      <People />
    ) : section === "reports" && staff ? (
      <Reports />
    ) : section === "policy" && admin ? (
      <Policy />
    ) : section === "settings" && admin ? (
      <Administration />
    ) : section === "account" ? (
      <Account user={user} />
    ) : section === "dashboard" ? (
      <Dashboard />
    ) : (
      <p>
        {t("Page unavailable.", "此頁面無法使用。")}{" "}
        <a href="#dashboard">{t("Dashboard", "儀表板")}</a>
      </p>
    );
  return (
    <Session.Provider value={user}>
      <header>
        <button
          className="bare hamburger"
          aria-label={t("Menu", "選單")}
          aria-expanded={drawer}
          onClick={() => menu(!drawer)}
        >
          {drawer ? <X /> : <Menu />}
        </button>
        <Brand />
        <div className="row tools">
          <span className="connection" title={t("Live updates", "即時更新")}>
            <span className={online ? "live" : ""} />
            {online ? t("Live", "即時") : t("Reconnecting", "重新連線中")}
          </span>
          <button
            className="bare"
            onClick={refresh}
            aria-label={t("Refresh", "重新整理")}
          >
            <RefreshCw />
          </button>
          <button
            className="bare shortcuts"
            onClick={() => showHelp(true)}
            aria-label={t("Keyboard shortcuts", "鍵盤快速鍵")}
          >
            <Keyboard />
          </button>
          <Language />
        </div>
      </header>
      {drawer && (
        <button
          className="scrim"
          aria-label={t("Close menu", "關閉選單")}
          onClick={() => menu(false)}
        />
      )}
      <nav className={drawer ? "shown" : ""}>
        <a href="#account" className="identity" onClick={() => menu(false)}>
          <span className="avatar">{user.name.slice(0, 1).toUpperCase()}</span>
          <div>
            {user.name}
            <small>{label(user.role)}</small>
          </div>
        </a>
        <a
          href="#tickets"
          aria-current={
            section === "tickets" && !params.has("filter") ? "page" : undefined
          }
          onClick={() => menu(false)}
        >
          <Ticket />
          {staff ? t("All tickets", "所有工單") : t("My tickets", "我的工單")}
        </a>
        {staff && (
          <div className="views">
            {queues.map(([key, title]) => (
              <a
                key={key}
                href={"#tickets?filter=" + key}
                aria-current={
                  section === "tickets" && params.get("filter") === key
                    ? "page"
                    : undefined
                }
                onClick={() => menu(false)}
              >
                {title}
                <span>{work?.counts[key]}</span>
              </a>
            ))}
          </div>
        )}
        {entries.map(
          ([path, Icon, title, allowed]) =>
            allowed && (
              <a
                key={path}
                href={"#" + path}
                aria-current={section === path ? "page" : undefined}
                onClick={() => menu(false)}
              >
                <Icon />
                {title}
              </a>
            ),
        )}
        {staff ? (
          <>
            <details open={["assets", "people"].includes(section)}>
              <summary>
                <Monitor />
                {t("IT inventory", "資產管理")}
              </summary>
              <a
                href="#assets"
                aria-current={
                  section === "assets" && !params.has("kind")
                    ? "page"
                    : undefined
                }
              >
                {t("Assets", "資產")}
              </a>
              <a
                href="#assets?kind=License"
                aria-current={
                  params.get("kind") === "License" ? "page" : undefined
                }
              >
                {t("Licenses", "軟體授權")}
              </a>
              <a
                href="#people"
                aria-current={section === "people" ? "page" : undefined}
              >
                <Users />
                {t("People", "人員")}
              </a>
            </details>
            <details
              open={["dashboard", "reports", "policy", "settings"].includes(
                section,
              )}
            >
              <summary>
                <Settings />
                {t("More tools", "更多工具")}
              </summary>
              <a href="#dashboard">
                <LayoutDashboard />
                {t("Dashboard", "儀表板")}
              </a>
              <a href="#reports">
                <ChartColumn />
                {t("Reports", "服務報表")}
              </a>
              {admin && (
                <>
                  <a href="#policy">
                    <Workflow />
                    {t("Automation", "自動化")}
                  </a>
                  <a href="#settings">
                    <Settings />
                    {t("Settings", "設定")}
                  </a>
                </>
              )}
            </details>
            {work?.list && (
              <a
                className="list-source"
                href={work.list}
                target="_blank"
                rel="noreferrer"
              >
                SharePoint ↗
              </a>
            )}
          </>
        ) : (
          <a href="#assets">
            <Monitor />
            {t("My assets", "我的資產")}
          </a>
        )}
        <Form
          className="signout"
          onSave={async () => {
            await api("logout", "POST");
            location.hash = "";
            logout();
          }}
        >
          <button className="bare" type="submit">
            <LogOut />
            {t("Sign out", "登出")}
          </button>
        </Form>
      </nav>
      <main>
        <TicketTabs
          active={section === "tickets" || section === "inbox" ? id : undefined}
        />
        <div className="stack" key={section === "inbox" ? section : hash}>
          {content}
        </div>
      </main>
      {help && (
        <Dialog
          title={t("Keyboard shortcuts", "鍵盤快速鍵")}
          close={() => showHelp(false)}
        >
          {Object.entries({
            "?": t("Show shortcuts", "顯示快速鍵"),
            "/": t("Focus search on list pages", "搜尋清單"),
            N: t("New ticket", "新增工單"),
            R: t("Focus the ticket editor", "編輯工單回覆"),
            "Ctrl / ⌘ + Enter": t("Send reply or note", "送出回覆或備註"),
          }).map(([key, title]) => (
            <div className="list-item" key={key}>
              {title}
              <kbd>{key}</kbd>
            </div>
          ))}
        </Dialog>
      )}
    </Session.Provider>
  );
}
function activate(user: User) {
  const actor = user.id + ":" + user.role;
  if (sessionStorage.getItem("desk.actor") !== actor) clearWorkspace();
  sessionStorage.setItem("desk.actor", actor);
  return user;
}
function App() {
  const [user, setUser] = useState<User | null>();
  const [error, setError] = useState("");
  useEffect(() => {
    const expired = () => {
      clearWorkspace();
      setUser(null);
    };
    api<User>("me")
      .then(activate)
      .then(setUser)
      .catch((e) =>
        e instanceof ApiError && e.status === 401
          ? expired()
          : setError(errorText(e)),
      );
    window.addEventListener("relay-expired", expired);
    return () => window.removeEventListener("relay-expired", expired);
  }, []);
  if (error)
    return (
      <div className="alert" role="alert">
        {error}
        <button onClick={() => location.reload()}>{t("Retry", "重試")}</button>
      </div>
    );
  if (user === undefined)
    return (
      <div className="loading" role="status">
        {t("Loading…", "載入中…")}
      </div>
    );
  return user ? (
    <Workspace
      user={user}
      logout={() => {
        clearWorkspace();
        setUser(null);
      }}
    />
  ) : (
    <SignIn login={(u) => setUser(activate(u))} />
  );
}

async function start() {
  try {
    const res = await fetch("/brand.json", {
      signal: AbortSignal.timeout(5000),
    });
    if (res.ok) brand = await res.json();
  } catch {
    document.documentElement.dataset.brand = "offline";
  }
  document.title = [brand.organization, brand.name].filter(Boolean).join(" / ");
  if (brand.organization) document.documentElement.dataset.brand = "company";
  createRoot(document.getElementById("root")!).render(<App />);
}
void start();
