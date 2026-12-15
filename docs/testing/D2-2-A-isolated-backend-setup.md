# D2-2-A 獨立測試 Backend 建置文件

狀態：建置材料。第 1 子工作包依 HEAD `81c8bb4ccdbaad28da9d4910975fcebcb76393db` 撰寫；P1–P4 依 HEAD `955c6935caf0d586f729d458a383e5443c16dd91`、審查後修正依 HEAD `2fb6071576265c87e8ffd5271c4675b5a3f89eb7` 的檔案修正測試資料腳本、防呆檢查、預檢指令與本文件。

**本文件與相關檔案只是材料準備。獨立的測試 Backend 與登入租戶尚未建立，也沒有任何一項在真實環境驗證過。** 撰寫與修訂過程沒有建立或連線任何 Backend，沒有執行任何 SQL、建置檔或測試資料腳本，沒有登入，也沒有讀取任何 secret 的值。本文件中的指令除非標明「已在本機以記憶體資料測試」，一律未在 Lovable Cloud 或任何 Backend 上執行過。

**環境取得方式未定案**：以 Remix 建立第二個 Lovable 專案的嘗試被平台以「This app uses Lovable Auth, which is not available in the destination workspace」擋下，原因與 Remix 對 Lovable Auth 的相容性仍待 Lovable Support 確認。本文件凡提到「測試 Backend」之處，都不預設它是 Remix、另一個 Lovable 專案或自行建立的 Project。

標記說明：

- **[已證實]** 由 repository 的程式碼或檔案直接證實。
- **[待驗證]** 需要測試 Project 建立後才能驗證。
- **[人工]** 需要使用者在帳戶或設定畫面手動操作。
- **[BLOCKED]** 目前無法由 repository 證實，未解除前不得進行依賴它的步驟。

---

## 1. 目標與架構

正式環境（不可觸碰）：

- Backend Project Ref：`yhscqlflqsshieosknbq`。出現位置只有 `supabase/config.toml` 第 1 行與平台管理的 `.env`。[已證實]
- 預覽與已發佈的應用程式共用這一個 Backend。[已證實，專案設定]

測試環境（待建立）：

```text
正式                                  測試（全新、互不相通）
------------------------------        ------------------------------
應用程式（預覽／發佈）                 測試環境（取得方式待確認）
  │ 平台注入的環境變數                   │ 測試環境自己的設定
  ▼                                     ▼  登入測試前先通過預檢指令
Backend yhscqlflqsshieosknbq          Backend <測試 Project Ref>
登入租戶（正式）                       登入租戶（測試專用）
真實帳號、示範資料                     僅虛構資料 + 測試者自有的測試帳號
```

隔離原則：

1. 測試環境的任何設定都不寫入正式環境讀取的位置（`.env`、`supabase/config.toml`、平台 Secrets）。
2. 任何登入測試之前必須先通過預檢指令（第 9 節）。
3. 不複製正式資料、正式人員、正式 Session。

---

## 2. Repository 盤點結果

### 2.1 資料庫建置檔 [已證實]

位置：`drizzle/migrations/`。排序依據：`drizzle/migrations/meta/_journal.json` 的 `idx`（0–8），與檔名前綴、`when` 時間戳三者一致。

| 順序 | 檔名                                              | SHA-256（前 16 碼） | 內容                                                                                                                                                                                   | 標記                                         |
| ---- | ------------------------------------------------- | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| 0    | `0000_create_core_schema.sql`                     | `8742ba77bb9326c8`  | 型別 `app_role`；9 張資料表與索引；授權；RLS；5 個輔助函式；18 條政策；`tasks_before_write` 觸發器；`save_member`、`delete_member`、`decide_suggestion`、`link_user_account`；示範資料 | 可套用；含示範資料（見 2.4）                 |
| 1    | `0001_tighten_function_and_table_privileges.sql`  | `f6d0ec50560736da`  | 收回 `anon` 與多餘的 `authenticated` 權限；最後一行把示範人員 `…00b1` 的 `auth_user_id` 清空                                                                                           | 可套用（最後一行在全新資料庫是無作用的更新） |
| 2    | `0002_restrict_positions_writes_to_admins.sql`    | `f3df0a573dd23304`  | 職位寫入政策改為僅管理者                                                                                                                                                               | 可套用                                       |
| 3    | `0003_add_ai_analyze_permission.sql`              | `71e27d25fdf5c233`  | 職位權限檢查加入 `ai_analyze`                                                                                                                                                          | 可套用                                       |
| 4    | `0004_create_agent_runs.sql`                      | `a2c2c8cad2362bff`  | `agent_runs`、索引、`agent_runs_guard_update` 觸發器                                                                                                                                   | 可套用                                       |
| 5    | `0005_create_agent_run_companies_and_keys.sql`    | `27c9ba616c394c8b`  | `agent_run_companies`、`agent_run_keys`                                                                                                                                                | 可套用                                       |
| 6    | `0006_create_agent_procedures.sql`                | `5316ebe1bad4ed53`  | 兩張表加 `agent_run_id`；紀錄動作加入 `resolved`；3 個內部輔助函式；`can_view_agent_run` 與兩條讀取政策；四個寫入程序                                                                  | 可套用；必須在 0004、0005 之後               |
| 7    | `0007_fix_start_agent_run_unnest.sql`             | `6be97e3b502ce35c`  | 以 `CREATE OR REPLACE` 修正 `start_agent_run`                                                                                                                                          | 可套用；必須在 0006 之後                     |
| 8    | `0008_add_clean_stale_deactivated_agent_runs.sql` | `74e59e5f6f036247`  | `clean_stale_deactivated_agent_runs`                                                                                                                                                   | 可套用                                       |

完整雜湊以 `sha256sum drizzle/migrations/*.sql` 重新計算比對；0008 的完整值為
`74e59e5f6f03624790a6deaa94139fe9a4d39524a38affee37a7583b70b719d7`。

`drizzle/schema.ts` 與 `meta/*_snapshot.json` 都是空的（平台產生、刻意留白），不能用來重建結構；唯一的結構來源是上表九個 SQL 檔。[已證實]

### 2.2 建置檔對外部物件的依賴 [已證實]

| 依賴                                              | 出現位置                                  | 全新 Project 是否具備                  |
| ------------------------------------------------- | ----------------------------------------- | -------------------------------------- |
| `auth.uid()`                                      | 0000（13 處）、0002（4 處）、0006（1 處） | 結構上具備；回傳值是否為登入者，見 B-1 |
| 角色 `anon`、`authenticated`、`service_role`      | 全部檔案                                  | 標準角色，具備 [待驗證]                |
| `gen_random_uuid()`                               | 0000、0004                                | PostgreSQL 內建，具備                  |
| 擴充套件、Storage、Realtime、排程、`vault`、`net` | 無任何引用                                | 不需要                                 |

建置檔內沒有 `CREATE EXTENSION`，沒有 Storage bucket 或政策，沒有 Realtime 設定。

### 2.3 Repository 中不存在的項目 [已證實]

- Edge Functions：`supabase/` 內只有 `config.toml`，沒有 `functions/`。
- Storage bucket：無。
- 獨立的 seed 檔：無（示範資料寫在 0000 內）。
- 資料庫層的 Auth hook：無。登入掛鉤在應用程式端（見 2.5）。

### 2.4 資料 [已證實]

- 0000 第 428–505 行寫入示範資料：5 間機構、5 個職位、5 位人員、角色、公司關聯、14 項任務、建議、核准與紀錄。
- 人員電子郵件全部是 `@example.com`（5 筆），姓名與機構名稱為虛構。
- 任務日期以套用當天的 `current_date` 計算，所以測試環境的日期會與正式環境不同。

### 2.5 登入與 Session（應用程式端）[已證實]

- 登入只使用 Lovable Auth：`src/integrations/auth/auth.server.ts`，設定值 `AUTH_SETUP = "lovable-auth"`（`src/integrations/auth/setup.ts`，註明與本專案的登入設定綁定，不可更改）。
- 登入掛鉤 `hooks.session.create.before` 呼叫 `linkMemberAccount`（`src/lib/member-link.server.ts`），以 service role 執行 `link_user_account`，依電子郵件把登入帳號寫入 `users.auth_user_id`。
- 資料請求帶的是 Lovable Auth 簽發、對象為 `https://cloud-proxy.lovableapis.com` 的權杖（`src/integrations/supabase/auth-factory.server.ts` 第 2、34–36 行；`cloud-audience.ts`）。
- `auth.uid()` 在正式環境等於 Lovable Auth 的使用者 ID；登入者不會出現在 `auth.users`。

---

## 3. 完整性分析：九個檔案能否重建空白測試 Project

結論：靜態檢查沒有發現會讓九個檔案在全新 Project 上失敗的語法或順序問題，但沒有執行過，屬於 [待驗證]。另有下列缺口，九個檔案本身補不起來。本文件不改寫任何既有檔案。

| 編號 | 缺口                                      | 原因與依據                                                                                                              | 標記                  |
| ---- | ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | --------------------- |
| G-1  | `sandbox_exec` 的 INSERT 收回不在建置檔內 | 根目錄 `AGENTS.md` 明定該收回以資料變更工具執行、不寫成建置檔。該角色是否存在取決於測試 Backend 的類型                  | [待驗證]              |
| G-2  | 沒有任何真實管理者                        | 九個檔案只建立示範人員。正式環境的第一位管理者不在建置檔內，也不得複製。測試管理者由第 6 節的測試資料腳本建立           | [人工]                |
| G-7  | 示範資料是否存在                          | 示範資料寫在 0000 內。平台為另一個專案建立結構時是否重新執行建置檔未確認；測試資料腳本已不依賴示範資料                  | [待驗證]              |
| G-3  | 預設權限可能不同                          | 新 Project 對 `public` 新資料表的預設授權可能與正式 Project 建立時不同。0001、0004、0005 有明確收回，但結果需以查詢核對 | [待驗證]              |
| G-4  | 沒有套用紀錄表                            | 正式環境的套用紀錄由平台維護。以 psql 逐檔套用不會產生紀錄，需手動記錄檔名、雜湊與時間                                  | [人工]                |
| G-5  | 資料庫版本                                | 正式環境為 PostgreSQL 17（先前唯讀複查的結果）。測試 Project 應選相同主版本                                             | [人工]                |
| G-6  | 產生的型別檔                              | `src/integrations/supabase/types.ts` 反映正式結構。測試結構由同樣九個檔案建立，預期相同，不需重新產生                   | [待驗證]              |
| B-1  | 登入權杖在獨立 Backend 上是否被接受       | 見第 5 節                                                                                                               | [BLOCKED]             |
| B-2  | `drizzle.config.ts` 的連線變數            | 見第 4.3 節                                                                                                             | [BLOCKED]（禁止使用） |

---

## 4. 套用順序與方法

### 4.1 前置需求 [人工]

1. 一個全新的測試 Backend，Project Ref 不是 `yhscqlflqsshieosknbq`，PostgreSQL 17。
2. 測試 Backend 的資料庫連線字串，只存在執行套用的那台機器，不進 repository。
3. 六個測試者自有、可收信的測試電子郵件（第 6 節）。
4. 測試專用的登入設定（第 5 節）。

### 4.2 套用步驟 [待驗證]

以下 psql 指令只適用於能取得資料庫連線字串的 Backend，未執行過。Lovable Cloud 不提供資料庫密碼；若測試環境是另一個 Lovable 專案，本節不適用，改以第 7 節的只讀查詢核對平台建立的結構。

每一步之前先確認連線目標：

```sql
select current_database(), current_user, version();
-- 並以測試 Backend 的設定畫面核對 Project Ref，確認不是 yhscqlflqsshieosknbq
```

依 `_journal.json` 的順序逐檔套用，每檔一個交易，任何錯誤立即停止：

```text
psql "<測試連線字串>" -v ON_ERROR_STOP=1 -1 -f drizzle/migrations/0000_create_core_schema.sql
psql "<測試連線字串>" -v ON_ERROR_STOP=1 -1 -f drizzle/migrations/0001_tighten_function_and_table_privileges.sql
psql "<測試連線字串>" -v ON_ERROR_STOP=1 -1 -f drizzle/migrations/0002_restrict_positions_writes_to_admins.sql
psql "<測試連線字串>" -v ON_ERROR_STOP=1 -1 -f drizzle/migrations/0003_add_ai_analyze_permission.sql
psql "<測試連線字串>" -v ON_ERROR_STOP=1 -1 -f drizzle/migrations/0004_create_agent_runs.sql
psql "<測試連線字串>" -v ON_ERROR_STOP=1 -1 -f drizzle/migrations/0005_create_agent_run_companies_and_keys.sql
psql "<測試連線字串>" -v ON_ERROR_STOP=1 -1 -f drizzle/migrations/0006_create_agent_procedures.sql
psql "<測試連線字串>" -v ON_ERROR_STOP=1 -1 -f drizzle/migrations/0007_fix_start_agent_run_unnest.sql
psql "<測試連線字串>" -v ON_ERROR_STOP=1 -1 -f drizzle/migrations/0008_add_clean_stale_deactivated_agent_runs.sql
```

套用前以 `sha256sum` 核對九個檔案與第 2.1 節一致，並記錄每檔的套用時間（G-4）。

### 4.3 禁止的套用方式 [BLOCKED]

不得以 `drizzle-kit` 或 `drizzle.config.ts` 套用到測試環境。該設定從 `LOVABLE_DB_MIGRATION_URL` 取得連線，這個變數由平台提供，其指向無法在不讀取值的情況下確認；若它指向正式資料庫，指令會直接作用於正式環境。

---

## 5. 登入設定

### 5.1 必須分開的部分

測試環境需要自己的登入租戶。若測試執行程序使用正式的 `LOVABLE_AUTH_TENANT_ID`、`LOVABLE_AUTH_CLIENT_ID`、`LOVABLE_AUTH_CLIENT_SECRET`、`LOVABLE_AUTH_SECRET`，測試登入的就是正式帳號，Session Cookie 也能在兩個環境間通用。這不符合完整隔離。[已證實：登入套件由這四個變數決定租戶與 Cookie 簽章]

### 5.2 B-1：獨立 Backend 是否接受登入權杖 [BLOCKED]

- 應用程式送往 Backend 的是 Lovable Auth 簽發的權杖，不是 Backend 自己簽發的權杖。
- 正式環境中 `auth.uid()` 能得到登入者 ID，是平台為本專案的 Backend 做好的設定；這個設定不在 repository 內。
- 在使用者自行建立的 Supabase Project 上，是否能設定成接受這種權杖、設定值是什麼，repository 與目前可查的平台說明都沒有答案。
- 若不被接受，所有以 `auth.uid()` 為基礎的 RLS、`has_permission`、`user_company_ids`、`can_view_agent_run` 在測試環境都會把登入者當成未登入，測試結果不能代表正式行為。

解除方式（擇一，需外部確認，本文件不猜測）：

1. 確認獨立的 Supabase Project 可設定為信任測試登入租戶簽發的權杖，並取得設定步驟。
2. 改以另一個 Lovable 專案承載測試環境。官方文件說 Remix 有自己的 Backend、不複製資料列與使用者，但本專案的 Remix 被平台擋下（見文件開頭），**Remix 相容性仍待 Lovable Support 確認**；登入租戶是否為全新也未證實。Lovable Cloud 不提供資料庫密碼，所以這條路不能用 psql：第 4.2 節的套用指令不適用，結構由平台處理的方式尚未確認，示範資料是否存在也未確認。

在 B-1 解除前，可以先完成第 4 節的結構建置與第 7 節的結構驗收，但不得進行任何登入測試。

### 5.3 需要人工確認的登入設定 [人工]

- 測試租戶允許的回呼來源只包含測試執行位置，不包含正式網址。
- 測試租戶內只建立測試帳號。
- 測試帳號的電子郵件與第 6 節填入腳本的六個地址一致，登入時才會由 `link_user_account` 連結。
- 建立測試帳號屬於「建立 Auth 使用者」，需要獨立授權（第 14 節）。

---

## 6. 測試資料

檔案：`docs/testing/d2-2-a-test-seed.sql`。**從未在任何資料庫執行過。** 已做的只有三件事：文字層面的靜態檢查（`src/test/d2-seed-static.test.ts`）、不連資料庫的語法解析（整個檔案解析為 1 個陳述式，區塊內的陳述式語法可解析），以及第 6.6 節所列的運算式寫法確認。腳本對真實資料表的行為（欄位型別比對、限制、權限）**沒有驗證**。能否在 Lovable Cloud 的 SQL 執行工具中執行、由哪個資料庫角色執行、該角色是否有寫入權限，都是 [待驗證]。

### 6.1 原則

- 全部為虛構資料。唯一的真實值是六個測試帳號的電子郵件，檔案內只有佔位符。
- 純 SQL、單一 `DO` 區塊：不需要 psql，不使用任何變數語法；整個區塊是一個陳述式，全部寫入或全部不寫入。
- 不回傳資料列、不輸出任何值；八個拒絕訊息都是固定文字，不含電子郵件或任何資料值。
- 不建立登入帳號，不呼叫 `link_user_account` 或任何程序，不變更資料表、政策、函式或觸發器。
- 不依賴 0000 的示範資料：測試機構由腳本自己建立。
- **沒有任何 DELETE，也沒有 `ON CONFLICT`。** 所有檢查都在第一個寫入之前完成。

### 6.2 建立的資料

| 類型     | ID 結尾 | 內容                                                                                                        |
| -------- | ------- | ----------------------------------------------------------------------------------------------------------- |
| 標記機構 | `…d2c0` | 「D2 測試環境標記（非真實公司）」，停用，沒有任何工作                                                       |
| 機構     | `…d2c1` | D2 測試診所甲（虛構）                                                                                       |
| 機構     | `…d2c2` | D2 測試診所乙（虛構）                                                                                       |
| 機構     | `…d2c3` | D2 測試公司丙（虛構）；除管理者外沒有任何測試人員                                                           |
| 職位     | `…d2a1` | D2 測試分析員：`ai_analyze`、`log_view`                                                                     |
| 職位     | `…d2a2` | D2 測試檢視員：`log_view`                                                                                   |
| 職位     | `…d2a3` | D2 測試管理類人員：`task_edit`、`task_delete`、`member_manage`、`ai_approve`、`log_view`，沒有 `ai_analyze` |

| 人員             | ID 結尾 | 角色  | 職位       | 機構                                   | 測試目的                                                                               |
| ---------------- | ------- | ----- | ---------- | -------------------------------------- | -------------------------------------------------------------------------------------- |
| 測試管理者       | `…d2b1` | admin | 檢視員     | 無關聯（管理者依既有規則可讀全部機構） | 只用於管理者路徑。管理者依 `has_permission` 擁有全部權限，**不得用來驗證任何拒絕情境** |
| 測試分析員       | `…d2b2` | user  | 分析員     | 甲、乙                                 | 有 `ai_analyze` 的一般路徑；丙不在範圍內，用於跨機構拒絕                               |
| 測試檢視員       | `…d2b3` | user  | 檢視員     | 甲、標記                               | 沒有 `ai_analyze` 的拒絕；登入後讀取標記機構                                           |
| 測試停用人員     | `…d2b4` | user  | 分析員     | 甲                                     | 停用帳號的拒絕                                                                         |
| 測試無公司分析員 | `…d2b5` | user  | 分析員     | 無                                     | 有權限但沒有機構的拒絕                                                                 |
| 測試管理類人員   | `…d2b6` | user  | 管理類人員 | 甲、乙、標記                           | 有管理類權限但沒有 `ai_analyze` 的拒絕，不依賴管理者角色                               |

共 13 個固定 ID（4 間機構、3 個職位、6 位人員）、6 筆角色、8 筆公司關聯。

標記機構只關聯到沒有 `ai_analyze` 的測試人員，所以不會進入任何非管理者帳號的分析範圍。管理者的範圍一定包含它；分析流程是否排除停用機構未確認。

誰讀得到測試機構：依既有 RLS，只有被關聯的測試人員與管理者。腳本沒有放寬任何人的權限。在全新的測試資料庫中，示範人員沒有連結任何登入帳號，所以實際能登入讀取的只有測試帳號 [待驗證]。

腳本不建立任務。兩個開關關閉時不需要任務資料；之後若要測試分析內容，另行準備並另行授權。

### 6.3 所有權判定與重複執行

資料表沒有可以記錄「這一列由本腳本建立」的欄位，腳本也不得新增欄位。因此腳本不以「ID 相同」當作所有權，只在下列兩種情況寫入，其餘一律拒絕、整筆不寫入：

| 情況     | 條件                                                                                                                                                                                                          | 寫入內容                                                                                            |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| 全新     | 13 個固定 ID 一個都不存在，六位人員的 ID 也沒有任何角色或公司關聯                                                                                                                                             | 以單純的 INSERT 寫入全部資料。期間若有相同 ID 或唯一鍵的資料列出現，INSERT 失敗、整筆回復，不會覆寫 |
| 完全相符 | 13 個固定 ID 全部存在；每一列的內容與本腳本寫入的完全相同（機構：名稱、類型、啟用；職位：名稱、權限；人員：姓名、職位、啟用）；六位人員的角色恰好是本腳本的 6 筆、公司關聯恰好是本腳本的 8 筆，沒有多也沒有少 | 只更新電子郵件有變動的人員：寫入新地址，並把該人員的 `auth_user_id` 清為空值                        |

- 相同地址重跑：屬於「完全相符」，沒有任何資料列被更新。
- 某位人員的地址改了再重跑：只有該人員被更新，舊帳號的登入連結不保留；下次登入時重新連結。
- 「完全相符」是內容比對，不是來源證明：若有另一筆資料恰好使用相同的固定 ID 且內容完全相同，腳本無從分辨。這種情況下腳本能做的唯一變更是改寫那六位人員的電子郵件並清空登入連結。這是在不新增欄位的前提下的殘餘限制。

拒絕（不寫入任何資料）的碰撞情況：

- 固定 ID 只存在一部分。
- 任一固定 ID 的資料列內容與本腳本不同（例如測試人員被改了職位、姓名或啟用狀態）。
- 六位人員身上有本腳本以外的角色或公司關聯，或缺少本腳本的角色或關聯。
- 測試職位名稱已被其他職位使用（職位名稱有唯一限制）。
- 測試地址已被其他人員使用（電子郵件有唯一索引）。

被拒絕後若要重建：先依第 12 節清理，再重新執行。腳本的定義若日後修改，既有的測試資料會被判定為「不相符」，同樣需要先清理。

兩位測試人員互換地址的重跑可能在更新途中撞到電子郵件的唯一索引而整筆失敗；屆時分兩次執行。[待驗證]

### 6.4 執行前檢查（執行本身需要獨立授權）

1. 預檢指令通過（第 9 節）。
2. 以只讀查詢確認連線目標是測試 Backend（第 11 節第 1、2 步）。
3. 記錄各資料表的列數作為基準（第 11 節第 5 步）。
4. 在**私人副本**中把「TEST ACCOUNT E-MAILS」區塊的六個佔位符換成測試帳號的電子郵件。副本不得提交到 repository；電子郵件不得貼到任何對話或 AI 工具。
5. 整個檔案作為一個陳述式執行。

### 6.5 腳本自己的停止條件

依檢查順序，任何一項成立即拒絕：

1. 六個佔位符有任何一個未替換。
2. 有地址格式不正確。
3. 六個地址有重複。
4. 資料庫內有「非示範（`@example.com`）、非固定測試 ID」的人員。這只是第二層防護：正式資料庫是否會被它擋下沒有查證過，不能取代第 6.4 節第 2 步。
5. 測試地址已被其他人員使用。
6. 測試職位名稱已被其他職位使用。
7. 固定 ID 不存在，但六位人員的 ID 上有角色或公司關聯。
8. 固定 ID 存在但不是「完全相符」（第 6.3 節）。

### 6.6 驗證範圍

- 已做：靜態測試；語法解析；在一個暫時的本機 PostgreSQL 17 程序（不對外連線、沒有任何專案資料表、檢查後已移除）以只讀查詢確認「`unnest(...) as x(email)` 搭配 `x.email` 的 LIKE、正規表示式與 `count(distinct ...)`」可以解析並得到預期的列數。
- 未做：沒有建立任何資料表，沒有執行建置檔，沒有執行腳本本身。腳本中的資料表欄位比對、`role::text` 比對、`s.role::public.app_role` 轉型、陣列比對、限制與權限，都沒有在真實結構上驗證。**不可視為已確認可執行。** 完整的語意驗證需要在一個有相同結構的資料庫上實際執行，屬於另行授權的項目。

測試帳號的六個電子郵件對應測試登入租戶內的六個測試帳號，由測試者自行建立與保管。檔案中的佔位符格式為 `replace-<角色>@d2-seed-placeholder.invalid`。

---

## 7. RLS、RPC 與 Storage 的驗收查詢（建立後執行）[待驗證]

以下只讀取系統目錄，在測試 Backend 上執行，結果與預期不符即停止。

```sql
-- 資料表與 RLS：預期 12 張，全部 rowsecurity = true
select tablename, rowsecurity from pg_tables where schemaname = 'public' order by 1;

-- 政策：預期 20 條（0000 的 18 條，0002 置換 3 條後仍為 18，加上 0006 的 2 條）
select tablename, policyname, cmd, roles from pg_policies where schemaname = 'public' order by 1, 2;

-- 函式：預期 20 個；核對 SECURITY DEFINER 與 search_path
select p.proname, p.prosecdef, p.proconfig
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' order by 1;

-- 函式執行權：agent 寫入程序與 link_user_account 只應有 service_role
select routine_name, grantee, privilege_type
from information_schema.routine_privileges
where routine_schema = 'public' order by 1, 2;

-- 資料表權限：anon 應為 0 筆；agent_run_keys 對 authenticated、service_role 應為 0 筆
select table_name, grantee, privilege_type
from information_schema.table_privileges
where table_schema = 'public' and grantee in ('anon', 'authenticated', 'service_role', 'sandbox_exec')
order by 1, 2, 3;

-- 觸發器：預期 agent_runs_guard_update（UPDATE）與 tasks_before_write（INSERT、UPDATE）
select event_object_table, trigger_name, event_manipulation
from information_schema.triggers where trigger_schema = 'public' order by 1, 2, 3;
```

預期的 12 張資料表：`agent_logs`、`agent_run_companies`、`agent_run_keys`、`agent_runs`、`ai_suggestions`、`approvals`、`companies`、`positions`、`tasks`、`user_companies`、`user_roles`、`users`。

預期的 20 個函式：`agent_actor_company_ids`、`agent_actor_has_permission`、`agent_runs_guard_update`、`can_view_agent_run`、`clean_stale_deactivated_agent_runs`、`complete_agent_run`、`current_user_id`、`decide_suggestion`、`delete_member`、`fail_agent_run`、`has_permission`、`has_role`、`is_valid_date`、`link_user_account`、`resolve_unknown_agent_run`、`save_member`、`start_agent_run`、`tasks_before_write`、`user_company_ids`、`visible_user_ids`。

Storage：不需要任何 bucket 或政策。Realtime、排程、Edge Functions：不需要。

G-1：若測試 Backend 存在 `sandbox_exec` 角色，上面的權限查詢必須顯示它對 `public` 任何資料表都沒有 INSERT；若有，需比照正式環境的作法收回後再驗證一次實際被拒絕的寫入。

---

## 8. 環境變數名稱對照（只列名稱與用途）

本節沒有讀取任何值。

| 變數名稱                                                                                                                        | 讀取位置                                              | 用途                                              | 測試環境                                                  |
| ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------- | --------------------------------------------------------- |
| `SUPABASE_URL`                                                                                                                  | `auth-middleware.ts`、`client.ts`、`client.server.ts` | 伺服器端 Backend 位址                             | 必須指向測試 Project                                      |
| `SUPABASE_PUBLISHABLE_KEY`                                                                                                      | `auth-middleware.ts`、`client.ts`                     | 伺服器端公開金鑰                                  | 測試 Project 的金鑰                                       |
| `SUPABASE_SERVICE_ROLE_KEY`                                                                                                     | `client.server.ts`                                    | service role（`link_user_account` 與 agent 程序） | 測試 Project 的金鑰                                       |
| `VITE_SUPABASE_URL`                                                                                                             | `client.ts`                                           | 瀏覽器端 Backend 位址（建置時寫入）               | 必須指向測試 Project                                      |
| `VITE_SUPABASE_PUBLISHABLE_KEY`                                                                                                 | `client.ts`                                           | 瀏覽器端公開金鑰（建置時寫入）                    | 測試 Project 的金鑰                                       |
| `SUPABASE_PROJECT_ID`、`VITE_SUPABASE_PROJECT_ID`                                                                               | `.env`（`src` 內無引用）                              | Project Ref                                       | 預檢必填，必須等於測試 Ref                                |
| `LOVABLE_AUTH_TENANT_ID`、`LOVABLE_AUTH_CLIENT_ID`、`LOVABLE_AUTH_CLIENT_SECRET`、`LOVABLE_AUTH_SECRET`                         | 登入套件（`@lovable.dev/lovable-auth-js`）            | 登入租戶與 Cookie 簽章                            | 測試租戶專用值                                            |
| `VITE_LOVABLE_AUTH_TENANT_ID`、`VITE_LOVABLE_AUTH_CLIENT_ID`                                                                    | `.env`（瀏覽器端登入）                                | 瀏覽器端登入設定                                  | 測試租戶專用值                                            |
| `LOVABLE_AUTH_BASE_URL`、`LOVABLE_AUTH_TRUSTED_ORIGINS`、`LOVABLE_AUTH_SERVICE_CLIENT_ID`、`LOVABLE_AUTH_SERVICE_CLIENT_SECRET` | 登入套件（選用）                                      | 登入基底網址、信任來源、服務憑證                  | 視測試租戶需要；是否已設定未確認                          |
| `LOVABLE_API_KEY`                                                                                                               | AI 套件（`src` 內無直接引用）                         | AI Gateway                                        | D2-2 不呼叫 AI；存在時預檢會提示                          |
| `LOVABLE_CRON_SECRET`、`LOVABLE_CRON_SECRET_PREVIOUS`                                                                           | `cron-auth.ts`                                        | 排程驗證                                          | 不需要                                                    |
| `LOVABLE_DB_MIGRATION_URL`                                                                                                      | `drizzle.config.ts`                                   | 平台套用建置檔的連線                              | 不得使用（B-2）                                           |
| `SUPABASE_DB_URL`                                                                                                               | 無（`AGENTS.md` 禁止應用程式使用）                    | 資料庫直連                                        | 不得提供給應用程式                                        |
| `SUPABASE_ANON_KEY`、`SUPABASE_JWKS`、`SUPABASE_PUBLISHABLE_KEYS`、`SUPABASE_SECRET_KEYS`                                       | 平台 Secrets（`src` 內無引用）                        | 平台用途                                          | 不需要                                                    |
| `D2_TEST_PROJECT_REF`                                                                                                           | `src/lib/test-backend-guard.ts`（經預檢指令）         | 測試者聲明的測試 Project Ref                      | 測試專用，正式環境不設定                                  |
| `D2_PRODUCTION_AUTH_TENANT_ID`、`D2_PRODUCTION_AUTH_CLIENT_ID`                                                                  | `src/lib/test-backend-guard.ts`（經預檢指令）         | 正式登入租戶與用戶端識別值，只供比對              | 由測試者的安全環境設定提供；不寫入 repository、不貼到對話 |

---

## 9. 防呆檢查與預檢指令

檔案：`src/lib/test-backend-guard.ts`（純檢查，沒有任何匯入）、`scripts/test-backend-preflight.ts`（預檢指令）、測試 `src/test/test-backend-guard.test.ts`。

### 9.1 使用方式

```text
bun run test:backend-preflight
```

- 只在有人明確執行時才讀取該執行程序的環境。沒有接入應用程式或伺服器的啟動流程。
- 只檢查設定：不連資料庫、不登入、不發出任何網路請求、不呼叫 RPC 或 AI Gateway。
- 輸出只有 `PASS`／`REFUSED`、原因代碼與變數名稱，不含任何值；任何拒絕時結束代碼為 1。
- 規則已在本機以記憶體資料測試。指令本身**沒有在測試環境執行過**。
- 在正式專案執行應該被拒絕（`D2_TEST_PROJECT_REF` 未設定），這是預期行為；沒有在正式專案執行過它。

指令讀到的是什麼：

- 它讀的是**執行它的那個程序的環境**：由啟動它的終端機繼承的變數，加上 `bun` 依其預設行為從工作目錄自動載入的 `.env`、`.env.local` 等檔案（若存在；本專案使用的 `bun` 版本是否如此在測試環境中 [待驗證]）。
- 這**不是**平台為已部署應用程式提供的環境。平台的 Secrets 是否出現在終端機、部署後的伺服器實際拿到什麼值，預檢指令都看不到。
- 因此預檢通過只代表「執行當下、這個程序看到的設定」符合規則，**不代表 Lovable Cloud 上的部署設定已被驗證**。部署後的實際連線目的地仍須依第 11 節第 10 步核對。

### 9.2 需要的環境變數（只列名稱）

| 範圍       | 變數名稱                                                       | 規則                                                                                                                             |
| ---------- | -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| 目標       | `D2_TEST_PROJECT_REF`                                          | 必填；20 碼小寫英數字；不得是 `yhscqlflqsshieosknbq`。沒有預設值                                                                 |
| 伺服器     | `SUPABASE_URL`                                                 | 必填；https；主機名稱第一段必須等於測試 Ref                                                                                      |
| 伺服器     | `SUPABASE_PROJECT_ID`                                          | 必填；必須等於測試 Ref                                                                                                           |
| 資料庫     | `SUPABASE_DB_URL`、`LOVABLE_DB_MIGRATION_URL`                  | 選填；若存在，位址中找到的 Project Ref 必須恰好只有測試 Ref。找不到 Ref 或出現其他 Ref 都拒絕。未設定時報告會列為「not checked」 |
| 登入       | `D2_PRODUCTION_AUTH_TENANT_ID`、`D2_PRODUCTION_AUTH_CLIENT_ID` | 必填；正式環境的識別值，只供比對。未提供即拒絕，不猜測                                                                           |
| 登入       | `LOVABLE_AUTH_TENANT_ID`、`LOVABLE_AUTH_CLIENT_ID`             | 必填；必須與正式識別值不同                                                                                                       |
| 瀏覽器建置 | `VITE_SUPABASE_URL`、`VITE_SUPABASE_PROJECT_ID`                | 與伺服器相同的規則                                                                                                               |
| 瀏覽器建置 | `VITE_LOVABLE_AUTH_TENANT_ID`、`VITE_LOVABLE_AUTH_CLIENT_ID`   | 必填；與正式識別值不同，且與伺服器端的值相同                                                                                     |
| 提示       | `LOVABLE_API_KEY`                                              | 存在時只提示，不拒絕（平台可能固定提供）；D2-2 不得呼叫 AI                                                                       |

上述任何一個變數的值含有正式 Ref（不分大小寫）即拒絕。

正式識別值的提供方式：由測試者在測試環境的安全設定中以 `D2_PRODUCTION_AUTH_TENANT_ID`、`D2_PRODUCTION_AUTH_CLIENT_ID` 提供。不寫入 repository，不寫入程式碼，不貼到對話。平台的 Secrets 是否會出現在執行預檢指令的環境中是 [待驗證]。

### 9.3 接受的位址格式

只接受下列格式；其他一律拒絕，即使位址中含有測試 Ref（例如 `<Ref>.attacker.example` 或 `db.<Ref>.attacker.example`）。

| 設定         | 接受的格式                                                                                            |
| ------------ | ----------------------------------------------------------------------------------------------------- |
| Backend 位址 | `https://<Ref>.supabase.co`（可帶路徑）                                                               |
| 資料庫直連   | `postgres://` 或 `postgresql://`，主機完整等於 `db.<Ref>.supabase.co`，使用者名稱是不含句點的角色名稱 |
| 資料庫連線池 | 主機符合 `aws-<數字>-<區域>.pooler.supabase.com`，使用者名稱完整等於 `postgres.<Ref>`                 |

主機與使用者名稱的結構不符、使用者名稱中出現第二個 Ref、位址中找不到 Ref，都拒絕。這份清單是依一般公開格式寫的，**沒有對照本專案或測試環境的實際設定值**（沒有讀取任何值）；若實際格式不同，檢查會拒絕，屆時需依實際格式擴充清單並補測試。[待驗證]

### 9.4 拒絕原因代碼（預檢的停止條件）

| 代碼                                                               | 意義                                               |
| ------------------------------------------------------------------ | -------------------------------------------------- |
| `test_ref_missing`、`test_ref_malformed`、`test_ref_is_production` | 測試 Ref 未提供、格式不對、或是正式 Ref            |
| `production_ref_found`                                             | 任一設定含有正式 Ref                               |
| `url_missing`、`url_invalid`                                       | Backend 位址未設定、無法解析或不是 https           |
| `url_host_unproven`                                                | Backend 位址不是接受的主機格式                     |
| `url_not_test_project`                                             | Backend 位址格式正確，但不是測試 Ref               |
| `project_id_missing`、`project_id_mismatch`                        | Project ID 未設定或不等於測試 Ref                  |
| `db_url_invalid`                                                   | 資料庫位址無法解析或不是 postgres 位址             |
| `db_url_ref_unproven`                                              | 資料庫位址不是接受的格式，無法證明指向哪個 Project |
| `db_url_not_test_project`                                          | 資料庫位址格式正確，但不是測試 Ref                 |
| `production_identity_missing`                                      | 沒有提供正式登入識別值供比對                       |
| `identity_missing`                                                 | 登入識別值未設定                                   |
| `tenant_is_production`、`client_id_is_production`                  | 登入識別值與正式相同                               |
| `client_server_mismatch`                                           | 瀏覽器建置的登入識別值與伺服器端不同               |

### 9.5 伺服器設定與瀏覽器建置設定的差別

- `[server]`、`[database]`、`[auth]` 描述的是執行預檢指令那個程序的環境。
- `[client_build]` 描述的是同一個程序看得到的 `VITE_` 設定，也就是「從這個環境開始建置」時會寫入瀏覽器程式的值。
- **預檢指令無法驗證已經建置或已經部署的瀏覽器程式連到哪裡。** 這一點必須在部署後以實際請求的目的地核對（第 11 節第 10 步），預檢通過不能取代它。

### 9.6 對正式環境的影響：無

- 沒有任何應用程式模組匯入防呆檢查；測試檔內有一項檢查會在出現匯入時失敗，另一項檢查確認 `package.json` 的其他指令沒有引用預檢指令。
- 預檢指令在 `src/` 之外，不會進入應用程式的建置結果。
- 正式環境不需要設定任何 `D2_` 變數。

### 9.7 做不到的事

- 無法證明金鑰屬於測試 Project。由登入後讀取標記機構補足（第 11 節第 9 步）。
- 無法證明提供的「正式識別值」真的是正式值；提供錯誤的值會讓比對失去意義。由第 11 節第 3 步的人工核對負責。
- 測試 Backend 的位址若不是第 9.3 節的格式，檢查會拒絕；屆時需依實際格式調整並補測試。[待驗證]
- 預檢看不到平台的部署環境（第 9.1 節）。

---

## 10. 測試環境設定不會覆蓋正式設定的依據

| 正式設定的位置                                         | 本工作包是否修改 | 測試設定放在哪裡 |
| ------------------------------------------------------ | ---------------- | ---------------- |
| `.env`（平台管理，已被 `.gitignore` 排除）             | 否               | 不放這裡         |
| `supabase/config.toml`                                 | 否               | 不放這裡         |
| 平台 Secrets                                           | 否               | 不放這裡         |
| `drizzle/migrations/` 與 `_journal.json`               | 否               | 只讀取           |
| `src/integrations/**`（登入、Session、Backend client） | 否               | 不修改           |

測試設定只存在於測試環境自己的設定中，不寫入本專案的 `.env`、`supabase/config.toml` 或平台 Secrets。若需要檔案，使用 `.env.test.local`：`.gitignore` 已排除 `.env.*` 與 `*.local`，不會進入 repository；它是否會被自動載入尚未確認。

檔案變更見第 13 節。`package.json` 只新增一條 `test:backend-preflight` 指令，既有指令沒有變動。

---

## 11. 建立後的驗收順序 [待驗證]

依序執行，任何一步符合停止條件即停止，不往下做。每一類動作需要各自的授權（第 14 節）。

| #   | 項目                          | 前置條件       | 性質                             | 停止條件                                                                                 |
| --- | ----------------------------- | -------------- | -------------------------------- | ---------------------------------------------------------------------------------------- |
| 1   | Backend Ref 獨立              | 測試環境已建立 | 只讀                             | Ref 等於 `yhscqlflqsshieosknbq`                                                          |
| 2   | 結構、RLS、權限、函式、觸發器 | 1              | 只讀（第 7 節查詢）              | 與第 15 節的數量或權限不符                                                               |
| 3   | 登入租戶與用戶端識別值        | 1              | 只讀，人工比對是否相同，不記錄值 | 與正式相同，或登入頁主機名稱與正式相同                                                   |
| 4   | Secrets                       | 1              | 只讀，只看名稱                   | 有任何值指向正式服務                                                                     |
| 5   | 人員資料與列數基準            | 2              | 只讀                             | 出現非 `@example.com` 的人員                                                             |
| 6   | 預檢指令                      | 1、3、4        | 只讀，不連線                     | 結果為 `REFUSED`                                                                         |
| 7   | 測試資料腳本                  | 2–6；獨立授權  | 寫入                             | 腳本拒絕；寫入後列數與第 6.2 節不符                                                      |
| 8   | 建立測試帳號                  | 3；獨立授權    | 寫入（登入租戶）                 | 租戶不是測試租戶                                                                         |
| 9   | 真實登入（兩個開關關閉）      | 7、8；獨立授權 | 寫入：連結 `auth_user_id`        | 登入頁主機與正式相同；連結到非測試人員；讀不到標記機構 `…d2c0`（檢視員或管理類人員帳號） |
| 10  | 請求追蹤                      | 9              | 只讀                             | 任何請求的目的地含正式 Ref                                                               |
| 11  | 資料庫稽核                    | 9              | 只讀                             | 與第 5 步基準相比，測試人員以外的資料列有變動；`agent_runs` 不為零                       |

全程：AI 分析入口的兩個開關在測試使用的程式碼中仍為 `false`（`src/lib/ai-agent-analysis.server.ts`）；測試執行位置的網址不是正式的預覽或發佈網址。

---

## 12. 回復與清理

- 首選：刪除整個測試環境。測試環境不含任何需要保留的資料。[人工]
- 只清除測試資料（保留結構）時，在測試資料庫執行下列陳述式。**未執行過，語意未驗證**；屬於寫入與刪除，需要獨立授權。它依固定 ID 刪除，並在刪除前要求每一列的名稱仍是本腳本的名稱，否則整筆不刪除：

```sql
do $cleanup$
declare
  v_people uuid[] := array[
    '00000000-0000-4000-8000-00000000d2b1', '00000000-0000-4000-8000-00000000d2b2',
    '00000000-0000-4000-8000-00000000d2b3', '00000000-0000-4000-8000-00000000d2b4',
    '00000000-0000-4000-8000-00000000d2b5', '00000000-0000-4000-8000-00000000d2b6']::uuid[];
  v_positions uuid[] := array[
    '00000000-0000-4000-8000-00000000d2a1', '00000000-0000-4000-8000-00000000d2a2',
    '00000000-0000-4000-8000-00000000d2a3']::uuid[];
  v_companies uuid[] := array[
    '00000000-0000-4000-8000-00000000d2c0', '00000000-0000-4000-8000-00000000d2c1',
    '00000000-0000-4000-8000-00000000d2c2', '00000000-0000-4000-8000-00000000d2c3']::uuid[];
begin
  if exists (select 1 from public.users u where u.id = any (v_people) and u.name not like 'D2 測試%')
     or exists (select 1 from public.positions p where p.id = any (v_positions) and p.name not like 'D2 測試%')
     or exists (select 1 from public.companies c where c.id = any (v_companies) and c.name not like 'D2 測試%') then
    raise exception 'D2 cleanup refused: a fixed test id is held by a row that is not test data';
  end if;
  delete from public.users where id = any (v_people);
  delete from public.positions where id = any (v_positions);
  delete from public.companies where id = any (v_companies);
end
$cleanup$;
```

人員的角色與公司關聯會連帶刪除（包含測試期間另外加到測試人員身上的關聯）。若測試期間在測試機構下建立了任務，機構的刪除會被外鍵擋下、整個區塊不生效；需先處理那些任務。名稱比對比測試資料腳本的「完全相符」寬鬆，是為了讓被改動過的測試資料仍可清除；它仍不是來源證明。

- Repository 端的回復：還原第 13 節列出的檔案。沒有任何正式設定需要還原。
- 測試帳號：在測試租戶內刪除。[人工]

---

## 13. 檔案變更

第 1 子工作包（新增）：

- `docs/testing/D2-2-A-isolated-backend-setup.md`（本文件）
- `docs/testing/d2-2-a-test-seed.sql`（未執行）
- `src/lib/test-backend-guard.ts`
- `src/test/test-backend-guard.test.ts`
- `src/lib/AGENTS.md`：一條關於防呆檢查的規則

本次修訂（P1–P4）：

- 修改 `docs/testing/d2-2-a-test-seed.sql`：改為不依賴 psql 與示範資料的單一區塊（第 6 節）。
- 修改 `src/lib/test-backend-guard.ts`、`src/test/test-backend-guard.test.ts`：精確比對測試 Ref、登入識別值比對、分範圍報告（第 9 節）。
- 新增 `scripts/test-backend-preflight.ts`，`package.json` 新增指令 `test:backend-preflight`。
- 新增 `src/test/d2-seed-static.test.ts`：測試資料腳本的靜態檢查。
- 修改 `src/lib/AGENTS.md` 與本文件。

審查後修正（依 HEAD `2fb6071`）：

- `docs/testing/d2-2-a-test-seed.sql`：位址清單改用明確欄位別名；移除所有 DELETE 與 `ON CONFLICT`，改為「全新／完全相符」兩種情況才寫入（第 6.3 節）。
- `src/lib/test-backend-guard.ts`：Backend 位址與資料庫位址改為只接受明確格式（第 9.3 節）。
- `src/test/test-backend-guard.test.ts`、`src/test/d2-seed-static.test.ts`：對應的測試。
- `src/lib/AGENTS.md` 與本文件。

---

## 14. 測試環境建立後的操作清單與授權

以下每一類動作都需要使用者各自明確授權；一類的授權不涵蓋另一類。

| 類別             | 內容                                 | 本文件的步驟                   |
| ---------------- | ------------------------------------ | ------------------------------ |
| 只讀檢查         | 結構、權限、列數、設定名稱、預檢指令 | 第 11 節第 1–6、10、11 步      |
| 寫入測試資料     | 執行 `d2-2-a-test-seed.sql`、清理    | 第 11 節第 7 步、第 12 節      |
| 建立 Auth 使用者 | 在測試租戶建立六個測試帳號           | 第 11 節第 8 步                |
| 真實登入         | 以測試帳號登入，產生帳號連結         | 第 11 節第 9 步                |
| Session／RPC     | 登入後呼叫任何程序或 Server Function | 不在本文件範圍                 |
| AI Gateway       | 任何 AI 呼叫、開啟任一開關           | 不在本文件範圍；D2-2 不呼叫 AI |

前置：

1. [待 Lovable Support 確認] Remix 與 Lovable Auth 的相容性，以及測試環境的取得方式。
2. [人工] 取得測試環境，記下 Project Ref，確認不是 `yhscqlflqsshieosknbq`。
3. [人工] 解除 B-1（第 5.2 節）。
4. 之後依第 11 節的順序進行。

## 15. 驗收標準

| 項目     | 標準                                                                                                                                                             |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 結構     | 12 張資料表全部啟用 RLS；20 條政策；20 個函式；2 個觸發器（3 個事件）                                                                                            |
| 權限     | `anon` 對 `public` 資料表無任何權限；`agent_run_keys` 對 `authenticated`、`service_role` 無權限；agent 寫入程序與 `link_user_account` 只有 `service_role` 可執行 |
| 資料     | 只有 0000 的示範資料（若平台有建立）與第 6.2 節的測試資料；沒有任何來自正式環境的資料列                                                                          |
| 隔離     | 第 11 節全部通過；正式 Project Ref 與正式登入識別值不出現在測試環境的設定中                                                                                      |
| 正式環境 | `.env`、`supabase/config.toml`、平台 Secrets、九個建置檔與 `src/integrations/**` 無任何變更                                                                      |
| 開關     | `ANALYSIS_ENTRY_ENABLED` 與 `ANALYSIS_IDENTITY_CHECK_DECIDED` 仍為 `false`                                                                                       |

## 16. 下一個子工作包的前置條件

1. Lovable Support 已回覆 Remix 與 Lovable Auth 的相容性，測試環境的取得方式已定案。
2. 測試環境已建立，並提供其 Project Ref（非機密）。
3. B-1 已解除，且有書面的設定方式。
4. 第 14 節各類動作由使用者分別明確授權後執行。
