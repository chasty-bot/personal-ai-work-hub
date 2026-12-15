// Stage E4-4-B. The AI Gateway SDK's `streamResponse` is replaced by an in-memory stand-in for the
// whole file: no request leaves this process and no AI usage is spent. These tests prove how the
// runner builds its one call and reads answers and errors. They do NOT prove the real service,
// what a real answer looks like, real usage figures or real time limits.
import { readFileSync } from "node:fs";
import path from "node:path";

import {
  CancelledError,
  NetworkError,
  OperationFailedError,
  PaymentRequiredError,
  RateLimitError,
  TimeoutError,
  UnknownGatewayError,
} from "@lovable.dev/ai-gateway";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ANALYSIS_INSTRUCTIONS,
  ANALYSIS_PROMPT_VERSION,
  ANALYSIS_RESPONSE_SCHEMA,
} from "@/lib/ai-analysis";
import { AiRunnerError, type AiRunner, type AiRunnerErrorCode } from "@/lib/ai-agent-runner";
import {
  AI_RUNNER_MESSAGES,
  ANALYSIS_RUNNER_ACCEPTED_MODEL,
  GatewayAiRunner,
} from "@/lib/ai-agent-runner.server";
import runnerSource from "@/lib/ai-agent-runner.server.ts?raw";
import type { AnalysisSnapshot } from "@/lib/ai-snapshot";

const gateway = vi.hoisted(() => ({ streamResponse: vi.fn() }));
vi.mock("@lovable.dev/ai-gateway", async (original) => ({
  ...(await original<typeof import("@lovable.dev/ai-gateway")>()),
  streamResponse: gateway.streamResponse,
}));

/** Text that must never reach a log, an error or a result other than `rawText`. */
const SENSITIVE = "林雅婷 a.lin@example.com sk-secret-key 99999999-9999-4999-8999-999999999999";
const SNAPSHOT = { marker: "snapshot-marker-7c1", tasks: [] } as unknown as AnalysisSnapshot;
const ANSWER = '{"summary":"一切正常","suggestions":[]}';

type RunPayload = Parameters<AiRunner["run"]>[0];
const payload = (over: Partial<RunPayload> = {}): RunPayload => ({
  model: ANALYSIS_RUNNER_ACCEPTED_MODEL,
  promptVersion: ANALYSIS_PROMPT_VERSION,
  inputSnapshot: SNAPSHOT,
  ...over,
});

/** A stream of events that can break part-way with the given error. */
function streamOf(events: unknown[], breakWith?: unknown): AsyncIterable<unknown> {
  return (async function* () {
    for (const event of events) yield event;
    if (breakWith !== undefined) throw breakWith;
  })();
}

const delta = (text: string) => ({ type: "response.output_text.delta", delta: text });
const completed = (usage?: unknown) => ({
  type: "response.completed",
  response: { id: "resp_abc123", model: ANALYSIS_RUNNER_ACCEPTED_MODEL, usage },
});

async function caught(promise: Promise<unknown>): Promise<AiRunnerError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AiRunnerError);
    return error as AiRunnerError;
  }
  throw new Error("expected a refusal");
}

function expectSafe(error: AiRunnerError, code: AiRunnerErrorCode): void {
  expect(error.code).toBe(code);
  expect(error.message).toBe(AI_RUNNER_MESSAGES[code]);
  expect(error.mayHaveBeenCharged).toBe(code !== "not_started");
  expect(error.billing).toEqual({
    inputTokens: null,
    outputTokens: null,
    providerHttpRequestId: null,
    responseId: null,
  });
  expect(error.cause).toBeUndefined();
  expect(`${error.message} ${error.stack ?? ""} ${JSON.stringify(error)}`).not.toMatch(
    /林雅婷|example\.com|sk-secret|99999999|snapshot-marker/,
  );
}

const logs = ["log", "info", "warn", "error", "debug"] as const;
let spies: ReturnType<typeof vi.spyOn>[] = [];

beforeEach(() => {
  gateway.streamResponse.mockReset();
  spies = logs.map((name) => vi.spyOn(console, name).mockImplementation(() => undefined));
});
afterEach(() => {
  for (const spy of spies) {
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  }
});

describe("GatewayAiRunner: the one call", () => {
  it("R01 importing the runner sends nothing", () => {
    expect(new GatewayAiRunner()).toBeInstanceOf(GatewayAiRunner);
    expect(gateway.streamResponse).not.toHaveBeenCalled();
  });

  it("R02 sends one request with the fixed instructions, the snapshot and no retries", async () => {
    gateway.streamResponse.mockResolvedValue(streamOf([delta(ANSWER), completed()]));
    await new GatewayAiRunner().run(payload());

    expect(gateway.streamResponse).toHaveBeenCalledTimes(1);
    const [request, options] = gateway.streamResponse.mock.calls[0] as [
      Record<string, unknown>,
      Record<string, unknown>,
    ];
    expect(request).toEqual({
      model: "openai/gpt-6-astra",
      instructions: ANALYSIS_INSTRUCTIONS,
      input: JSON.stringify(SNAPSHOT),
      text: {
        format: {
          type: "json_schema",
          name: "analysis_result",
          schema: ANALYSIS_RESPONSE_SCHEMA,
          strict: true,
        },
      },
    });
    // Retries off; no abort signal, key, run id or other option.
    expect(options).toEqual({ maxRetries: 0 });
  });

  it("R03 returns the whole answer, the usage, the answer id and a null request id", async () => {
    gateway.streamResponse.mockResolvedValue(
      streamOf([
        delta('{"summary":"一切'),
        { type: "response.something_else", delta: "ignored" },
        delta('正常","suggestions":[]}'),
        completed({ input_tokens: 812, output_tokens: 64, total_tokens: 876 }),
      ]),
    );
    expect(await new GatewayAiRunner().run(payload())).toEqual({
      rawText: ANSWER,
      inputTokens: 812,
      outputTokens: 64,
      providerHttpRequestId: null,
      responseId: "resp_abc123",
    });
  });

  it("R04 leaves usage null when the service gave none, never 0", async () => {
    gateway.streamResponse.mockResolvedValue(streamOf([delta(ANSWER), completed()]));
    const output = await new GatewayAiRunner().run(payload());
    expect(output.inputTokens).toBeNull();
    expect(output.outputTokens).toBeNull();
    expect(output.providerHttpRequestId).toBeNull();
  });

  it("R05 passes an answer on untouched, sensitive or empty: checking it is the workflow's job", async () => {
    for (const text of [SENSITIVE, ""]) {
      gateway.streamResponse.mockResolvedValue(
        streamOf(text === "" ? [completed()] : [delta(text), completed()]),
      );
      expect((await new GatewayAiRunner().run(payload())).rawText).toBe(text);
    }
  });
});

describe("GatewayAiRunner: refused before anything is sent", () => {
  it("R06 refuses any other model as not started, with no call", async () => {
    for (const model of [
      "openai/gpt-6.1-terra",
      "openai/gpt-6-astra ",
      "OPENAI/GPT-6-ASTRA",
      "gpt-6-astra",
      "",
      SENSITIVE,
    ]) {
      expectSafe(await caught(new GatewayAiRunner().run(payload({ model }))), "not_started");
    }
    for (const model of [undefined, null, 5, ["openai/gpt-6-astra"]]) {
      const error = await caught(
        new GatewayAiRunner().run(payload({ model: model as unknown as string })),
      );
      expectSafe(error, "not_started");
    }
    expect(gateway.streamResponse).not.toHaveBeenCalled();
  });

  it("R07 refuses instructions of another version as not started, with no call", async () => {
    for (const promptVersion of ["e2", "", "E1"]) {
      const error = await caught(new GatewayAiRunner().run(payload({ promptVersion })));
      expectSafe(error, "not_started");
    }
    expect(gateway.streamResponse).not.toHaveBeenCalled();
  });
});

describe("GatewayAiRunner: failures of the call", () => {
  it("R08 is not started only when the service itself says the request never began", async () => {
    for (const error of [
      new PaymentRequiredError(SENSITIVE, { outcome: "not_started" }),
      new RateLimitError(SENSITIVE, { outcome: "not_started", retryable: true }),
      new TimeoutError(SENSITIVE, { outcome: "not_started" }),
    ]) {
      gateway.streamResponse.mockRejectedValueOnce(error);
      expectSafe(await caught(new GatewayAiRunner().run(payload())), "not_started");
    }
    expect(gateway.streamResponse).toHaveBeenCalledTimes(3);
  });

  it("R09 a time-out before the answer began may have been charged", async () => {
    for (const outcome of ["unknown", "failed"] as const) {
      gateway.streamResponse.mockRejectedValueOnce(new TimeoutError(SENSITIVE, { outcome }));
      expectSafe(await caught(new GatewayAiRunner().run(payload())), "timed_out_in_flight");
    }
  });

  it("R10 every other failure before the answer began is a service error that may be charged", async () => {
    const failures: unknown[] = [
      new NetworkError(SENSITIVE, { outcome: "unknown" }),
      new CancelledError(SENSITIVE, { outcome: "unknown" }),
      new OperationFailedError(SENSITIVE, { outcome: "failed", httpStatus: 500 }),
      new RateLimitError(SENSITIVE, { outcome: "unknown", retryable: true, retryAfter: 1 }),
      new UnknownGatewayError(SENSITIVE),
      new Error(SENSITIVE),
      new TypeError(SENSITIVE),
      SENSITIVE,
      { code: "timeout", outcome: "not_started", message: SENSITIVE },
      null,
    ];
    for (const failure of failures) {
      gateway.streamResponse.mockRejectedValueOnce(failure);
      expectSafe(await caught(new GatewayAiRunner().run(payload())), "provider_error");
    }
    // One call per run, retryable or not.
    expect(gateway.streamResponse).toHaveBeenCalledTimes(failures.length);
  });

  it("R11 a break while the answer arrives is never not started and never repeated", async () => {
    const cases: [unknown, AiRunnerErrorCode][] = [
      [new NetworkError(SENSITIVE, { outcome: "unknown" }), "stream_aborted"],
      [new CancelledError(SENSITIVE, { outcome: "unknown" }), "stream_aborted"],
      [new OperationFailedError(SENSITIVE, { outcome: "failed" }), "stream_aborted"],
      // Even if the error claims nothing began: text had already arrived.
      [new NetworkError(SENSITIVE, { outcome: "not_started" }), "stream_aborted"],
      [new Error(SENSITIVE), "stream_aborted"],
      [new TimeoutError(SENSITIVE, { outcome: "unknown" }), "timed_out_in_flight"],
      [new TimeoutError(SENSITIVE, { outcome: "not_started" }), "timed_out_in_flight"],
    ];
    for (const [failure, code] of cases) {
      gateway.streamResponse.mockResolvedValueOnce(streamOf([delta(SENSITIVE)], failure));
      expectSafe(await caught(new GatewayAiRunner().run(payload())), code);
    }
    expect(gateway.streamResponse).toHaveBeenCalledTimes(cases.length);
  });

  it("R12 an answer that ends without being marked complete is reported as cut off", async () => {
    for (const events of [
      [],
      [delta(ANSWER)],
      [delta(ANSWER), { type: "response.incomplete" }],
      [delta(ANSWER), { type: "response.failed", response: { error: { message: SENSITIVE } } }],
    ]) {
      gateway.streamResponse.mockResolvedValueOnce(streamOf(events));
      expectSafe(await caught(new GatewayAiRunner().run(payload())), "stream_aborted");
    }
  });
});

describe("GatewayAiRunner: boundaries", () => {
  it("R13 is server only: no timer, abort, log, database, sign-in, request or entry point", () => {
    expect(runnerSource).not.toMatch(/AbortController|AbortSignal|signal\s*:|setTimeout|race\(/);
    expect(runnerSource).not.toMatch(/console\.|toJSON|\.message\b|\bcause\b|\.stack\b/);
    expect(runnerSource).not.toMatch(/supabase|client\.server|\.rpc\(|\.from\(|has_role/i);
    expect(runnerSource).not.toMatch(
      /createServerFn|createFileRoute|createMiddleware|getRequest|inputValidator|fetch\(/,
    );
    expect(runnerSource).not.toMatch(/process\.env|apiKey|import\(|retry\w*\s*\(/);
    expect([...runnerSource.matchAll(/from "([^"]+)"/g)].map((m) => m[1]).sort()).toEqual([
      "./ai-agent-runner",
      "./ai-analysis",
      "./ai-connection",
      "@lovable.dev/ai-gateway",
    ]);
    // One call site, with retries switched off.
    expect(runnerSource.match(/streamResponse\(/g)).toHaveLength(1);
    expect(runnerSource.match(/maxRetries: 0/g)).toHaveLength(1);
    // The model appears once, as the guard.
    expect(runnerSource.match(/"openai\/[^"]+"/g)).toEqual(['"openai/gpt-6-astra"']);
  });

  // A-03 evidence. The installed SDK offers no request time-out option, and its abort signal
  // does not confirm that the remote generation stopped. So the runner sets no time limit. When
  // an SDK update changes either fact this test fails, and the decision must be looked at again.
  it("R15 the SDK has no time-out option, and aborting does not prove the request stopped", () => {
    const types = readFileSync(
      path.resolve(__dirname, "../../node_modules/@lovable.dev/ai-gateway/dist/index.d.ts"),
      "utf8",
    );
    const fields = (name: string) => {
      const body = new RegExp(`interface ${name}[^{]*\\{([^}]*)\\}`).exec(types)?.[1] ?? "";
      return [...body.matchAll(/^\s*(\w+)\??:/gm)].map((m) => m[1]);
    };
    expect(fields("RequestOptions")).toEqual(["apiKey", "maxRetries", "retryWaitBudgetMs"]);
    expect(fields("CallOptions")).toEqual(["signal", "runId", "metadata"]);
    expect(types).toContain("Aborting does not confirm that remote generation stopped.");
  });

  it("R14 the fixed messages hold no ids, emails or service text", () => {
    expect(Object.keys(AI_RUNNER_MESSAGES).sort()).toEqual([
      "not_started",
      "provider_error",
      "stream_aborted",
      "timed_out_in_flight",
    ]);
    for (const message of Object.values(AI_RUNNER_MESSAGES)) {
      expect(message.length).toBeLessThanOrEqual(60);
      expect(message).not.toMatch(/@|[0-9a-f]{8}-|http|gpt|openai/i);
    }
  });
});
