// Client-safe parts of the AI connection: result shapes, the fixed fictional test text,
// the reader that turns stream events into one result, and the messages shown on failure.

/** Stage A test model only; later analysis work picks its own model. */
export const AI_TEST_MODEL = "openai/gpt-6-astra" as const;

/** Fictional text only. The connection test never sends tasks, people, notes or company names. */
export const AI_TEST_PROMPT =
  "這是一則系統連線測試，內容完全是虛構的。請用繁體中文回覆「連線正常」，再加一句 20 字以內的問候。";

export interface AiUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export type AiFailureCode =
  | "not_allowed"
  | "configuration_error"
  | "request_rejected"
  | "authentication_error"
  | "permission_denied"
  | "payment_required"
  | "rate_limited"
  | "operation_failed"
  | "network_error"
  | "timeout"
  | "cancelled"
  | "invalid_response"
  | "unknown";

export type AiConnectionResult =
  | {
      ok: true;
      text: string;
      model: string;
      usage: AiUsage | null;
      /** Identifiers for looking the request up in the AI usage records. */
      requestId: string | null;
      runId: string | null;
    }
  | {
      ok: false;
      code: AiFailureCode;
      message: string;
      /** True when the request may have run, and been charged, even though no result came back. */
      mayHaveBeenCharged: boolean;
      requestId: string | null;
      runId: string | null;
    };

export interface CollectedResponse {
  text: string;
  model: string | null;
  usage: AiUsage | null;
  requestId: string | null;
  completed: boolean;
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

/** Reads a Responses stream to its end and returns the whole answer with usage and request id. */
export async function collectResponse(events: AsyncIterable<unknown>): Promise<CollectedResponse> {
  const out: CollectedResponse = { text: "", model: null, usage: null, requestId: null, completed: false };
  for await (const event of events) {
    const e = record(event);
    if (!e) continue;
    if (e["type"] === "response.output_text.delta" && typeof e["delta"] === "string") {
      out.text += e["delta"];
    } else if (e["type"] === "response.completed") {
      out.completed = true;
      const response = record(e["response"]);
      if (!response) continue;
      if (typeof response["id"] === "string") out.requestId = response["id"];
      if (typeof response["model"] === "string") out.model = response["model"];
      const usage = record(response["usage"]);
      const input = usage?.["input_tokens"];
      const output = usage?.["output_tokens"];
      if (typeof input === "number" && typeof output === "number") {
        const total = usage?.["total_tokens"];
        out.usage = {
          inputTokens: input,
          outputTokens: output,
          totalTokens: typeof total === "number" ? total : input + output,
        };
      }
    }
  }
  return out;
}

/** A failure may already have been charged unless the service says the request never started. */
export function mayHaveBeenCharged(outcome: "not_started" | "failed" | "unknown"): boolean {
  return outcome !== "not_started";
}

/** Short Traditional Chinese explanation for each kind of failure. */
export function describeAiFailure(code: AiFailureCode, charged: boolean): string {
  const base: Record<AiFailureCode, string> = {
    not_allowed: "沒有執行 AI 分析的權限",
    configuration_error: "AI 服務尚未設定完成，請聯絡系統管理者",
    authentication_error: "AI 服務驗證失敗，請聯絡系統管理者",
    request_rejected: "AI 服務不接受這次請求，請聯絡系統管理者",
    permission_denied: "工作區目前不允許使用這項 AI 服務，請聯絡工作區管理者",
    payment_required: "AI 點數不足，請補充點數後再試",
    rate_limited: "AI 服務目前較忙碌，請稍後再試",
    operation_failed: "AI 服務沒有完成這次請求",
    network_error: "與 AI 服務的連線中斷",
    timeout: "AI 服務回應逾時",
    cancelled: "這次請求已取消",
    invalid_response: "AI 服務回傳的內容無法讀取",
    unknown: "AI 服務發生錯誤",
  };
  return charged && code !== "not_allowed"
    ? `${base[code]}。這次請求可能已經計費，請先到用量紀錄確認，不要直接重試。`
    : base[code];
}
