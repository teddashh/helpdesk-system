# Local Helpdesk Helper demo

[繁體中文](#本機示範)

From the repository root, run the command below with a local Docker Engine, Docker Compose, OpenSSL and port 3411 available. The first build needs internet access. This script uses the default local Docker socket and a clean environment. It ignores the normal installation’s `.env`, shell credentials and remote Docker contexts.

```sh
./scripts/demo.sh
```

Open [the demo](http://127.0.0.1:3411) in a separate browser profile. Cookies can be shared between ports on the same host. Open `.secrets/local-demo/demo.env` privately for the generated email and password pairs. Use only fictional data. The demo writes to its own PostgreSQL volume and starts without mail, Teams, external models or identity providers configured.

1. Sign in as **Jo Wu** with `AGENT_EMAIL` and `AGENT_PASSWORD`. Open the assigned VPN error E90984 ticket. Check laptop IT-2406 and the **Assistant handoff** article reference. Post a public reply.
2. Sign out and use **Kai Lin** with `REQUESTER_EMAIL` and `REQUESTER_PASSWORD`. Read the reply, then open **Knowledge base**. Ask `VPN setup` or `VPN 設定` and inspect the cited passage. Follow up with `VPN error E90984`. The guide has no evidence for this error.
3. Choose **Create ticket from questions**, edit the text, select IT-2406 and submit. This creates another local ticket. The administrator account uses `ADMIN_EMAIL` and `ADMIN_PASSWORD`.

Run `./scripts/demo.sh down` to stop and keep records. Run `./scripts/demo.sh` again to resume. Run `./scripts/demo.sh reset` to **delete the demo database and generated logins**. Start again for fresh records. Keep the project file in `.secrets/local-demo/` until reset so the script can identify its containers and volume.

## 本機示範

請在專案根目錄執行下列指令。需安裝本機 Docker Engine、Docker Compose 和 OpenSSL，並保留連接埠 3411。首次建置需要網路連線。腳本使用預設本機 Docker 通訊端，不會沿用一般安裝的 `.env`、終端機中的帳密或遠端 Docker 環境。

```sh
./scripts/demo.sh
```

請用獨立的瀏覽器設定檔開啟[本機示範](http://127.0.0.1:3411)，避免同一主機上不同連接埠共用登入 Cookie。請自行查看 `.secrets/local-demo/demo.env` 中產生的帳號與密碼，勿外傳。只使用虛構資料。示範使用獨立的 PostgreSQL 資料卷，初始設定不啟用郵件、Teams、外部模型或外部身分驗證。

1. 使用 `AGENT_EMAIL` 和 `AGENT_PASSWORD` 以客服 **Jo Wu** 登入。打開已指派的 VPN 錯誤 E90984 工單，核對筆電 IT-2406 和「助理轉交」引用的文章，再公開回覆。
2. 登出後，使用 `REQUESTER_EMAIL` 和 `REQUESTER_PASSWORD` 以申請人 **Kai Lin** 登入。閱讀回覆，開啟「知識庫」並詢問 `VPN 設定` 或 `VPN setup`。查看引用段落，再追問 `VPN error E90984`。文章沒有足夠依據回答這個錯誤。
3. 點選「將提問轉成工單」，編輯內容、選擇 IT-2406 並送出。這會在本機新增一張工單。管理員帳密為 `ADMIN_EMAIL` 和 `ADMIN_PASSWORD`。

執行 `./scripts/demo.sh down` 停止服務並保留資料。再次執行 `./scripts/demo.sh` 即可繼續。執行 `./scripts/demo.sh reset` 會**刪除示範資料庫與產生的帳密**。下次啟動時會重新建立範例資料。重設前請保留 `.secrets/local-demo/` 的專案識別檔，讓腳本能辨認本次示範的容器與資料卷。
