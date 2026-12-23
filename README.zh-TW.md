# Relay Desk 工單與 IT 資產管理

[English](README.md) · [互動導覽](https://teddashh.github.io/helpdesk-system/) · [Snipe-IT 遷移指南](docs/migration.md#從-snipe-it-匯入資產)

Relay Desk 讓同一個組織的員工與 IT 人員共用工單和設備履歷。從工單可以查到使用者領用的設備，從設備也能找到相關報修紀錄。介面可切換繁體中文與英文。

![工單佇列與對應資產](site/queue-zh-TW.png)

## 三步啟動

1. 在 Linux 或 macOS 安裝 Git、OpenSSL、Docker 和 Docker Compose。

   ```sh
   git clone --branch v0.1.0 https://github.com/teddashh/helpdesk-system.git
   cd helpdesk-system
   ```

2. 執行 `./scripts/setup.sh`。首次啟動會產生隨機密碼，存入只有檔案擁有者能讀寫的 `.env`，再建置容器並等待健康檢查通過。
3. 開啟 [本機登入頁](http://127.0.0.1:3410)，使用 `.env` 裡的 `ADMIN_EMAIL` 與 `ADMIN_PASSWORD` 登入。在「我的帳號」更改密碼，從「人員」建立使用者。初始資料庫沒有範例工單。

執行 `curl -fsS http://127.0.0.1:3410/healthz` 確認服務。使用 `docker compose down` 停止並保留資料，再以 `docker compose up -d --wait` 啟動。刪除資料庫磁碟區會清空所有資料。

## 功能與權限

| 角色或模組 | 可執行的操作 |
| --- | --- |
| 申請人 | 提單、查看自己的工單及配發設備、關閉或重開工單、附加單一 5 MiB 以內檔案、閱讀公開文章。 |
| 客服人員 | 檢視全組織工單、依負責人或到期時間篩選、指派、插入知識庫文章、寫內部備註及關聯資產。 |
| 資產管理 | 管理硬體、授權、配件、耗材與零組件。支援借還、批次盤點、QR 標籤及 CSV 匯出。耗材領用後不能歸還。 |
| 管理員 | 維護帳號、角色及各優先級的 SLA 時數，檢查郵件及整合服務狀態。 |

使用 **?** 查看快捷鍵。公開回覆會重開已結案或關閉的工單。內部備註及附件只供客服與管理員查看。SLA 以連續小時計算，包含假日。清單在瀏覽器內搜尋與分頁，大量匯入前應先用預期的資料量試跑。

## 資料流與設定

```mermaid
flowchart LR
  UI[React 使用者入口] --> API[Fastify]
  API <--> DB[(PostgreSQL 工單與資產)]
  API <--> Redis
  API -->|即時通知| UI
  DB --> Mail[郵件佇列] --> SMTP
  Source[唯讀 MySQL 副本] --> CLI[匯入工具] --> DB
```

PostgreSQL 保存帳號、對話、附件、資產及稽核紀錄。Redis 只廣播重新整理訊號。每個組織應獨立部署。多人同時編輯時，過期版本會收到 HTTP 409，請重新開啟再修改。

- [設定範本](.env.example) 的 `APP_PORT` 預設為 3410。對外提供服務時，請使用 HTTPS 反向代理，將不含結尾斜線的網址填入 `PUBLIC_URL`，保留 Host 並關閉 `/api/events` 的回應緩衝。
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

Linux、Node.js 24 和 PostgreSQL 17 的本機測試使用已登入的 HTTP 工作階段，初始各有 500 筆工單及資產。每項預熱 10 次後依序測量 100 次，包含 JSON 解析及建立工單時的交易和稽核紀錄，不含外部郵件和廣域網路延遲。

| 操作 | p50 | p95 |
| --- | ---: | ---: |
| 讀取工單清單 | 9.89 ms | 12.20 ms |
| 讀取資產清單 | 10.77 ms | 15.75 ms |
| 建立工單 | 33.31 ms | 41.67 ms |

[MIT 授權](LICENSE)
