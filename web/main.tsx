import { McpPanel } from "./mcp.js";
import { CustomerPortal } from "./customer.js";
import { entries } from "./launch.js";
import { Reports } from "./reports.js";
import { Portal } from "./portal.js";
import { Finder, RailLinks, findLabel } from "./navigation.js";
import { Policy } from "./policy.js";

import { TicketTabs } from "./workspace.js";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Globe,
  Headphones,
  Keyboard,
  LogOut,
  Menu,
  RefreshCw,
  Command,
  X,
} from "lucide-react";
import type { SessionUser as User } from "./models.js";
import {
  deskApi,
  deskLink,
  deskId,
  selectDesk,
  inventoryEnabled,
  knowledgeEnabled,
} from "./scope.js";
import { DeskSwitcher } from "./desks.js";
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
import { Work, type DeskWork, homeViews } from "./list.js";
import "./style.css";
import "./desk.css";
import "./desks.css";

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
let brand = { name: document.title, organization: "", logo: false };
function Brand({ name }: { name?: string }) {
  return (
    <a className="brand" title={name} href="#">
      {brand.logo ? (
        <img alt={brand.organization} src="/brand.svg" />
      ) : (
        <Headphones strokeWidth={2.3} />
      )}
      <span>
        {brand.organization && <small>{brand.organization}</small>}
        {name || brand.name}
      </span>
    </a>
  );
}
const launchTargets = new Map<string, string>(
  entries.map(([key, route]) => [key, route]),
);
const requested = launchTargets.get(
  new URLSearchParams(location.search).get("launch") ?? "",
);
let launchOnce = !!requested;
if (requested && !new URLSearchParams(location.search).has("support"))
  history.replaceState(null, "", deskLink(requested));

function signInUrl() {
  const route = location.hash.slice(1).split("?")[0];
  const url = new URL("/auth/entra/start", location.origin);
  if (deskId !== 1) url.searchParams.set("desk", String(deskId));
  if (
    [...launchTargets.values()].includes(route) ||
    /^(tickets|assets|articles)\/[1-9]\d{0,8}$/.test(route)
  )
    url.searchParams.set("to", route);
  return url.pathname + url.search;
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
        const enabled = (await res.json()).entra === true;
        if (controller.signal.aborted) return;
        if (enabled && launchOnce) {
          launchOnce = false;
          location.replace(signInUrl());
          return;
        }
        setEntra(enabled);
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
          {deskId !== 1 && (
            <a href="/">
              {t("Back to the primary workspace", "返回主要工作區")}
            </a>
          )}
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
              <a className="button primary" href={signInUrl()}>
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
  const [finder, find] = useState(false);
  const [help, showHelp] = useState(false);
  const [online, connect] = useState(false);
  const staff = user.role !== "requester",
    admin = user.role === "admin";
  const [route, query] = hash.slice(1).split("?");
  const [path, id] = (route || "tickets").split("/");
  const section =
    admin &&
    path === "portal" &&
    (id === "permissions" || id === "organization")
      ? "settings"
      : path;
  const { value: work } = useData<DeskWork>("work");
  const params = new URLSearchParams(query);
  if (staff && !route) params.set("filter", "mine");
  const home = staff && section === "tickets" && !id;
  const current = home ? params.get("filter") : null;
  useEffect(() => {
    const hashChange = () => {
      navigate(location.hash);
      menu(false);
      showHelp(false);
      find(false);
      window.scrollTo(0, 0);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") menu(false);
      if (
        (e.metaKey || e.ctrlKey) &&
        e.key.toLowerCase() === "k" &&
        !document.querySelector("dialog[open]")
      ) {
        e.preventDefault();
        find(true);
        return;
      }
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
    const stream = new EventSource(deskApi("events"));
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
    let checking = false;
    const checkSession = () => {
      if (checking) return;
      checking = true;
      void api<User>("me")
        .then((current) => {
          if (
            current.id !== user.id ||
            current.role !== user.role ||
            current.desk.name !== user.desk.name ||
            current.desk.prefix !== user.desk.prefix ||
            current.desk.inventory !== user.desk.inventory ||
            current.desk.knowledge !== user.desk.knowledge ||
            current.manage !== user.manage
          )
            location.reload();
        })
        .catch((e) => {
          if (e instanceof ApiError && e.status === 401) logout();
          if (e instanceof ApiError && e.status === 403) location.reload();
        })
        .finally(() => {
          checking = false;
        });
    };
    window.addEventListener("relay-check-session", checkSession);
    const heartbeat = window.setInterval(() => {
      if (stream.readyState !== EventSource.OPEN) update();
      checkSession();
    }, 60000);
    return () => {
      window.removeEventListener("relay-check-session", checkSession);
      stream.close();
      window.clearTimeout(pending);
      window.clearInterval(heartbeat);
    };
  }, [user, logout]);
  const valid = !id || id === "new" || /^\d+$/.test(id);
  const content =
    section === "inbox" && staff && (!id || /^\d+$/.test(id)) ? (
      <InboxView id={id} />
    ) : section === "portal" ? (
      <Portal />
    ) : section === "tickets" && valid ? (
      <Tickets params={params} id={id} />
    ) : section === "assets" && valid && inventoryEnabled() ? (
      <Inventory params={params} id={id} />
    ) : section === "articles" && knowledgeEnabled() ? (
      <Articles key={id + query} id={id} params={params} />
    ) : section === "people" && staff ? (
      <People person={id} />
    ) : section === "mcp" && staff ? (
      <McpPanel />
    ) : section === "reports" && staff ? (
      <Reports />
    ) : section === "policy" && admin ? (
      <Policy tab={id} />
    ) : section === "settings" && admin ? (
      <Administration tab={id} target={route.split("/")[2]} />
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
      <Work.Provider value={work}>
        <header className="desk-header">
          <button
            className="bare hamburger"
            aria-label={t("Menu", "選單")}
            aria-expanded={drawer}
            onClick={() => menu(!drawer)}
          >
            {drawer ? <X /> : <Menu />}
          </button>
          <Brand name={user.desk.name} />
          {home ? (
            <>
              <div className="home-tabs">
                {homeViews.map(([key, title]) => (
                  <a
                    key={key}
                    aria-current={current === key ? "page" : undefined}
                    href={"#tickets?filter=" + key}
                  >
                    {title} <span>({work?.counts[key] ?? "–"})</span>
                  </a>
                ))}
                <a
                  href="#tickets"
                  aria-current={
                    !current || current === "all" ? "page" : undefined
                  }
                >
                  {t("All tickets", "所有工單")}
                </a>
              </div>
              <div id="ticket-search" />
            </>
          ) : (
            <TicketTabs
              active={
                section === "tickets" || section === "inbox" ? id : undefined
              }
            />
          )}
          <button
            className="bare open-finder"
            onClick={() => find(true)}
            aria-label={findLabel}
            title={findLabel + " (Ctrl + K)"}
          >
            <Command />
            {!home && (
              <>
                <span>{findLabel}</span>
                <kbd>Ctrl K</kbd>
              </>
            )}
          </button>
        </header>
        {drawer && (
          <button
            className="scrim"
            aria-label={t("Close menu", "關閉選單")}
            onClick={() => menu(false)}
          />
        )}
        <nav
          className={(drawer ? "shown " : "") + "desk-rail"}
          aria-label={t("Workspace", "工作區")}
          onClick={(e) => {
            if ((e.target as HTMLElement).closest("a")) menu(false);
          }}
        >
          <DeskSwitcher user={user} />
          <RailLinks
            section={section}
            license={params.get("kind") === "License"}
          />
          <div className="rail-account">
            <div className="row tools">
              <span
                className="connection"
                title={t("Live updates", "即時更新")}
              >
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
          </div>
          <a href="#account" className="identity" onClick={() => menu(false)}>
            <span className="avatar">
              {user.name.slice(0, 1).toUpperCase()}
            </span>
            <div>
              {user.name}
              <small>{label(user.role)}</small>
            </div>
          </a>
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
        <main
          className={staff && section === "tickets" ? "desk-main" : undefined}
        >
          {home && <TicketTabs />}
          <div className="stack" key={section === "inbox" ? section : hash}>
            {content}
          </div>
        </main>
        {finder && <Finder close={() => find(false)} />}
        {help && (
          <Dialog
            title={t("Keyboard shortcuts", "鍵盤快速鍵")}
            close={() => showHelp(false)}
          >
            {Object.entries({
              "Ctrl / ⌘ + K": findLabel,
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
      </Work.Provider>
    </Session.Provider>
  );
}
function activate(user: User) {
  launchOnce = false;
  if (!user.desk || user.desk.id !== deskId)
    throw new Error(t("Workspace unavailable", "工作區無法使用"));
  selectDesk(user.desk);
  document.title = [brand.organization, user.desk.name]
    .filter(Boolean)
    .join(" / ");
  const actor = user.id + ":" + user.role + (deskId === 1 ? "" : ":" + deskId);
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
    if (!deskId) {
      clearWorkspace();
      setError(t("Invalid workspace link.", "工作區連結無效。"));
      return;
    }
    api<User>("me")
      .then(activate)
      .then(setUser)
      .catch((e) => {
        if (e instanceof ApiError && e.status === 401) return expired();
        if (e instanceof ApiError && e.status === 403) clearWorkspace();
        setError(errorText(e));
      });
    window.addEventListener("relay-expired", expired);
    return () => window.removeEventListener("relay-expired", expired);
  }, []);
  if (error)
    return (
      <div className="alert" role="alert">
        {error}
        {deskId !== 1 && (
          <a href="/">{t("Back to the primary workspace", "返回主要工作區")}</a>
        )}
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
  if (new URLSearchParams(location.search).has("support")) {
    createRoot(document.getElementById("root")!).render(<CustomerPortal />);
    return;
  }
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
