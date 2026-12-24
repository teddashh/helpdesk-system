# Import an inventory snapshot from Snipe-IT

[繁體中文](#從-snipe-it-匯入資產)

Use a restored copy of your MySQL or MariaDB database. Give the importer a dedicated read-only account with SELECT on the source schema. Use one source per PostgreSQL installation. Schedule a maintenance window for both preview and apply. Both runs temporarily lock writes to target users, inventory, checkouts, seat positions, catalog, organization memberships and source mappings. Neither run changes the source.

## Before importing

1. Start the application once to initialize PostgreSQL. Check that the target has no conflicting tags. Pause integrations that create assets, including Intune.
2. Back up PostgreSQL to a restricted location. Test the restore in a separate installation.
3. Check your schema against the [Snipe-IT migrations](https://github.com/grokability/snipe-it/tree/4e27ccee2afe3e5176ac801b5f4a07dd652be011/database/migrations). The importer reads available columns from the MySQL catalog and uses UTC for source dates. Confirm the source uses UTC.
4. Set `SNIPE_MYSQL_URL` in your shell using a secret manager. Use the form `mysql://reader:password@db.example.org:3306/snipe?ssl=true`. URL-encode the credentials. Use a trusted CA and `ssl=true` for a remote server. The address must resolve from the application container.
5. If you use a table prefix, export it as `SNIPE_PREFIX`. To import custom fields, set `SNIPE_CUSTOM_FIELDS` to a comma-separated allowlist of reviewed database column names, such as `_snipeit_cost_center_1`. Leave it empty for no custom fields. Check the actual data before including a column.

## Preview and apply

Run the following in the directory containing `compose.yaml`.

```sh
docker compose run --rm --no-deps -e SNIPE_MYSQL_URL -e SNIPE_PREFIX -e SNIPE_CUSTOM_FIELDS app npm run migrate
```

The preview runs the same queries as an import, then rolls back the target transaction. PostgreSQL sequences can advance. Review the JSON counts for users, inventory items, allocations, unavailable seats, historical events, skipped rows, orphan history and accepted custom fields. Compare them with the source. Resolve missing tables, ambiguous emails, duplicate tags or unresolved assignments on the restored copy.

Check `reconciliation.source` against `reconciliation.target`. The target totals cover mapped records after the proposed transaction. The preview counts people, hardware, held devices, licenses, seat capacity, assigned seats and unavailable seats. It checks each source ID, including the person and device assigned to each license, even when the totals agree. A nonzero `differences` count blocks apply. Up to 25 examples identify the source table, row ID and mismatched fields. Resolve differences against the original snapshot. Keep local custody and hold decisions intact. A missing status label blocks preview so hardware cannot silently lose a hold.

Review the preview and backup first. Copy the 64 lowercase hexadecimal characters in the JSON `preview` field to `SNIPE_PREVIEW` below. Apply re-reads the source in a consistent snapshot and repeats the target transaction. It rejects a missing or stale fingerprint and rolls back on failure. Run a new preview if the selected source rows, source location, prefix, custom field list or target inventory and account state change. Skipped sensitive columns are outside this check. The fingerprint checks input consistency only. It grants no permissions.

```sh
read -r SNIPE_PREVIEW
docker compose run --rm --no-deps -e SNIPE_MYSQL_URL -e SNIPE_PREFIX -e SNIPE_CUSTOM_FIELDS app npm run migrate -- --apply "$SNIPE_PREVIEW"
unset SNIPE_MYSQL_URL SNIPE_PREVIEW
```

For a local Node installation, build first and supply `DATABASE_URL` plus the source variables to `npm run migrate` or `npm run migrate -- --apply "$SNIPE_PREVIEW"`.

## What the importer keeps

| Source | Target |
| --- | --- |
| `users` | Match existing accounts by lowercase email without changing privileges or passwords. Create passwordless requester records for other users. Missing or invalid email uses an address under `migration.invalid`. Deleted or deactivated users remain inactive. |
| `suppliers`, `manufacturers`, `models` | Populate the editable catalog, including valid contact emails and model manufacturers. Reuse compatible names. Review `unmatchedCatalog` for skipped definitions. |
| `companies`, `departments`, `locations` | Resolve parent paths before assigning employees. A root without a company uses Snipe-IT. Cycles stop the import. Review `unmatchedNodes` and `unmatchedMemberships`. Existing employee assignments take precedence. |
| `assets`, `models`, `status_labels` | Preserve tags, serials, model, audit dates, status and source identifiers. Resolve category, manufacturer, location, company and supplier names from related tables. |
| `licenses`, `license_seats` | Keep seat capacity, occupied user and device links, and unavailable seats. A license with `reassignable=0` retains returned seats as unavailable. |
| `accessories`, `accessories_checkout` or `accessories_users` | Read both current and earlier checkout schemas. Match users, hardware or locations. |
| `components`, `components_assets` | Preserve the installed quantity from `assigned_qty` per device. |
| `consumables`, `consumables_users` | Keep distributed units. Consumable withdrawals are permanent. |
| `action_logs`, `maintenances` or `asset_maintenances` | Append structured history for mapped inventory. Keep costs, separate expected and actual completion dates and source references where present. |
| `custom_fields` | Import selected unencrypted hardware fields into staff-only details. Encrypted fields and sensitive column names are excluded. |

The importer skips soft-deleted inventory, passwords, license keys, file attachments, free-form notes, role grants, custom field validation rules and application settings. The target has its own IDs and permissions. Preserve your original backup for records outside this mapping.

## Check custody before cutover

Import preserves username, employee number, job title, start date and workplace in a staff-only profile. A non-deleted custodian may receive equipment without having login access. Review assigned users separately from active accounts. A license keeps its registered name, email, expiry and available seats. To open the original hardware or license record from its detail view, pass the trusted legacy base URL as `INVENTORY_ORIGIN` to the app. Keep license keys in the source system.

On first import, Legal Hold locks the hardware after existing allocations have been reconstructed. In Use maps to In service. Spare and Ready to Deploy map to Spare. Retired records become Archived. Repair maps to Out of service. Review Unclassified records individually. The original label stays in the detail fields. A repeat import does not reset an administrator's hold decision.

## Verify and recover

Use this query on the target to compare stock by kind. Inspect a user checkout, device checkout, location checkout, license, component and audit timeline in the application. Run preview again against the same snapshot. New records should be zero.

```sql
SELECT a.kind, count(*) AS items, sum(a.quantity) AS total,
       sum(a.unavailable) AS unavailable, sum(coalesce(l.issued, 0)) AS issued
FROM assets a
LEFT JOIN (SELECT asset_id, sum(quantity) AS issued FROM allocations GROUP BY asset_id) l
ON l.asset_id = a.id
GROUP BY a.kind;
```

`snipe_map` records source table and ID pairs. Replays skip recorded pairs and preserve local edits. Changes or deletions at the source require reconciliation before cutover. Failed imports roll back the target transaction. To reverse a committed import, restore the verified PostgreSQL backup in an isolated environment before redirecting users.

## 從 Snipe-IT 匯入資產

1. 先在隔離環境還原 Snipe-IT 的 MySQL 或 MariaDB 備份。使用唯讀帳號，確認來源時區為 UTC，並核對上表列出的欄位與關聯。每個目標資料庫只能對應一個來源。
2. 啟動應用程式建立資料表後，備份 PostgreSQL 並驗證還原。暫停 Intune 等會新增資產的服務。預演和正式匯入都會暫停目標人員、資產、配發、組織及對應表的寫入，請安排維護時段。
3. 透過安全的環境變數設定 `SNIPE_MYSQL_URL`。遠端連線使用 `?ssl=true`。如有資料表前綴，設定 `SNIPE_PREFIX`。只將已審核的自訂欄位名稱加入 `SNIPE_CUSTOM_FIELDS`，使用逗號分隔。
4. 執行上方第一個 Docker 指令預演。工具會回滾 PostgreSQL 交易，但序號可能前進。核對各類資產、借用數量、停用授權席次及歷史筆數。修正重複資產標籤、重複電子郵件或找不到的配發對象。
   核對 `reconciliation.source` 與 `reconciliation.target` 的人員、設備、保留設備、授權與席次統計。系統會按來源 ID 比對人員、設備、授權、保留狀態和配發對象。即使總量一致，配發對象不同也會阻擋匯入。`differences` 列出差異筆數，`examples` 最多提供 25 筆來源資料表、編號及欄位。查無硬體狀態標籤時會中止預演。請依原始快照核對，保留本地 Legal Hold 和配發決定。
5. 核對備份和結果後，將預演輸出 `preview` 欄位中的 64 個十六進位字元貼到上方 `read` 指令的輸入提示，再執行 `--apply "$SNIPE_PREVIEW"`。正式匯入會重新計算指紋，來源設定、讀取的來源資料或目標庫存及帳號狀態有異動時會停止並回滾，請重新預演。未讀取的敏感欄位不在比對範圍內。使用上方查詢比對庫存，再到介面確認使用者、設備、地點、組件、授權與盤點紀錄。
6. 同一份快照重跑時，工具以 `snipe_map` 略過已建立的對應，保留本地修改。來源後續異動和刪除需另行核對。若需撤銷已完成的匯入，先在隔離環境還原 PostgreSQL 備份，再切換服務。

製造商、供應商、型號會建立可維護的目錄。公司、部門與地點按階層匯入，沒有公司的根節點歸入 Snipe-IT，循環關係會中止。保留既有人員歸屬，請核對 unmatchedCatalog、unmatchedNodes、unmatchedMemberships。預計與實際維修完成日分別儲存。

新帳號預設無密碼，由管理員設定。原有帳號依電子郵件比對，權限不變。已刪除的資產、密碼、產品金鑰、加密欄位、附件、自由文字備註、權限及系統設定均不會複製。請保留原始備份。

## Single hardware pilot

Use an approved offline Snipe-IT hardware export in a protected location. Supply one unwrapped JSON object from a trusted source. Do not put it in this repository. Only one unassigned deployable spare with a source ID, tag, serial, model, explicit null assignment and deletion marker is eligible. Review the original record and custody fields first. The pilot excludes other records, attachments, credentials and custom metadata. It makes no network calls to the inventory service.

```sh
docker compose exec -T app node dist/server/pilot.js preview < "$HARDWARE_EXPORT"
docker compose exec -T app node dist/server/pilot.js apply "$REVIEWED_DIGEST" < "$HARDWARE_EXPORT"
```

The second command takes the exact digest returned by the first. A database lock serializes concurrent applications. Replaying the same plan returns the previous ID. Another pilot is refused. For a later full snapshot, preview again. The importer completes the same local asset in place only if identity, custody and the original version are intact. Missing records, modified serials and local edits block promotion. Reconcile those differences before cutover. Test the restore procedure before either import.

## 單筆硬體試匯

以受保護的離線匯出檔設定 `HARDWARE_EXPORT`，內容為一筆 Snipe-IT 硬體 JSON 物件。先核對來源編號、標籤、序號、型號、可配發狀態及保全欄位。僅允許未借出的備機，領用人及刪除時間必須明確為空值。用上方指令預覽，將核准的摘要設為 `REVIEWED_DIGEST` 後才執行。試匯不寫回來源、不帶入密碼或自訂欄位。相同摘要可安全重送，第二台設備會被拒絕。未來完整匯入會在原紀錄補登其餘欄位與領用資料。來源遺失、身分、序號、領用或本機版本變動時會中止，須先核對差異。
