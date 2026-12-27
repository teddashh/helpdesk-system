# Service workspaces · 服務工作區

## Set up a department

**One team on a new installation.** Open **Switch workspace → Manage workspaces → Configure** on the primary workspace. Check **Start with a template and publish its forms**, select a template and review the forms before applying it. This one-time option disappears after configuration or use. All active accounts belong to the primary workspace, including existing agents. Use a separate workspace and grant membership individually for a restricted team such as HR.

1. Sign in as a system administrator. Create or activate staff accounts in **People** in the primary workspace. They keep their primary roles. Only grant agent or administrator access in a workspace where they should see the entire queue.
2. Choose **Switch workspace → Manage workspaces → New workspace**. Pick IT, Facilities, HR, Customer support, Procurement, Finance, Maintenance, Legal or Security for two published request forms in the current interface language. **Custom service** starts empty. Edit the forms in the service portal. Choose a unique name and prefix, review categories and enable the modules you need. IT and Maintenance start with inventory enabled.
3. Under **Configure → Members**, enter the account email, pick a workspace role and select **Grant access**. Requesters see their own cases. Keep an active administrator. Removing membership blocks new requests and mail from that member. Test with a requester before sharing the portal link.
4. Use **Share the service portal** to copy the member URL. For workspace 2, `/?desk=2#portal` opens the portal and `/d/2/api/tickets` reads the signed-in user's queue. A link grants no membership. The primary workspace keeps its existing URLs. Back up the entire PostgreSQL database so the membership directory and each workspace schema can be restored together.

**External customers** use a separate opt-in portal. Only list IDs of additional Customer support workspaces in `PUBLIC_SUPPORT_DESKS`, for example `PUBLIC_SUPPORT_DESKS=3,5`. Configure HTTPS, SMTP and the workspace mailbox first. Share `/?support=3` for desk 3. Customers start requests through the portal and can reply to an existing notification from their verified address. Leaving the setting empty keeps external access disabled.

In **Service portal**, an administrator of that additional support workspace can edit a service and select **Show to external customers**. Review the description, field labels and choices first. Only explicitly shared forms appear under **New ticket** after email verification. Unpublishing a service clears external access. Customers can still submit a general request. A sign-in link is valid once for 15 minutes. Sessions expire after eight hours. Run `docker compose up -d --wait app` after changing the environment.

## 設定部門服務

**全新安裝且只有一個團隊時**，在「切換工作區 → 管理工作區」選擇主要工作區的「設定工作區」，勾選「使用範本並發布服務表單」，確認範本與表單後套用。設定完成或已有使用紀錄後即不再提供此選項。所有啟用的帳號都屬於主要工作區，原有客服人員也能存取。如果人資等團隊需要限制閱覽，請另建工作區並逐一授權。

1. 以系統管理員登入，在主要工作區的 **People** 建立或啟用帳號。原有角色會保留。客服人員及工作區管理員可查看該區所有案件，請依職責授權。
2. 選擇 **切換工作區 → 管理工作區 → 新增工作區**。資訊、總務、人資、客服、採購、財務、設備維護、法務及安全範本各有兩份依目前介面語言建立並發布的表單，可在服務入口編輯。自訂服務從空白開始。設定唯一的名稱及前綴，檢查分類與模組。資訊與設備維護預設啟用資產管理。
3. 在 **設定工作區 → 成員** 填寫帳號信箱、選擇角色，再按 **授予權限**。申請人只能查看自己的案件。請保留至少一位有效管理員，並以申請人帳號驗證。撤銷成員權限後，該成員無法再進入或寄信開單。
4. 在 **分享服務入口** 複製成員網址。工作區 2 的入口為 `/?desk=2#portal`，工單 API 為 `/d/2/api/tickets`。網址本身不授予權限，主要工作區沿用原有網址。請備份完整 PostgreSQL 資料庫，以便一併還原成員目錄與各區資料。

**外部客戶** 使用獨立入口，預設關閉。先設定 HTTPS、SMTP 和工作區信箱，再以 `PUBLIC_SUPPORT_DESKS=3,5` 指定要開放的客戶服務工作區。工作區 3 的客戶入口為 `/?support=3`。客戶須從入口開單，之後可用已驗證的信箱回覆通知。

只有額外建立的客服工作區可開啟外部入口。該區管理員在「服務入口」編輯表單，檢查說明、欄位與選項後勾選「顯示給外部客戶」。客戶通過信箱驗證後，新增工單時只會看到明確開放的表單，仍可選擇一般申請。取消發布會一併移除對外顯示。登入連結限 15 分鐘內使用一次，登入狀態維持 8 小時。修改環境變數後執行 `docker compose up -d --wait app`。

## Mail relay · 郵件轉送

Set `PUBLIC_URL` to the HTTPS origin. Configure `SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM` and any required `SMTP_USER` and `SMTP_PASSWORD` in the server's secret store. Use a random `INBOUND_TOKEN` of at least 32 characters. Without it the mail hooks are disabled. Reserve `INBOUND_ADDRESS` and `/hooks/mail` for the primary workspace.

Each additional workspace needs a unique **Inbound address** for mail. Authorize the SMTP relay to use it for both From and Reply-To. An empty address pauses delivery. Check pending notifications before enabling a mailbox. HR, Finance, Legal and Security templates and external customer notices omit case subjects, message text and attachments. This setting follows the chosen template when you rename a workspace.

將 `PUBLIC_URL` 設為 HTTPS 站台根網址。在伺服器的機密管理工具設定 `SMTP_HOST`、`SMTP_PORT`、`SMTP_FROM` 及需要的 `SMTP_USER`、`SMTP_PASSWORD`。請用至少 32 字元的隨機值設定 `INBOUND_TOKEN`，留空會停用收信端點。主要工作區專用 `INBOUND_ADDRESS` 與 `/hooks/mail`。

其他工作區如需收發信件，請設定專屬的 **收件信箱**，並授權 SMTP 使用該信箱寄信與收取回覆。留空時暫停寄送，啟用前請檢查待發通知。人資、財務、法務、安全範本及寄給外部客戶的通知會隱藏案件標題、內文與附件。更改工作區名稱仍沿用原範本的通知規則。

### Verified intake · 驗證收信

Run this only on a trusted relay. Discard client-supplied verification headers. Derive the sender from the authenticated identity and recipient from the delivered envelope. Use a raw MIME file with a unique Message-ID, matching From and the workspace address in To or Cc. Preserve reply references and the original Message-ID on retries. The optional `X-Verified-Received-At` header takes the relay's ISO 8601 receipt time.

僅由受信任的轉送器執行，移除外部提供的驗證標頭。寄件人來自已驗證身分，收件人取自實際投遞信封。原始 MIME 信件須有唯一 Message-ID，相符的 From，以及包含工作區信箱的 To 或 Cc。保留回覆參照，重送時沿用原 Message-ID。可用 `X-Verified-Received-At` 提供 ISO 8601 格式的實際收信時間。

```sh
curl --fail-with-body "$PUBLIC_URL/hooks/desks/2/mail" \
  -H "Authorization: Bearer $INBOUND_TOKEN" \
  -H "X-Verified-Recipient: repairs@example.org" \
  -H "X-Verified-Sender: $VERIFIED_SENDER" \
  -H "Content-Type: message/rfc822" \
  --data-binary @request.eml
```

For verified permanent failures, POST JSON to `/hooks/desks/2/mail/bounce` with the same Authorization and X-Verified-Recipient headers. Supply the actual outbound Message-ID, accepted recipient and permanent status code.

永久退信經驗證後，使用相同的 Authorization 和 X-Verified-Recipient 標頭，將實際寄出的 Message-ID、SMTP 已接受的收件地址及永久失敗狀態碼以 JSON POST 至 `/hooks/desks/2/mail/bounce`。

```json
{
  "messageId": "<123e4567-e89b-42d3-a456-426614174000@relay.invalid>",
  "recipient": "employee@example.org",
  "status": "5.1.1"
}
```
