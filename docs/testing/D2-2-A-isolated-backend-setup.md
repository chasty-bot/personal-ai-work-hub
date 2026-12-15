# D2-2-A 獨立測試 Backend 建置文件

狀態：建置材料（第 1 子工作包）。本文件依 repository 於 HEAD `81c8bb4ccdbaad28da9d4910975fcebcb76393db` 的實際檔案撰寫。
撰寫過程沒有建立或連線任何 Backend，沒有執行任何 SQL，也沒有讀取任何 secret 的值。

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
應用程式（預覽／發佈）                 測試執行程序（獨立啟動、獨立環境變數）
  │ 平台注入的環境變數                   │ 只由測試啟動器提供的環境變數
  ▼                                     ▼  啟動前先通過 assertTestBackendEnv
Backend yhscqlflqsshieosknbq          Backend <測試 Project Ref>
登入租戶（正式）                       登入租戶（測試專用）
真實帳號、示範資料                     僅虛構資料 + 測試者自有的測試帳號
```

隔離原則：

1. 測試環境的任何設定都不寫入正式環境讀取的位置（`.env`、`supabase/config.toml`、平台 Secrets）。
2. 測試執行程序啟動前必須通過防呆檢查（第 8 節），否則不得連線。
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
3. 五個測試者自有、可收信的測試電子郵件（第 6 節）。
4. 測試專用的登入設定（第 5 節）。

### 4.2 套用步驟 [待驗證]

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
2. 改以另一個 Lovable 專案承載測試環境：它自帶獨立的 Lovable Cloud Backend 與登入設定，Project Ref 與租戶都不同。Lovable Cloud 沒有 Supabase Dashboard，所以這條路沒有 Dashboard 手動設定步驟。複製專案時 Backend 與資料如何處理，尚未確認。

在 B-1 解除前，可以先完成第 4 節的結構建置與第 7 節的結構驗收，但不得進行任何登入測試。

### 5.3 需要人工確認的登入設定 [人工]

- 測試租戶允許的回呼來源只包含測試執行位置，不包含正式網址。
- 測試租戶內只建立測試帳號。
- 測試帳號的電子郵件與第 6 節傳入的五個地址一致，登入時才會由 `link_user_account` 連結。

---

## 6. 測試資料

檔案：`docs/testing/d2-2-a-test-seed.sql`。本工作包沒有執行它。

原則：

- 全部為虛構資料。唯一的真實值是測試者自有的五個測試電子郵件，在執行時以參數傳入，不寫入 repository。
- 可重複執行：固定 ID、全部為 upsert、單一交易；重跑不會動 `auth_user_id`。
- 兩層防護：先人工核對連線目標；腳本本身在資料庫內出現「非示範、非測試」人員時拒絕執行。正式資料庫預期會被第二層擋下，但這一點沒有在正式環境查證，不可當作唯一防護。

建立的資料：

| 類型     | ID 結尾 | 內容                                    | 用途                                   |
| -------- | ------- | --------------------------------------- | -------------------------------------- |
| 標記機構 | `…d2c0` | 「D2 測試環境標記（非真實公司）」，停用 | 測試執行時讀取，證明連到的是測試資料庫 |
| 職位     | `…d2a1` | D2 測試分析員：`ai_analyze`、`log_view` | 可執行分析的一般人員                   |
| 職位     | `…d2a2` | D2 測試檢視員：`log_view`               | 無分析權限                             |
| 人員     | `…d2b1` | 測試管理者（角色 admin）                | 管理者路徑                             |
| 人員     | `…d2b2` | 測試分析員，公司 `…00c1`、`…00c2`       | 一般分析路徑、跨公司拒絕               |
| 人員     | `…d2b3` | 測試檢視員，公司 `…00c1`                | 無 `ai_analyze` 的拒絕                 |
| 人員     | `…d2b4` | 測試停用人員                            | 停用帳號的拒絕                         |
| 人員     | `…d2b5` | 測試無公司分析員                        | 有權限但無公司的拒絕                   |

公司關聯使用 0000 建立的示範機構。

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

| 變數名稱                                                                                                                        | 讀取位置                                              | 用途                                              | 測試環境                             |
| ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------- | ------------------------------------ |
| `SUPABASE_URL`                                                                                                                  | `auth-middleware.ts`、`client.ts`、`client.server.ts` | 伺服器端 Backend 位址                             | 必須指向測試 Project                 |
| `SUPABASE_PUBLISHABLE_KEY`                                                                                                      | `auth-middleware.ts`、`client.ts`                     | 伺服器端公開金鑰                                  | 測試 Project 的金鑰                  |
| `SUPABASE_SERVICE_ROLE_KEY`                                                                                                     | `client.server.ts`                                    | service role（`link_user_account` 與 agent 程序） | 測試 Project 的金鑰                  |
| `VITE_SUPABASE_URL`                                                                                                             | `client.ts`                                           | 瀏覽器端 Backend 位址（建置時寫入）               | 必須指向測試 Project                 |
| `VITE_SUPABASE_PUBLISHABLE_KEY`                                                                                                 | `client.ts`                                           | 瀏覽器端公開金鑰（建置時寫入）                    | 測試 Project 的金鑰                  |
| `SUPABASE_PROJECT_ID`、`VITE_SUPABASE_PROJECT_ID`                                                                               | `.env`（`src` 內無引用）                              | Project Ref                                       | 若設定，必須等於測試 Ref             |
| `LOVABLE_AUTH_TENANT_ID`、`LOVABLE_AUTH_CLIENT_ID`、`LOVABLE_AUTH_CLIENT_SECRET`、`LOVABLE_AUTH_SECRET`                         | 登入套件（`@lovable.dev/lovable-auth-js`）            | 登入租戶與 Cookie 簽章                            | 測試租戶專用值                       |
| `VITE_LOVABLE_AUTH_TENANT_ID`、`VITE_LOVABLE_AUTH_CLIENT_ID`                                                                    | `.env`（瀏覽器端登入）                                | 瀏覽器端登入設定                                  | 測試租戶專用值                       |
| `LOVABLE_AUTH_BASE_URL`、`LOVABLE_AUTH_TRUSTED_ORIGINS`、`LOVABLE_AUTH_SERVICE_CLIENT_ID`、`LOVABLE_AUTH_SERVICE_CLIENT_SECRET` | 登入套件（選用）                                      | 登入基底網址、信任來源、服務憑證                  | 視測試租戶需要；是否已設定未確認     |
| `LOVABLE_API_KEY`                                                                                                               | AI 套件（`src` 內無直接引用）                         | AI Gateway                                        | 測試執行程序不得提供；D2-2 不呼叫 AI |
| `LOVABLE_CRON_SECRET`、`LOVABLE_CRON_SECRET_PREVIOUS`                                                                           | `cron-auth.ts`                                        | 排程驗證                                          | 不需要                               |
| `LOVABLE_DB_MIGRATION_URL`                                                                                                      | `drizzle.config.ts`                                   | 平台套用建置檔的連線                              | 不得使用（B-2）                      |
| `SUPABASE_DB_URL`                                                                                                               | 無（`AGENTS.md` 禁止應用程式使用）                    | 資料庫直連                                        | 不得提供給應用程式                   |
| `SUPABASE_ANON_KEY`、`SUPABASE_JWKS`、`SUPABASE_PUBLISHABLE_KEYS`、`SUPABASE_SECRET_KEYS`                                       | 平台 Secrets（`src` 內無引用）                        | 平台用途                                          | 不需要                               |
| `D2_TEST_PROJECT_REF`                                                                                                           | `src/lib/test-backend-guard.ts`（新增）               | 測試者聲明的測試 Project Ref                      | 測試專用，正式環境不設定             |

---

## 9. 防呆檢查設計

檔案：`src/lib/test-backend-guard.ts`，測試：`src/test/test-backend-guard.test.ts`。

行為：`assertTestBackendEnv(env)` 只有在下列條件全部成立時才通過，否則丟出只含原因代碼與變數名稱的錯誤，不含任何值。

1. `D2_TEST_PROJECT_REF` 已設定、格式為 20 碼小寫英數字、且不是 `yhscqlflqsshieosknbq`。
2. `SUPABASE_URL`、`VITE_SUPABASE_URL`、`SUPABASE_PROJECT_ID`、`VITE_SUPABASE_PROJECT_ID`、`SUPABASE_DB_URL`、`LOVABLE_DB_MIGRATION_URL`、`D2_TEST_PROJECT_REF` 任一個的值都不含正式 Ref（不分大小寫）。
3. `SUPABASE_URL` 與 `VITE_SUPABASE_URL` 都存在、為 https、主機名稱的第一段等於聲明的測試 Ref。
4. 兩個 Project ID 變數若存在，必須等於聲明的測試 Ref。

無法證明的情況一律拒絕。例如位址的主機名稱不含 Project Ref 時會被拒絕，而不是放行。

對正式環境的影響：無。

- 沒有任何應用程式模組匯入這個檔案；測試檔內有一項檢查會在出現匯入時失敗。
- 它不會在預覽或發佈的應用程式中執行，正式環境也不需要設定 `D2_TEST_PROJECT_REF`。
- 它只會由 D2-2-A-2 要建立的測試啟動器在連線前呼叫；本工作包沒有建立啟動器。

限制（防呆檢查做不到的）：

- 無法證明金鑰屬於測試 Project。這一點由連線後讀取第 6 節的標記機構 `…d2c0` 補足：讀不到就停止。
- 無法檢查登入租戶是否為測試租戶，因為租戶 ID 沒有可辨識的格式。由第 5.3 節的人工確認負責。
- 測試 Backend 的位址若不是「Project Ref 開頭的主機名稱」，檢查會拒絕；屆時需依實際格式調整檢查並補測試。[待驗證]

---

## 10. 測試環境設定不會覆蓋正式設定的依據

| 正式設定的位置                                         | 本工作包是否修改 | 測試設定放在哪裡 |
| ------------------------------------------------------ | ---------------- | ---------------- |
| `.env`（平台管理，已被 `.gitignore` 排除）             | 否               | 不放這裡         |
| `supabase/config.toml`                                 | 否               | 不放這裡         |
| 平台 Secrets                                           | 否               | 不放這裡         |
| `drizzle/migrations/` 與 `_journal.json`               | 否               | 只讀取           |
| `src/integrations/**`（登入、Session、Backend client） | 否               | 不修改           |

測試設定只存在於測試啟動器提供給測試執行程序的環境變數中。若需要檔案，使用 `.env.test.local`：`.gitignore` 已排除 `.env.*` 與 `*.local`，不會進入 repository；開發伺服器與建置流程是否會自動載入這個檔名尚未確認，所以 D2-2-A-2 必須以明確指定的方式載入，不依賴自動載入。

本工作包的檔案變更見第 13 節，全部是新增檔案，加上 `src/lib/AGENTS.md` 的一條規則。

---

## 11. 連線隔離檢查（建立後、測試前）[待驗證]

依序執行，任何一項不符即停止：

1. 防呆檢查通過（第 9 節）。
2. 以測試金鑰讀取標記機構 `00000000-0000-4000-8000-00000000d2c0`，必須存在。
3. 測試資料庫中 `select count(*) from public.users where lower(email) not like '%@example.com'` 等於 5（第 6 節的五位測試人員）。
4. 測試執行程序的環境中沒有 `LOVABLE_API_KEY`。
5. 測試執行位置的網址不是正式的預覽或發佈網址。
6. AI 分析入口的兩個開關在測試使用的程式碼中仍為 `false`（`src/lib/ai-agent-analysis.server.ts`）。

---

## 12. 回復與清理

- 首選：刪除整個測試 Project。測試環境不含任何需要保留的資料。[人工]
- 只清除測試人員（保留結構）時，在測試資料庫執行：

```sql
begin;
delete from public.users where id in (
  '00000000-0000-4000-8000-00000000d2b1', '00000000-0000-4000-8000-00000000d2b2',
  '00000000-0000-4000-8000-00000000d2b3', '00000000-0000-4000-8000-00000000d2b4',
  '00000000-0000-4000-8000-00000000d2b5');
delete from public.positions where id in (
  '00000000-0000-4000-8000-00000000d2a1', '00000000-0000-4000-8000-00000000d2a2');
delete from public.companies where id = '00000000-0000-4000-8000-00000000d2c0';
commit;
```

人員的角色與公司關聯會連帶刪除；其建立的任務、執行紀錄的建立者欄位會變成空值。

- Repository 端的回復：刪除第 13 節列出的新增檔案，並移除 `src/lib/AGENTS.md` 最後的「Test backend guard」一節。沒有任何正式設定需要還原。
- 測試帳號：在測試租戶內刪除。[人工]

---

## 13. 本工作包的檔案變更

新增：

- `docs/testing/D2-2-A-isolated-backend-setup.md`（本文件）
- `docs/testing/d2-2-a-test-seed.sql`（未執行）
- `src/lib/test-backend-guard.ts`
- `src/test/test-backend-guard.test.ts`

修改：

- `src/lib/AGENTS.md`：新增一條關於防呆檢查的規則。

---

## 14. 測試 Project 建立後的操作清單

1. [人工] 建立測試 Backend（PostgreSQL 17），記下 Project Ref，確認不是 `yhscqlflqsshieosknbq`。
2. [人工] 解除 B-1：確認登入權杖在該 Backend 上可用的方式（第 5.2 節）。
3. [人工] 建立測試登入設定與五個測試帳號（第 5.3 節）。
4. [待驗證] 核對九個檔案的雜湊，依第 4.2 節逐檔套用並記錄。
5. [待驗證] 執行第 7 節的驗收查詢，全部符合預期。
6. [待驗證] 執行 `d2-2-a-test-seed.sql`，傳入五個測試電子郵件。
7. [待驗證] 準備測試執行程序的環境變數（第 8 節），含 `D2_TEST_PROJECT_REF`。
8. [待驗證] 通過第 11 節的六項隔離檢查。

## 15. 驗收標準

| 項目     | 標準                                                                                                                                                             |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 結構     | 12 張資料表全部啟用 RLS；20 條政策；20 個函式；2 個觸發器（3 個事件）                                                                                            |
| 權限     | `anon` 對 `public` 資料表無任何權限；`agent_run_keys` 對 `authenticated`、`service_role` 無權限；agent 寫入程序與 `link_user_account` 只有 `service_role` 可執行 |
| 資料     | 只有 0000 的示範資料與第 6 節的測試資料；沒有任何來自正式環境的資料列                                                                                            |
| 隔離     | 第 11 節六項全部通過；正式 Project Ref 不出現在測試執行程序的任何變數中                                                                                          |
| 正式環境 | `.env`、`supabase/config.toml`、平台 Secrets、九個建置檔與 `src/integrations/**` 無任何變更                                                                      |
| 開關     | `ANALYSIS_ENTRY_ENABLED` 與 `ANALYSIS_IDENTITY_CHECK_DECIDED` 仍為 `false`                                                                                       |

## 16. D2-2-A-2 的前置條件

1. 測試 Backend 已建立，並提供其 Project Ref（非機密）。
2. B-1 已解除，且有書面的設定方式。
3. 第 14 節第 4–6 步由使用者明確授權後執行。
4. 測試啟動器的設計獲得核准：如何載入測試環境變數、在哪個連接埠執行、如何保證不影響預覽用的開發伺服器。
