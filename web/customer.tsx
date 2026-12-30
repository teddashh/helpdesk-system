import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Download,
  Headset,
  Inbox,
  Languages,
  LogOut,
  MailCheck,
  Plus,
  RefreshCw,
  Send,
} from "lucide-react";
import {
  ApiError,
  Badge,
  Form,
  chinese,
  date,
  errorText,
  t,
  text,
} from "./ui.js";
import { attachments } from "./uploads.js";
import { answers, ServiceFields, type ServiceForm } from "./serviceFields.js";
import { handoffLabel, type Suggestion } from "./assistant.js";
import "./customer.css";

type Portal = { name: string; prefix: string; knowledge: boolean };
type Login = { email: string; token: string };
type Summary = {
  id: number;
  subject: string;
  status: string;
  updated_at: string;
};
type Conversation = Omit<Summary, "updated_at"> & {
  body: string;
  version: number;
  messages: {
    id: number;
    author: string;
    mine: boolean;
    created_at: string;
    body: string;
    files: { position: number; filename: string }[];
  }[];
};

const ids = new URLSearchParams(location.search).getAll("support");
const valid = ids.length === 1 && /^[1-9]\d{0,9}$/.test(ids[0]);
const base = "/support/" + ids[0];
const key = "support.session." + ids[0];

function client(login?: Login, expire?: () => void) {
  async function request(
    path: string,
    method: string,
    data?: unknown,
    signal?: AbortSignal,
  ) {
    const timeout = AbortSignal.timeout(30000);
    const response = await fetch(base + path, {
      method,
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      credentials: "omit",
      mode: "same-origin",
      redirect: "error",
      cache: "no-store",
      headers: {
        ...(login && { Authorization: "Bearer " + login.token }),
        ...(data !== undefined && { "Content-Type": "application/json" }),
      },
      body: JSON.stringify(data),
    });
    if (!response.ok) {
      if (response.status === 401) expire?.();
      const details = await response.json().catch(() => null);
      throw new ApiError(
        response.status,
        details?.message || t("Request failed", "請求失敗"),
      );
    }
    return response;
  }
  return {
    async read<T>(path: string, signal: AbortSignal): Promise<T> {
      return (await request(path, "GET", undefined, signal)).json();
    },
    async submit<T>(
      path: string,
      data: unknown,
      signal?: AbortSignal,
    ): Promise<T> {
      return (await request(path, "POST", data, signal)).json();
    },
    async logout() {
      await request("/session", "DELETE");
    },
    async download(id: number, position: number, name: string) {
      const res = await request(
        "/files/" + id + "?position=" + position,
        "GET",
      );
      const link = document.createElement("a");
      link.href = URL.createObjectURL(await res.blob());
      link.download = name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    },
  };
}
type Client = ReturnType<typeof client>;
const visitor = client();

function savedLogin(): Login | undefined {
  try {
    const value = JSON.parse(sessionStorage.getItem(key) || "null");
    if (typeof value?.email === "string" && typeof value?.token === "string")
      return { email: value.email, token: value.token };
  } catch {
    return undefined;
  }
}

function SignIn() {
  const [sent, setSent] = useState("");
  return (
    <section className="customer-access stack">
      {sent ? (
        <>
          <MailCheck className="customer-symbol" />
          <h1>{t("Check your inbox", "請查看信箱")}</h1>
          <p role="status">
            {t(
              "If your address is eligible, a sign-in link will arrive at ",
              "若您符合使用資格，登入連結將寄至 ",
            )}
            <strong>{sent}</strong>.
          </p>
          <button onClick={() => setSent("")}>
            <ArrowLeft />
            {t("Try again", "重新輸入")}
          </button>
        </>
      ) : (
        <>
          <h1>{t("How can we help?", "需要什麼協助？")}</h1>
          <p>
            {t(
              "Get a private link to open a ticket, check its status or reply to the team.",
              "透過專屬連結新增工單、追蹤進度或回覆服務團隊。",
            )}
          </p>
          <Form
            onSave={async (data) => {
              const email = text(data, "email");
              await visitor.submit("/access", { email });
              setSent(email);
            }}
          >
            <label>
              {t("Email address", "電子郵件地址")}
              <input
                type="email"
                autoComplete="email"
                name="email"
                required
                maxLength={254}
              />
            </label>
            <button className="primary">
              {t("Send sign-in link", "寄送登入連結")}
              <ArrowRight />
            </button>
          </Form>
        </>
      )}
    </section>
  );
}

function CustomerGuide({ api }: { api: Client }) {
  const [result, show] = useState<Suggestion>();
  const [busy, wait] = useState(false);
  const [error, report] = useState("");

  useEffect(() => {
    const reset = () => {
      show(undefined);
      report("");
    };
    document.addEventListener("input", reset);
    return () => document.removeEventListener("input", reset);
  }, []);
  return (
    <div className="stack">
      <div className="row">
        <button
          type="button"
          disabled={busy}
          onClick={async (e) => {
            const form = e.currentTarget.form!;
            const question = () =>
              ["subject", "body"]
                .map((k) => text(new FormData(form), k))
                .join(" ")
                .trim()
                .slice(0, 2000);
            const input = question();
            if (!input)
              return report(t("Enter your question first.", "請先輸入問題。"));
            wait(true);
            report("");
            show(undefined);
            try {
              const answer = await api.submit<Suggestion>("/assistant", {
                question: input,
              });
              if (input === question()) show(answer);
            } catch (e) {
              report(errorText(e));
            } finally {
              wait(false);
            }
          }}
        >
          {busy
            ? t("Searching…", "查詢中…")
            : t("Check support guides", "查詢客服指南")}
        </button>
      </div>
      {error && <span role="alert">{error}</span>}
      {result && (
        <aside className="panel pad stack" role="status">
          {result.answer ? (
            <>
              <strong>
                {result.sources[0].title} · v{result.sources[0].version} ·{" "}
                {t("Line", "行")} {result.sources[0].line}
              </strong>
              <p className="prose">{result.answer}</p>
            </>
          ) : (
            <strong>{handoffLabel(result.reason)}</strong>
          )}
          <small>
            {t(
              "Still need help? Review your message and create a ticket for the team.",
              "仍需要協助？核對內容後即可建立工單，交由客服處理。",
            )}
          </small>
        </aside>
      )}
    </div>
  );
}
function Composer({
  api,
  ticket,
  knowledge = false,
  forms = [],
  reload,
}: {
  api: Client;
  ticket?: Conversation;
  knowledge?: boolean;
  forms?: ServiceForm[];
  reload?: () => void;
}) {
  const [selected, choose] = useState("");
  const service = forms.find((form) => String(form.id) === selected);
  const unavailable = !!selected && !service;
  return (
    <Form
      className="customer-compose stack"
      onSave={async (data, form) => {
        const files = await attachments(data.getAll("file"));
        if (service) {
          const { id } = await api.submit<{ id: number }>(
            "/forms/" + service.id + "/submit",
            {
              version: service.version,
              answers: answers(service, data),
              files,
            },
          );
          location.hash = "tickets/" + id;
          return;
        }
        const body = text(data, "body");
        if (!body && !(ticket && files))
          throw new Error(t("Enter a message.", "請輸入內容。"));
        if (ticket) {
          await api.submit("/tickets/" + ticket.id + "/messages", {
            body,
            version: ticket.version,
            files,
          });
          form.reset();
          reload?.();
        } else {
          const { id } = await api.submit<{ id: number }>("/tickets", {
            subject: text(data, "subject"),
            body,
            files,
          });
          location.hash = "tickets/" + id;
        }
      }}
    >
      {(forms.length > 0 || unavailable) && (
        <label>
          {t("Service", "服務")}
          <select
            name="service"
            value={selected}
            onChange={(e) => choose(e.target.value)}
          >
            <option value="">{t("General request", "一般需求")}</option>
            {unavailable && (
              <option disabled value={selected}>
                {t("Service unavailable", "服務已下架")}
              </option>
            )}
            {forms.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {unavailable ? (
        <p role="alert">
          {t("Choose another service to continue.", "請改選其他服務。")}
        </p>
      ) : service ? (
        <ServiceFields
          key={service.id + ":" + service.version}
          item={service}
        />
      ) : (
        <>
          {!ticket && (
            <label>
              {t("Subject", "主旨")}
              <input name="subject" maxLength={240} required />
            </label>
          )}
          <label>
            {ticket
              ? t("Reply to support", "回覆服務團隊")
              : t("How can we help?", "需要什麼協助？")}
            <textarea
              rows={ticket ? 4 : 7}
              required={!ticket}
              maxLength={40000}
              name="body"
            />
          </label>
        </>
      )}
      {!ticket && !selected && knowledge && <CustomerGuide api={api} />}
      <label key={selected}>
        {t(
          "Attachments · up to 10 files, 5 MiB total",
          "附件 · 最多 10 個檔案，合計上限 5 MiB",
        )}
        <input name="file" type="file" multiple />
      </label>
      <button className="primary" disabled={unavailable}>
        <Send />
        {ticket ? t("Send reply", "傳送回覆") : t("Create ticket", "建立工單")}
      </button>
    </Form>
  );
}

function Thread({
  api,
  ticket,
  reload,
  prefix,
}: {
  api: Client;
  ticket: Conversation;
  reload: () => void;
  prefix: string;
}) {
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const mine = t("You", "您");
  return (
    <>
      <section className="customer-thread">
        <div className="customer-title">
          <div className="customer-meta">
            <strong>
              #{prefix}-{ticket.id}
            </strong>
            <Badge value={ticket.status} />
          </div>
          <h1>{ticket.subject}</h1>
        </div>
        <article>
          <strong>{mine}</strong>
          <p>{ticket.body}</p>
        </article>
        {ticket.messages.map((m) => (
          <article className={m.mine ? "" : "customer-agent"} key={m.id}>
            <div className="customer-meta">
              <strong>{m.mine ? mine : m.author}</strong>
              <time dateTime={m.created_at}>{date(m.created_at)}</time>
            </div>
            {m.body && <p>{m.body}</p>}
            {m.files.map((file) => (
              <button
                className="customer-file"
                key={file.position}
                disabled={pending}
                onClick={async () => {
                  setPending(true);
                  setError("");
                  try {
                    await api.download(m.id, file.position, file.filename);
                  } catch (e) {
                    setError(errorText(e));
                  } finally {
                    setPending(false);
                  }
                }}
              >
                <Download />
                {file.filename}
              </button>
            ))}
          </article>
        ))}
        {error && (
          <p className="alert" role="alert">
            {error}
          </p>
        )}
      </section>
      <Composer api={api} ticket={ticket} reload={reload} />
    </>
  );
}

function Cases({
  api,
  prefix,
  knowledge,
  path,
}: {
  api: Client;
  prefix: string;
  knowledge: boolean;
  path: string;
}) {
  const [revision, update] = useState(0);
  const reload = () => update((n) => n + 1);
  const [error, setError] = useState("");
  const [items, setItems] = useState<Summary[]>();
  const [forms, setForms] = useState<ServiceForm[]>([]);
  const [ticket, setTicket] = useState<Conversation>();
  const [busy, setBusy] = useState(false);
  const creating = path === "#tickets/new";
  const id = /^#tickets\/([1-9]\d{0,9})$/.exec(path)?.[1];
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setBusy(true);
    setError("");
    (creating
      ? api.read<ServiceForm[]>("/forms", signal).then((rows) => {
          if (!signal.aborted) setForms(rows);
        })
      : id
        ? api.read<Conversation>("/tickets/" + id, signal).then((item) => {
            if (!signal.aborted) setTicket(item);
          })
        : api.read<Summary[]>("/tickets", signal).then((rows) => {
            if (!signal.aborted) setItems(rows);
          })
    )
      .catch((e) => {
        if (!signal.aborted) setError(errorText(e));
      })
      .finally(() => {
        if (!signal.aborted) setBusy(false);
      });
    return () => controller.abort();
  }, [creating, id, revision, api]);
  return (
    <>
      <div className="customer-tools">
        {creating || id ? (
          <a href="#tickets">
            <ArrowLeft /> {t("All tickets", "全部工單")}
          </a>
        ) : (
          <h1>{t("My tickets", "我的工單")}</h1>
        )}
        <div className="row">
          <button disabled={busy} onClick={reload}>
            <RefreshCw className={busy ? "spin" : ""} />
            {t("Refresh", "重新整理")}
          </button>
          {!creating && !id && (
            <a href="#tickets/new" className="button primary">
              <Plus />
              {t("New ticket", "新增工單")}
            </a>
          )}
        </div>
      </div>
      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
      {creating ? (
        <>
          <h1>{t("New ticket", "新增工單")}</h1>
          <Composer api={api} forms={forms} knowledge={knowledge} />
        </>
      ) : id ? (
        ticket && (
          <Thread api={api} ticket={ticket} prefix={prefix} reload={reload} />
        )
      ) : (
        items && (
          <div className="customer-list">
            {!items.length && (
              <div className="customer-empty">
                <Inbox className="customer-symbol" />
                <h2>{t("No tickets yet", "尚無工單")}</h2>
                <p>
                  {t(
                    "Open a new ticket to start a conversation.",
                    "點選新增工單即可聯繫服務團隊。",
                  )}
                </p>
              </div>
            )}
            {items.map((item) => (
              <a key={item.id} href={"#tickets/" + item.id}>
                <div>
                  <strong>{item.subject}</strong>
                  <div className="customer-meta">
                    <span>
                      #{prefix}-{item.id}
                    </span>
                    <time dateTime={item.updated_at}>
                      {date(item.updated_at)}
                    </time>
                  </div>
                </div>
                <Badge value={item.status} />
              </a>
            ))}
          </div>
        )
      )}
    </>
  );
}

export function CustomerPortal() {
  const [login, setLogin] = useState<Login>();
  const [portal, setPortal] = useState<Portal>();
  const [path, setPath] = useState(location.hash);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const expire = useCallback(() => {
    sessionStorage.removeItem(key);
    setLogin(undefined);
    setError(
      t(
        "Session expired. Request another sign-in link.",
        "登入已過期，請重新索取登入連結。",
      ),
    );
  }, []);
  const api = useMemo(() => client(login, expire), [login, expire]);
  useEffect(() => {
    const change = () => {
      if (location.hash.startsWith("#access=")) {
        location.reload();
        return;
      }
      setPath(location.hash);
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", change);
    const controller = new AbortController();
    const { signal } = controller;
    async function start() {
      const access = location.hash.startsWith("#access=");
      const code = access ? location.hash.slice(8) : "";
      if (access) {
        history.replaceState(null, "", location.pathname + location.search);
        sessionStorage.removeItem(key);
        setPath("");
      }
      if (!valid) throw new Error(t("Invalid support link.", "服務連結無效。"));
      const desk = await visitor.read<Portal>("", signal);
      if (signal.aborted) return;
      document.title = desk.name;
      document.documentElement.lang = t("en", "zh-TW");
      setPortal(desk);
      const session = access
        ? await visitor.submit<Login>("/session", { code }, signal)
        : savedLogin();
      if (signal.aborted) return;
      if (session) {
        sessionStorage.setItem(key, JSON.stringify(session));
        setLogin(session);
      }
    }
    start()
      .catch((e) => {
        if (!signal.aborted) setError(errorText(e));
      })
      .finally(() => {
        if (!signal.aborted) setBusy(false);
      });
    return () => {
      controller.abort();
      window.removeEventListener("hashchange", change);
    };
  }, []);
  return (
    <div className="customer">
      <div className="customer-banner">
        <div className="customer-tools">
          <strong>
            <Headset />
            {portal?.name || t("Support", "客戶服務")}
          </strong>
          <div className="row">
            <button
              type="button"
              onClick={() => {
                localStorage.setItem("relay.locale", chinese ? "en" : "zh-TW");
                location.reload();
              }}
              disabled={busy}
            >
              <Languages />
              {t("繁體中文", "English")}
            </button>
            {login && (
              <button
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  setError("");
                  try {
                    await api.logout();
                  } catch (e) {
                    if (!(e instanceof ApiError && e.status === 401))
                      setError(
                        t(
                          "Signed out here. The server could not confirm sign-out.",
                          "已在此裝置登出，無法確認伺服器的登出狀態。",
                        ),
                      );
                  } finally {
                    sessionStorage.removeItem(key);
                    setLogin(undefined);
                    history.replaceState(
                      null,
                      "",
                      location.pathname + location.search,
                    );
                    setPath("");
                    setBusy(false);
                  }
                }}
              >
                <LogOut />
                {t("Sign out", "登出")}
              </button>
            )}
          </div>
        </div>
        {login && <p>{login.email}</p>}
      </div>
      <div role="main" className="customer-body stack">
        {error && (
          <div role="alert" className="alert">
            {error}
            {!portal && valid && (
              <button onClick={() => location.reload()}>
                {t("Retry", "重試")}
              </button>
            )}
          </div>
        )}
        {busy ? (
          <p role="status">{t("Loading…", "載入中…")}</p>
        ) : (
          portal &&
          (login ? (
            <Cases
              key={path}
              api={api}
              knowledge={portal.knowledge}
              prefix={portal.prefix}
              path={path}
            />
          ) : (
            <SignIn />
          ))
        )}
      </div>
    </div>
  );
}
