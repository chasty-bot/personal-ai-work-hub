// Stage E4-4-C: what the analysis entry point answers. Client-safe: types and fixed wording only.
// Nothing here carries a run id, a company, a person, the data sent, the AI answer or an error's
// own text.

export type AnalysisEntryStatus =
  "disabled" | "success" | "blocked" | "not_allowed" | "not_started" | "failed" | "unknown";

export type AnalysisEntryResult =
  | { ok: false; status: "disabled"; message: string }
  | {
      ok: true;
      status: "success";
      message: string;
      /** Null when the run is saved but its counts could not be read. Never a made-up number. */
      suggestionsCreated: number | null;
      suggestionsDiscarded: number | null;
    }
  | {
      ok: false;
      status: "blocked" | "not_allowed" | "not_started" | "failed" | "unknown";
      message: string;
      /** True unless it is proven that no AI request ran. */
      mayHaveBeenCharged: boolean;
    };

export const ANALYSIS_ENTRY_MESSAGES = {
  disabled: "AI 分析功能尚未開放",
  success: "分析完成，建議已送到核准中心等待核准",
  successNoCounts: "分析已完成並儲存，但無法讀取建議筆數，請到核准中心查看",
  blockedRunning: "已有一次分析正在執行，請等它結束",
  blockedUnknown:
    "先前有一次分析的結果不明，尚未處理。請先確認 AI 用量，並由管理者處理後才能再次分析",
  notSignedIn: "登入狀態無效，請重新登入",
  notAllowed: "沒有執行 AI 分析的權限",
  notStarted: "分析沒有開始，沒有送出任何 AI 請求。請重新整理後再試",
  failedNotCharged: "AI 服務確認這次請求沒有開始，分析未執行",
  failedCharged: "分析沒有完成，沒有產生任何建議。這次請求可能已經計費，請先到用量紀錄確認",
  unknown: "無法確認這次分析的結果。請先查看執行紀錄與 AI 用量，不要直接重試",
} as const;

/** A fresh object each time, so no caller can change what the next one receives. */
export function analysisEntryDisabled(): AnalysisEntryResult {
  return { ok: false, status: "disabled", message: ANALYSIS_ENTRY_MESSAGES.disabled };
}

export function analysisEntryUnknown(): AnalysisEntryResult {
  return {
    ok: false,
    status: "unknown",
    message: ANALYSIS_ENTRY_MESSAGES.unknown,
    mayHaveBeenCharged: true,
  };
}
