// Stage E4-4-I: decides what of an analysis result may reach the screen. Client-safe, no imports
// beyond the fixed wording. Kept apart from the component so both can be tested on their own.
import {
  ANALYSIS_ENTRY_MESSAGES,
  type AnalysisEntryResult,
  type AnalysisEntryStatus,
} from "@/lib/ai-agent-analysis-entry";

export type Tone = "info" | "success" | "warning" | "danger" | "muted";

const STATUS_VIEW: Record<AnalysisEntryStatus, { label: string; tone: Tone; fallback: string }> = {
  disabled: { label: "尚未開放", tone: "muted", fallback: ANALYSIS_ENTRY_MESSAGES.disabled },
  success: {
    label: "分析完成",
    tone: "success",
    fallback: ANALYSIS_ENTRY_MESSAGES.successNoCounts,
  },
  blocked: {
    label: "目前無法分析",
    tone: "warning",
    fallback: ANALYSIS_ENTRY_MESSAGES.blockedUnknown,
  },
  not_allowed: { label: "無法執行", tone: "danger", fallback: ANALYSIS_ENTRY_MESSAGES.notAllowed },
  not_started: { label: "沒有開始", tone: "muted", fallback: ANALYSIS_ENTRY_MESSAGES.notStarted },
  failed: {
    label: "分析沒有完成",
    tone: "danger",
    fallback: ANALYSIS_ENTRY_MESSAGES.failedCharged,
  },
  unknown: { label: "結果不明", tone: "warning", fallback: ANALYSIS_ENTRY_MESSAGES.unknown },
};

const FIXED_MESSAGES: ReadonlySet<string> = new Set(Object.values(ANALYSIS_ENTRY_MESSAGES));

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

/**
 * The only things of a result that reach the screen: a status label, one sentence from the fixed
 * list, two counts and whether it may have been charged. Anything else in the object is ignored.
 */
export function describeAnalysisResult(result: AnalysisEntryResult): {
  status: AnalysisEntryStatus;
  label: string;
  tone: Tone;
  message: string;
  created: number | null;
  discarded: number | null;
  mayHaveBeenCharged: boolean;
} {
  const known = Object.hasOwn(STATUS_VIEW, result.status);
  const status: AnalysisEntryStatus = known ? result.status : "unknown";
  const view = STATUS_VIEW[status];
  const success = known && result.status === "success";
  return {
    status,
    label: view.label,
    tone: view.tone,
    // A sentence that is not one of the fixed ones is replaced, never shown.
    message: known && FIXED_MESSAGES.has(result.message) ? result.message : view.fallback,
    created: success && isCount(result.suggestionsCreated) ? result.suggestionsCreated : null,
    discarded: success && isCount(result.suggestionsDiscarded) ? result.suggestionsDiscarded : null,
    // Anything not understood is treated as possibly charged.
    mayHaveBeenCharged:
      !known || ("mayHaveBeenCharged" in result && result.mayHaveBeenCharged !== false),
  };
}
