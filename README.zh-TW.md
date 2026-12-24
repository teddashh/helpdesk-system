# Relay Desk 工單與 IT 資產管理

[English](README.md) · [互動導覽](https://teddashh.github.io/helpdesk-system/) · [Snipe-IT 遷移指南](docs/migration.md#從-snipe-it-匯入資產)

Relay Desk 讓同一個組織的員工與 IT 人員共用工單和設備履歷。從工單可以查到使用者領用的設備，從設備也能找到相關報修紀錄。介面可切換繁體中文與英文。

![工單佇列與對應資產](site/inbox-zh-TW.png)

## v0.2.0 · 從申請人到設備

在工單或收件匣開啟「設備」、「授權」或「申請人紀錄」，回覆草稿會留在同一頁。客服可查閱設備服役狀態、保全標記及已同步的管理紀錄。連結設備時會再次核對工單版本、設備版本和領用關係，遇到衝突請重新讀取。

從「設定 → 投遞與同步」複製入口網址，可直接使用或放在 SharePoint 快速連結。登入後會回到指定功能。開新工單用 `/?launch=new`，查工單用 `/?launch=tickets`，另外還有 `services`、`equipment` 和 `knowledge`。使用同一組權限和資料庫。管理頁會顯示已設定的登入方式、整合狀態和 Snipe-IT 來源對應數。

**升級提醒**。備份資料庫後再升級。舊版匯入指令已改為先預演再附上該次指紋，請參閱[遷移指南](docs/migration.md)。若來源、目標或領用關係不一致，系統會阻擋套用。

## 三步啟動

1. 在 Linux 或 macOS 安裝 Git、OpenSSL、Docker 和 Docker Compose。

   ```sh
   git clone --branch v0.2.0 https://github.com/teddashh/helpdesk-system.git
   cd helpdesk-system
   ```

2. 執行 `./scripts/setup.sh`。首次啟動會產生隨機密碼，存入只有檔案擁有者能讀寫的 `.env`，再建置容器並等待健康檢查通過。
3. 開啟 [本機登入頁](http://127.0.0.1:3410)，使用 `.env` 裡的 `ADMIN_EMAIL` 與 `ADMIN_PASSWORD` 登入。在「我的帳號」更改密碼，從「人員」建立使用者。初始資料庫沒有範例工單。

執行 `curl -fsS http://127.0.0.1:3410/healthz` 確認服務。使用 `docker compose down` 停止並保留資料，再以 `docker compose up -d --wait` 啟動。刪除資料庫磁碟區會清空所有資料。

## 功能與權限

| 角色或模組 | 可執行的操作 |
| --- | --- |
| 員工服務入口 | 填寫服務表單、申請或撤回設備需求、簽收設備、追蹤及重開工單、評價已完成的服務。 |
| 收件匣 | 同時查看佇列、對話、申請人歷史工單與設備。伺服器搜尋及分頁，支援批次接單與變更優先度。版本衝突時整批取消。 |
| 客服工作區 | 最多 12 個工單分頁，顯示共同編輯者。公開回覆與內部備註分開暫存，每則可附一個 5 MiB 以內的檔案。支援插入文章、套用巨集、關聯工單、分拆回覆及合併同一申請人符合條件的本地工單。 |
| 自動化 | 設定時區、上班時段、假日、首回與結案時限及待回覆暫停計時。可依條件指派個人或團隊中負載最低的成員，處理首回及解決逾時。 |
| 資產管理 | 硬體、授權席位、配件、耗材、零組件借還與配發。管理維修日期、文件、保固、到期、低庫存及直線折舊。耗材領用後不能歸還。 |
| 庫存管理 | 維護製造商、供應商、型號及自訂欄位。批次盤點、變更位置或分類、列印 QR 標籤、匯出篩選後的 CSV。申請人不能核准自己的設備申請。 |
| 知識庫與報表 | 草稿、發布、版本還原、封存及實用度投票。檢視 SLA、客服負載、滿意度和人工確認的設備故障，匯出負載 CSV。 |
| 管理員 | 維護帳號、服務權限、公司、部門、地點及人員歸屬。檢視同步衝突、重試通知、暫停或啟動已設定的連接器。 |

**首次操作**　在「人員」新增申請人，建立硬體後到「服務入口 → 設備申請」發布。用另一個瀏覽器工作階段以員工身分申請。客服核准後由員工簽收，再從設備開工單並於收件匣回覆。

按 **?** 查看快捷鍵。客服與管理員可查看全組織工單及內部備註。預設全天計時。升級時會保留原結案期限，尚無客服公開回覆的未結工單會從升級時開始計算首回期限。

## 從提問到結案

員工在「我的工單 → 新增工單」填寫問題，先查知識庫，再附上檔案並選擇名下設備。服務表單與設備申請在「服務入口」。

客服登入後從「我的工單」開始。上方可切換個人逾期、群組工單、未指派和未讀。「所有工單」包含已解決案件。開啟自己的工單會標記該版本為已讀，新訊息會使工單再度列入未讀。

- 新增時選擇申請人，再篩選設備。可在 `.env` 設定分類建議，例如 `TICKET_CATEGORIES=硬體|軟體|網路`。
- 勾選工單即可指派、複製連結、改變已讀狀態或匯出 CSV。未勾選時匯出本頁。格線可一起儲存多筆優先度及分類，若有版本衝突會取消整批。
- 在對話上方回覆或加內部備註，右側可變更負責人、狀態、優先度及分類。從對話工具列按「工單」返回先前檢視。
- 從側欄直接進入收件匣、知識庫、服務入口、資產、軟體授權及人員。按 **Ctrl+K** 搜尋可存取的案件、設備、人員及頁面。開啟過的工單會留在頁籤列。輸入頁碼後按 Enter 跳頁，手機可在清單上方選擇排序。
- 管理員可從「設定 → [投遞與同步](site/settings-zh-TW.png)」分頁檢查收件異常、寄送失敗及同步紀錄，並重試可重新處理的信件。企業連接器回報無法辨識的申請人時，可核對原始項目與目錄，逐筆確認或撤銷，系統會記錄原因。

啟用郵件轉送及 SMTP 後，新信開單會寄出確認信。直接回信時以 Message-ID、In-Reply-To 和 References 找到原工單。公開回覆可附檔，內部備註不會寄出。管理員可從設定頁重試寄送。

員工可追問並將最近十次提問轉為可編輯的工單。只有按下送出才會建立工單。模型回答保留在知識庫畫面。初裝知識庫是空的。先發布審核過的操作文件。助理最多引用三篇已發布的公開文章，預設顯示本地摘錄。客服按「建議回覆」會帶入標題、問題說明和申請人最新公開留言，核對來源版本後按「插入草稿」，由客服決定是否送出。

如需生成回答，在 `.env` 填入經核准的 OpenAI 相容 HTTPS 服務 `AI_BASE_URL`（例如 `https://model.example.org/v1`）、`AI_MODEL` 及 `AI_KEY`。問題、相關工單文字、追問上下文和文章摘錄會送往該服務。請勿提供密碼。每人每日預設 40 次。管理員可在「[知識庫與 AI](site/limits-zh-TW.png)」停用生成，並設定網頁和 Teams 共用的每日及每月上限。依 UTC 日曆計算，每日留空沿用 `AI_DAILY_LIMIT`，每月填 0 取消月上限。失敗的模型請求也計入額度。逾時、斷線或達上限時改用文章摘錄。系統可參考同一人同一對話 15 分鐘內最近兩次提問，檢索時清除超過 24 小時的提問記錄。

Teams 需另外設定單租戶 Bot，填入 `TEAMS_TENANT_ID`、`TEAMS_BOT_ID`、`TEAMS_BOT_SECRET`，將 HTTPS 的 `/hooks/teams` 設為訊息端點。使用者先綁定 Microsoft 帳號，在個人聊天中詢問知識庫、輸入「開單 螢幕閃爍」、「我的工單」或「回覆 #123 已換線」。重送同一活動不會重複開單。回覆傳遞失敗累計八次後，可從設定頁重試。

在「人員」搜尋員工編號或部門，按數字檢視名下設備與席位。保管資格與登入權限分開管理。硬體總覽可由管理員填理由設定或解除 Legal Hold。解除後才能修改或移轉設備及關聯配發。這項保護涵蓋應用程式的操作，證據封存仍需獨立管理。

## Microsoft Entra 單一登入

1. 註冊單租戶 Web 應用程式，回呼網址使用實際 HTTPS 網址加上 `/auth/entra/callback`。在 ID 權杖加入 [`acct` 選用宣告](https://learn.microsoft.com/en-us/entra/identity-platform/optional-claims-reference)。維持隱含流程關閉。登入會請求 `openid profile email`。
2. 將 RSA 公開憑證上傳到 Entra。把 PEM 格式的 `client.crt` 和 `client.key` 放在版本庫外的專用目錄，限制為應用容器使用者（UID 1000）可讀。在 `.env` 設定 `ENTRA_CERT_DIR` 絕對路徑、`PUBLIC_URL` 的 HTTPS 網址（結尾不加斜線）、`ENTRA_TENANT_ID` 和 `ENTRA_CLIENT_ID`。執行 `docker compose up -d --build --wait app`，確認 `/auth/options` 回傳 `{"entra":true}`。到期前更換憑證，重新建立應用容器。
3. 使用公司成員帳號登入。新使用者預設為申請人。管理員可到「人員」核對身分後調整角色。保留一個啟用中的本機備援管理員。

系統依租戶和物件識別碼核對身分，不會依同名信箱接管帳號。已匯入且沒有密碼的啟用中申請人，請先查核該員工的 Entra 使用者物件識別碼，再到「人員 → 綁定 Microsoft SSO」填入識別碼並重新輸入電子郵件。確認帳號出現 SSO 標記。已綁定帳號由 Microsoft 管理密碼。登出會結束本機工作階段。若要立即撤銷所有服務台工作階段，可在「人員」停用該帳號。

## 資料流與設定

```mermaid
flowchart LR
  UI[React 使用者入口] --> API[Fastify]
  Entra[Microsoft Entra] <-->|選用 OIDC| API
  API <--> DB[(PostgreSQL 工單與資產)]
  Relay[已驗證寄件者的郵件轉送器] --> API
  Teams -->|Bot Connector| API
  API --> KB[Published articles] --> Model[Optional model]
  API <--> Redis
  API -->|即時通知| UI
  DB --> Mail[郵件佇列] --> SMTP
  Source[唯讀 MySQL 副本] --> CLI[匯入工具] --> DB
```

PostgreSQL 保存帳號、對話、附件、資產及稽核紀錄。Redis 只廣播重新整理訊號。每個組織應獨立部署。多人同時編輯時，過期版本會收到 HTTP 409，請重新開啟再修改。

- [設定範本](.env.example) 的 `APP_PORT` 預設為 3410。對外提供服務時，請使用 HTTPS 反向代理，將不含結尾斜線的網址填入 `PUBLIC_URL`，保留 Host 並關閉 `/api/events` 的回應緩衝。
- 收信需受信任的郵件轉送器驗證寄件者並覆寫驗證標頭。設定 `INBOUND_ADDRESS` 與至少 32 字元的隨機 `INBOUND_TOKEN`，透過 HTTPS 將原始 MIME 傳給 `/hooks/mail`。每封上限 10 MiB，最多 10 個附件，每個上限 5 MiB。依 Message-ID 去重及串接回覆。[轉送範例](README.md#email-intake)
- 寄信功能可選用。填入 `SMTP_HOST`、`SMTP_PORT`、`SMTP_FROM`、`SMTP_USER` 和 `SMTP_PASSWORD`。遠端伺服器須支援 TLS。累計八次失敗的工作會顯示在設定頁。
- 先備份，再依[遷移指南](docs/migration.md)對資料庫副本執行預演。僅匯入程序需要 `SNIPE_MYSQL_URL`、`SNIPE_PREFIX` 和 `SNIPE_CUSTOM_FIELDS`。來源密碼、密鑰及檔案不會自動搬移。系統使用獨立資料模型，無法直接執行 Snipe-IT 外掛。

登入後在同源瀏覽器執行下列程式會建立一張真實工單。

```js
const response = await fetch('/api/tickets', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ subject: '外接螢幕', body: '連接擴充座後沒有訊號', priority: 'High' })
})
console.log(response.status, await response.json())
```

## 實測與備份

[開發與備份指令](README.md#verification)使用獨立測試資料庫。備份檔應存放於版本庫外的加密儲存空間，並在獨立資料庫試還原。

Linux、Node.js 24 和 PostgreSQL 17 的本機測試使用已登入的 HTTP 工作階段，初始各有 500 筆工單及資產。分頁測試各有一萬筆，每頁取 25 筆。公開版通過 53 項自動化測試及瀏覽器流程。每項預熱 10 次後依序測量 100 次，包含 JSON 解析及建立工單時的交易和稽核紀錄，不含外部郵件和廣域網路延遲。

下表為 v0.2.0 完整測試後的本機結果。測試機同時執行其他建置，數據僅供參考。

| 操作 | p50 | p95 |
| --- | ---: | ---: |
| GET /api/tickets | 72.95 ms | 124.87 ms |
| GET /api/assets | 18.10 ms | 59.68 ms |
| POST /api/tickets | 8.51 ms | 15.79 ms |
| GET /api/tickets/page?size=25 | 9.77 ms | 16.18 ms |
| GET /api/assets/page?size=25 | 11.13 ms | 17.94 ms |

[MIT 授權](LICENSE)
