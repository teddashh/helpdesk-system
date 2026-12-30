import { useState, type ReactNode } from "react";
import { api, Heading, Form, t, date, useData, label, refresh } from "./ui.js";
import { deskId, knowledgeEnabled, ticketLabel } from "./scope.js";

const actions = {
  propose_create_ticket: t("Create ticket", "建立工單"),
  propose_reply: t("Send public reply", "傳送公開回覆"),
  propose_update_ticket: t("Update ticket", "更新工單"),
  propose_assign_ticket: t("Assign ticket", "指派工單"),
};
type Person = { id: number; name: string };
type Pending = {
  id: string;
  expires: string;
  payload: {
    tool: keyof typeof actions;
    input: {
      ticket_id?: number;
      subject?: string;
      body?: string;
      priority?: string;
      status?: string;
    };
  };
  context: {
    requester: Person;
    assignee?: Person;
    subject?: string;
    status?: string;
    priority?: string;
  };
};
type Access = {
  key: { tickets: boolean; proposals: boolean; expires: string } | null;
  pending: Pending[];
};
function mode(tickets: boolean, proposals: boolean) {
  return proposals
    ? t("Tickets and proposals", "工單與提案")
    : tickets
      ? t("Read tickets", "讀取工單")
      : t("Knowledge only", "僅限知識庫");
}
function Review({
  item,
  done,
}: {
  item: Pending;
  done: (msg: ReactNode) => void;
}) {
  const {
    context,
    payload: { tool, input },
  } = item;
  const [busy, lock] = useState(false);
  const [error, report] = useState("");
  async function decide(decision: "approve" | "reject") {
    lock(true);
    try {
      const result = await api<{ id?: number }>("mcp/review", "POST", {
        id: item.id,
        decision,
      });
      done(
        result.id ? (
          <>
            {t("Applied to ", "已套用至 ")}
            <a href={"#tickets/" + result.id}>{ticketLabel(result.id)}</a>
          </>
        ) : (
          t("Proposal rejected", "已拒絕提案")
        ),
      );
    } catch (e) {
      report(
        e instanceof Error
          ? e.message
          : t("Refresh and review again.", "請重新整理並再次檢閱。"),
      );
      lock(false);
    }
  }
  return (
    <section className="panel pad stack" style={{ overflowWrap: "anywhere" }}>
      <div className="bar">
        <strong>{actions[tool]}</strong>
        <small>
          {t("Expires", "到期時間")} {date(item.expires)}
        </small>
      </div>
      <div>
        {input.ticket_id && (
          <a href={"#tickets/" + input.ticket_id}>
            {ticketLabel(input.ticket_id)}{" "}
          </a>
        )}
        {context.subject ?? input.subject}
      </div>
      <small>
        {t("Requester", "申請人")} · {context.requester.name} (ID{" "}
        {context.requester.id})
      </small>
      {context.assignee && (
        <div>
          {t("Assign to", "指派給")} · {context.assignee.name} (ID{" "}
          {context.assignee.id})
        </div>
      )}
      {input.priority && (
        <div>
          {t("Priority", "優先順序")} ·{" "}
          {context.priority && label(context.priority) + " → "}
          {label(input.priority)}
        </div>
      )}
      {input.status && (
        <div>
          {t("Status", "狀態")} ·{" "}
          {context.status && label(context.status) + " → "}
          {label(input.status)}
        </div>
      )}
      {input.body && (
        <p className="prose" style={{ whiteSpace: "pre-wrap" }}>
          {input.body}
        </p>
      )}
      {tool === "propose_reply" && (
        <small>
          {t(
            "Visible to the requester. A reply reopens closed or resolved tickets.",
            "申請人可見。回覆會重新開啟已關閉或已解決的工單。",
          )}
        </small>
      )}
      {error && (
        <div role="alert" className="alert">
          {error}
        </div>
      )}
      <div className="row">
        <button disabled={busy} onClick={() => decide("reject")}>
          {t("Reject", "拒絕")}
        </button>
        <button
          className="primary"
          disabled={busy}
          onClick={() => decide("approve")}
        >
          {t("Approve and apply", "核准並套用")}
        </button>
      </div>
    </section>
  );
}
export function McpPanel() {
  const { value, notice } = useData<Access>("mcp");
  const [token, show] = useState("");
  const [status, done] = useState<ReactNode>();
  return (
    <>
      <Heading title={t("Agent tools", "Agent 工具")}>
        <button onClick={refresh}>{t("Refresh", "重新整理")}</button>
      </Heading>
      {notice}
      {status && <div role="status">{status}</div>}
      {value && (
        <div className="stack narrow">
          <h2>
            {t("Pending approval", "等待核准")} · {value.pending.length}
          </h2>
          {value.pending.length === 0 && (
            <p>
              {t(
                "Proposals expire after 15 minutes. Review the ticket and any customer-facing text before approving.",
                "提案於 15 分鐘後到期。核准前請確認工單與客戶可見的內容。",
              )}
            </p>
          )}
          {value.pending.map((item) => (
            <Review key={item.id} item={item} done={done} />
          ))}
          <section className="panel pad stack">
            <h2>{t("MCP connection", "MCP 連線")}</h2>
            <small>
              {location.origin} · {t("Workspace", "工作區")} ID {deskId}
            </small>
            <p>
              {t(
                "Only connect a trusted client. Ticket access shares all ticket subjects, descriptions and public replies in this workspace. Internal notes and files stay private.",
                "僅連接可信任的用戶端。工單權限可讀取本工作區所有工單的主旨、說明與公開回覆，不包含內部備註和檔案。",
              )}
            </p>
            {value.key ? (
              <Form
                onSave={async () => {
                  await api("mcp/key", "DELETE");
                  show("");
                  done(
                    t(
                      "Key revoked and pending proposals cancelled.",
                      "已撤銷金鑰並取消待審提案。",
                    ),
                  );
                }}
              >
                <strong>
                  {mode(value.key.tickets, value.key.proposals)} ·{" "}
                  {t("Expires", "到期時間")} {date(value.key.expires)}
                </strong>
                {token && (
                  <>
                    <label>
                      {t(
                        "Save this key now. It appears once.",
                        "請立即儲存金鑰。金鑰僅顯示一次。",
                      )}
                      <input
                        value={token}
                        readOnly
                        autoComplete="off"
                        onFocus={(e) => e.currentTarget.select()}
                      />
                    </label>
                    <button type="button" onClick={() => show("")}>
                      {t("Hide key", "隱藏金鑰")}
                    </button>
                  </>
                )}
                <button className="danger">
                  {t("Revoke key and cancel proposals", "撤銷金鑰並取消提案")}
                </button>
              </Form>
            ) : (
              <Form
                onSave={async (data) => {
                  const scope = data.get("scope");
                  const out = await api<{ token: string }>("mcp/key", "POST", {
                    tickets: scope !== "knowledge",
                    proposals: scope === "proposals",
                  });
                  show(out.token);
                  done("");
                }}
              >
                <label>
                  {t("Access", "權限")}
                  <select name="scope">
                    {knowledgeEnabled() && (
                      <option value="knowledge">{mode(false, false)}</option>
                    )}
                    <option value="tickets">{mode(true, false)}</option>
                    <option value="proposals">{mode(true, true)}</option>
                  </select>
                </label>
                <small>
                  {t(
                    "Published public knowledge is included when enabled. Only you can approve proposals here.",
                    "啟用知識庫時包含已發布的公開文章。只有您能在此核准提案。",
                  )}
                </small>
                <div>
                  <button className="primary">
                    {t("Create 7-day key", "建立 7 天金鑰")}
                  </button>
                </div>
              </Form>
            )}
          </section>
        </div>
      )}
    </>
  );
}
