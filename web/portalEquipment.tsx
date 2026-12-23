import { useState, useContext } from "react";
import { ClipboardCheck, Eye, EyeOff } from "lucide-react";
import {
  api,
  date,
  Dialog,
  Empty,
  Form,
  label,
  Pager,
  SearchBox,
  Session,
  t,
  text,
  useData,
} from "./ui.js";

type Item = {
  id: number;
  name: string;
  tag: string;
  published: boolean;
  available: number;
  kind: string;
  model: string | null;
};
type Receipt = {
  id: number;
  asset_id: number;
  name: string;
  tag: string;
  quantity: number;
  checked_out: string;
  signature: string | null;
  signed_at: string | null;
  signed_quantity: number | null;
};
const statuses = {
  pending: t("Awaiting review", "待審核"),
  approved: t("Approved", "已核准"),
  cancelled: t("Cancelled", "已撤回"),
  rejected: t("Rejected", "已拒絕"),
};
type Decision = Exclude<keyof typeof statuses, "pending">;
type Request = {
  id: number;
  name: string;
  tag: string;
  requester: string;
  reviewer: string | null;
  requester_id: number;
  status: keyof typeof statuses;
  note: string;
  response: string | null;
  created_at: string;
  decided_at: string | null;
  signature: string | null;
  signed_at: string | null;
};
const reason = t("Business need", "申請理由");
const request = t("Request one", "申請一件");

export function Equipment({ manage }: { manage: boolean }) {
  const [query, set] = useState("");
  const [page, go] = useState(1);
  const [item, select] = useState<Item | null>(null);
  const { value, notice } = useData<Item[]>(
    "portal/equipment?q=" + encodeURIComponent(query) + "&page=" + page,
  );
  return (
    <section className="panel">
      <div className="bar">
        <h2>{t("Equipment requests", "設備申請")}</h2>
        <SearchBox
          value={query}
          change={(q) => {
            set(q);
            go(1);
          }}
          hint={t("Search equipment", "搜尋設備")}
        />
      </div>
      {manage && (
        <p className="pad">
          {t(
            "Employees see published items only. Retired items and items under repair stay hidden.",
            "員工只能看見已發布的項目。已報廢或送修中的設備會自動隱藏。",
          )}
        </p>
      )}
      {notice}
      {value?.length === 0 && (
        <Empty>{t("No equipment found.", "找不到設備。")}</Empty>
      )}
      {value?.slice(0, 25).map((row) => (
        <div key={row.id} className="list-item">
          <div>
            <strong>
              {row.name} · {row.tag}
            </strong>
            <p>
              {label(row.kind)} · {row.model} {t("Available", "可用")}{" "}
              {row.available}
            </p>
          </div>
          <div className="row">
            {manage && (
              <Form
                className="row"
                onSave={async () => {
                  await api("portal/equipment/" + row.id, "PUT", {
                    published: !row.published,
                  });
                }}
              >
                <button>
                  {row.published ? (
                    <>
                      <EyeOff />
                      {t("Unpublish", "取消發布")}
                    </>
                  ) : (
                    <>
                      <Eye />
                      {t("Publish", "發布")}
                    </>
                  )}
                </button>
              </Form>
            )}
            {row.published && row.available > 0 && (
              <button onClick={() => select(row)}>{request}</button>
            )}
          </div>
        </div>
      ))}
      {value && (page > 1 || value.length > 25) && (
        <div className="bar">
          <button disabled={page === 1} onClick={() => go(page - 1)}>
            {t("Previous", "上一頁")}
          </button>
          {page}
          <button disabled={value.length <= 25} onClick={() => go(page + 1)}>
            {t("Next", "下一頁")}
          </button>
        </div>
      )}
      {item && (
        <Dialog title={item.name + " · " + item.tag} close={() => select(null)}>
          <Form
            onSave={async (d) => {
              await api("portal/equipment/" + item.id + "/request", "POST", {
                note: text(d, "note"),
              });
              location.hash = "portal/requests";
            }}
          >
            <label>
              {reason}
              <textarea required name="note" maxLength={2000} />
            </label>
            <button className="primary">{request}</button>
          </Form>
        </Dialog>
      )}
    </section>
  );
}
export function Requests({ review }: { review: boolean }) {
  const user = useContext(Session);
  const { value, notice } = useData<Request[]>("portal/requests");
  const [action, set] = useState<{ row: Request; decision: Decision } | null>(
    null,
  );
  const [filter, status] = useState("");
  const actions = {
    approved: t("Approve and check out", "核准並配發"),
    rejected: t("Reject", "拒絕"),
    cancelled: t("Withdraw", "撤回"),
  };
  return (
    <section className="panel">
      <div className="bar">
        <h2>
          {review
            ? t("Equipment approvals", "設備審批")
            : t("My equipment requests", "我的設備申請")}
        </h2>
        <select
          value={filter}
          aria-label={t("Status", "狀態")}
          onChange={(e) => status(e.target.value)}
        >
          <option value="">{t("All statuses", "所有狀態")}</option>
          {Object.entries(statuses).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </div>
      {notice}
      {value && (
        <Pager
          key={filter}
          items={value.filter((r) => !filter || r.status === filter)}
          render={(rows) =>
            rows.map((row) => (
              <article key={row.id} className="entry stack">
                <div className="bar">
                  <strong>
                    #{row.id} · {row.name} · {row.tag}
                  </strong>
                  <span
                    className={
                      "badge " +
                      (row.status === "pending"
                        ? "Pending"
                        : row.status === "approved"
                          ? "Resolved"
                          : "Closed")
                    }
                  >
                    {statuses[row.status]}
                  </span>
                </div>
                <div>
                  <small>
                    {row.requester} · {date(row.created_at)}
                  </small>
                  <p className="prose">{row.note}</p>
                </div>
                {row.reviewer && (
                  <div>
                    <small>
                      {row.reviewer} · {date(row.decided_at)}
                    </small>
                    <p className="prose">{row.response}</p>
                  </div>
                )}
                {row.signature && (
                  <small>
                    <ClipboardCheck /> {row.signature} · {date(row.signed_at)}
                  </small>
                )}
                {row.status === "approved" &&
                  !row.signature &&
                  row.requester_id === user?.id && (
                    <a href="#portal/receipts">
                      {t("Check receipt status", "查看簽收狀態")}
                    </a>
                  )}
                {row.status === "pending" && (
                  <div className="row">
                    {(row.requester_id === user?.id
                      ? (["cancelled"] as const)
                      : review
                        ? (["approved", "rejected"] as const)
                        : []
                    ).map((decision) => (
                      <button
                        key={decision}
                        onClick={() => set({ row, decision })}
                      >
                        {actions[decision]}
                      </button>
                    ))}
                  </div>
                )}
              </article>
            ))
          }
        />
      )}
      {action && (
        <Dialog title={actions[action.decision]} close={() => set(null)}>
          <Form
            onSave={async (d) => {
              await api("portal/requests/" + action.row.id, "PUT", {
                decision: action.decision,
                note: text(d, "note"),
              });
              set(null);
            }}
          >
            <p>
              {action.row.requester} · {action.row.name} · {action.row.tag}
            </p>
            <label>
              {t("Decision note", "審核意見")}
              <textarea
                name="note"
                maxLength={2000}
                required={action.decision === "rejected"}
              />
            </label>
            <button className="primary">{actions[action.decision]}</button>
          </Form>
        </Dialog>
      )}
    </section>
  );
}
export function Receipts() {
  const user = useContext(Session);
  const { value, notice } = useData<Receipt[]>("portal/receipts");
  const [item, set] = useState<Receipt | null>(null);
  const sign = t("Sign receipt", "確認簽收");
  return (
    <section className="panel">
      <div className="bar">
        <h2>{t("Items in my custody", "我保管的設備")}</h2>
      </div>
      {notice}
      {value && (
        <Pager
          items={value}
          render={(rows) =>
            rows.map((row) => (
              <article className="list-item" key={row.id}>
                <div>
                  <a href={"#assets/" + row.asset_id}>
                    {row.name} · {row.tag} × {row.quantity}
                  </a>
                  <p>
                    <small>{date(row.checked_out)}</small>
                  </p>
                </div>
                {row.signature ? (
                  <span>
                    <ClipboardCheck /> {row.signature} × {row.signed_quantity} ·{" "}
                    {date(row.signed_at)}
                  </span>
                ) : (
                  <button onClick={() => set(row)}>{sign}</button>
                )}
              </article>
            ))
          }
        />
      )}
      {item && (
        <Dialog title={sign} close={() => set(null)}>
          <Form
            onSave={async (d) => {
              await api("portal/receipts/" + item.id, "POST", {
                quantity: item.quantity,
                accepted: d.has("accepted"),
                signature: text(d, "signature"),
              });
              set(null);
            }}
          >
            <strong>
              {item.name} · {item.tag} × {item.quantity}
            </strong>
            <label className="row">
              <input type="checkbox" required name="accepted" />
              {t(
                "I received these items and accept responsibility for their care.",
                "我已收到上述物品，並確認負有保管責任。",
              )}
            </label>
            <label>
              {t("Type your name to sign", "輸入姓名以簽收")} ({user?.name})
              <input
                required
                name="signature"
                autoComplete="off"
                maxLength={150}
              />
            </label>
            <button className="primary">{sign}</button>
          </Form>
        </Dialog>
      )}
    </section>
  );
}
