import { describe, expect, it } from "vitest";

import { collectResponse, describeAiFailure, mayHaveBeenCharged } from "@/lib/ai-connection";
import { can } from "@/lib/permissions";
import type { Member, Position } from "@/lib/types";

async function* events(list: unknown[]) {
  for (const e of list) yield e;
}

describe("AI analysis permission", () => {
  const positions: Position[] = [
    { id: "approver", name: "核准者", permissions: ["task_edit", "ai_approve"] },
    { id: "analyst", name: "分析者", permissions: ["ai_analyze"] },
  ];
  const member = (positionId: string, role: Member["role"] = "user"): Member => ({
    id: "m",
    name: "測試",
    email: "t@example.com",
    role,
    positionId,
    active: true,
    companyIds: [],
  });

  it("is separate from approval and task editing", () => {
    expect(can(member("approver"), positions, "ai_analyze")).toBe(false);
    expect(can(member("analyst"), positions, "ai_analyze")).toBe(true);
    expect(can(member("analyst"), positions, "ai_approve")).toBe(false);
  });

  it("is always held by admins", () => {
    expect(can(member("approver", "admin"), positions, "ai_analyze")).toBe(true);
  });
});

describe("collectResponse", () => {
  it("joins the text and reads usage and request id from the final event", async () => {
    const result = await collectResponse(
      events([
        { type: "response.created" },
        { type: "response.output_text.delta", delta: "連線" },
        { type: "response.output_text.delta", delta: "正常" },
        {
          type: "response.completed",
          response: { id: "resp_1", model: "m", usage: { input_tokens: 30, output_tokens: 12, total_tokens: 42 } },
        },
      ]),
    );
    expect(result).toEqual({
      text: "連線正常",
      model: "m",
      usage: { inputTokens: 30, outputTokens: 12, totalTokens: 42 },
      requestId: "resp_1",
      completed: true,
    });
  });

  it("reports an unfinished stream as not completed", async () => {
    const result = await collectResponse(events([{ type: "response.output_text.delta", delta: "連" }]));
    expect(result.completed).toBe(false);
    expect(result.usage).toBeNull();
  });
});

describe("AI failures", () => {
  it("treats only a request that never started as not charged", () => {
    expect(mayHaveBeenCharged("not_started")).toBe(false);
    expect(mayHaveBeenCharged("failed")).toBe(true);
    expect(mayHaveBeenCharged("unknown")).toBe(true);
  });

  it("warns against retrying when the request may have been charged", () => {
    expect(describeAiFailure("timeout", true)).toContain("不要直接重試");
    expect(describeAiFailure("payment_required", false)).toBe("AI 點數不足，請補充點數後再試");
    expect(describeAiFailure("not_allowed", true)).toBe("沒有執行 AI 分析的權限");
  });
});
