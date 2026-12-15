# 獨立程式碼審查 A-01 至 A-06：狀態、限制與驗收條件

審查基準：HEAD `3c9501881b9cb02cd7d0fa88a6ba5abd4db2242c`。

本文件只記錄狀態。這裡的所有測試都使用替身、純函式或靜態檢查，**沒有任何一項是真實資料庫、真實登入或真實 AI 呼叫的驗證**。兩個開關 `ANALYSIS_ENTRY_ENABLED` 與 `ANALYSIS_IDENTITY_CHECK_DECIDED` 必須維持 `false`。

| 項目 | 狀態            | 摘要                                                             |
| ---- | --------------- | ---------------------------------------------------------------- |
| A-01 | BLOCKED         | 登入身分與資料庫身分是否一致沒有實證                             |
| A-02 | fixed（部分）   | 會員連結改為回報結構化事件；「是否真的連結」仍無法由現有程序得知 |
| A-03 | documented-only | AI 服務套件沒有逾時選項；中斷不會停止或免除計費，維持不設時限    |
| A-04 | fixed           | 預檢拒絕 PostgreSQL 用戶端的連線環境變數                         |
| A-05 | BLOCKED         | 建置檔、RLS、程序沒有在完整的 PostgreSQL 環境驗證                |
| A-06 | documented-only | 測試資料腳本與位址檢查的證明範圍維持原聲明，沒有變更程式         |

## A-01 登入身分與資料庫身分的一致性（BLOCKED）

- 未證實：Lovable Auth 簽發、送往資料庫的權杖，其 `auth.uid()` 是否等於 Session 的使用者 ID。
- 處置：不修改權杖流程、不切換登入方式、不繞過 RLS；兩個開關維持 `false`。
- 解除條件：Lovable Support 正式回覆 Remix／Lovable Auth 相容性與權杖的驗證方式，並在獨立測試環境以真實登入比對 `auth.uid()`。另立工作包並另行授權。

## A-02 登入時的會員連結

位置：`src/lib/member-link.server.ts`、`src/integrations/auth/auth.server.ts`；測試 `src/test/member-link.test.ts`。

已修正：

- 每次登入的連結步驟回報一行 JSON 事件：`{"event":"member_link","outcome":...,"errorClass":...}`。失敗用 `console.error`，其餘用 `console.info`。
- 事件不含電子郵件、帳號 ID、權杖或錯誤原文。`errorClass` 只在形狀是資料庫錯誤代碼（5 碼）或 API 錯誤代碼（`PGRST` 加 3 碼）時原樣帶出，其他一律是 `other`。
- 連結步驟本身不再丟出例外；登入掛鉤原本會把整個錯誤物件寫入紀錄，現在只寫固定事件。
- 沒有變更：呼叫的程序、傳入的兩個參數、比對條件、權限、「失敗不阻擋登入」的行為。沒有新增任何資料庫讀寫。

事件的 `outcome`：

| outcome                    | 意義                                                 | 能否視為已連結 |
| -------------------------- | ---------------------------------------------------- | -------------- |
| `no_email`                 | 帳號沒有電子郵件，沒有送出任何呼叫                   | 否             |
| `completed_result_unknown` | 程序回傳且沒有錯誤                                   | **無法判斷**   |
| `rpc_failed`               | 資料庫回報錯誤                                       | 否             |
| `call_threw`               | 呼叫無法送出或中途中斷，是否已執行不明               | 無法判斷       |
| `hook_failed`              | 登入掛鉤載入連結模組失敗（由 `auth.server.ts` 回報） | 否             |

已揭露、未解決的限制：

- `link_user_account` 不回傳任何值。**「這次連結成功」「先前已連結」「沒有符合的可連結人員」三種情況目前無法區分**，都是 `completed_result_unknown`，不得當作成功。
- 要區分需要讓程序回傳結果（變更資料庫程序），或在登入時多做一次 service role 讀取；兩者都超出本工作單，需另行核准。
- 使用者介面沒有新增提示：登入成功但沒有對應人員的人，看到的行為與先前相同。
- 事件是否實際出現在已部署環境的紀錄中，沒有驗證。

驗收條件（本輪已達成的以測試為據）：事件不含敏感值；每種結果有對應的 outcome；任何失敗都不丟出例外；只呼叫一次、不重試。

## A-03 AI 呼叫沒有應用層的時限（documented-only）

位置：`src/lib/ai-agent-runner.server.ts`；證據測試 `src/test/ai-agent-runner.test.ts` 的 R13、R15。

型別證據（`@lovable.dev/ai-gateway` 0.2.1 的 `dist/index.d.ts`）：

- `RequestOptions` 只有 `apiKey`、`maxRetries`、`retryWaitBudgetMs`；`CallOptions` 另有 `signal`、`runId`、`metadata`。**沒有逾時選項。**
- `signal` 的說明原文：「Cancels network I/O and pending retry waits. Aborting does not confirm that remote generation stopped.」
- 平台對這個套件的使用規範：被中斷的請求仍會完成並計費，不得以計時器觸發中斷。

結論：

- 不實作時限。以計時器加 `signal` 只會讓本機停止等待，無法停止遠端執行，也無法證明沒有計費；這不是工作單所說的「正式支援的逾時」。
- 既有行為不變：只送一次、`maxRetries: 0`、送出後的任何錯誤都視為可能已計費，流程記為不明、不重試；只有套件明確表示未開始才是 `not_started`。
- R15 會在套件新增逾時選項或改變 `signal` 說明時失敗，屆時需重新決定。

已知限制：

- 服務端長時間不回應時，該次請求會一直佔用，直到套件自己回報錯誤或平台的請求時限結束。
- 資料庫在 5 分鐘後把執行中的紀錄標為不明，**不會停止仍在進行的外部請求**，也不代表沒有計費。
- 入口目前關閉，這條路徑在正式環境不會被執行。

## A-04 預檢涵蓋 PostgreSQL 用戶端的連線環境變數（fixed）

規則與限制見 `docs/testing/D2-2-A-isolated-backend-setup.md` 第 9.2、9.3、9.7 節。摘要：

- 名稱以 `PG` 加英文字母開頭的變數（不分大小寫）只要有定義就拒絕，空字串與空白也拒絕。
- 唯一例外是 `PGSSLMODE` 完全等於 `require`、`verify-ca`、`verify-full`。
- 三種結果（PASS／INCOMPLETE／REFUSED）的意義不變；位址白名單沒有放寬；仍不開啟任何連線。
- 仍看不到：其他程序的環境、`~/.pg_service.conf`、`~/.pgpass` 等設定檔。

## A-05 建置檔、RLS 與程序的真實驗證（BLOCKED）

- 九個建置檔（0000–0008）的套用順序、結構、函式權限、RLS、觸發器、交易與併發行為，**都沒有在完整的 PostgreSQL 環境執行驗證**。
- 現有證據只有程式碼閱讀、語法解析與靜態測試，不能取代真實執行。
- 解除條件：獨立測試 Backend 已建立、連線對象經預檢與只讀查詢雙重確認，並取得另行授權。

## A-06 測試資料腳本與位址檢查的證明範圍（documented-only）

- 測試資料腳本從未在任何資料庫執行；`src/test/d2-seed-static.test.ts` 是文字層級的靜態檢查。
- 位址檢查與預檢只檢查設定字串，不連線。
- 「只在全新環境寫入、沒有清理陳述式、位址白名單」三項規則本輪沒有變更，對應的既有測試仍在。
