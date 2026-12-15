// Stage E4-4-I: the "AI 分析" block of the AI 助理 page and how it is wired to the entry.
// The server function, the server-function hook and the page's data are stand-ins: no request
// leaves this process, and the real `runAiAnalysis` is never called.
// These tests do NOT prove that the function is in the shipped build (that is read from the build
// output and reported separately), nor anything about sign-in, a session or the database.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  AiAnalysisEntry,
  AiAnalysisPanel,
  type AiAnalysisPanelState,
} from "@/components/ai-analysis-entry";
import { describeAnalysisResult } from "@/components/ai-analysis-entry-view";
import componentSource from "@/components/ai-analysis-entry.tsx?raw";
import { ANALYSIS_ENTRY_MESSAGES, type AnalysisEntryResult } from "@/lib/ai-agent-analysis-entry";
import type { PermissionKey } from "@/lib/types";
import assistantSource from "@/routes/_authenticated/assistant.tsx?raw";

const spies = vi.hoisted(() => ({
  runAiAnalysis: vi.fn(),
  useServerFn: vi.fn((fn: unknown) => fn),
  testAiConnection: vi.fn(),
  previewAiSnapshot: vi.fn(),
  allowed: new Set<string>(),
}));

vi.mock("@/lib/ai-agent-analysis.functions", () => ({ runAiAnalysis: spies.runAiAnalysis }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: spies.useServerFn }));
vi.mock("@/lib/store", () => ({
  useAppData: () => ({
    tasks: [],
    members: [],
    companies: [],
    today: "2026-12-15",
    can: (key: PermissionKey) => spies.allowed.has(key),
    testAiConnection: spies.testAiConnection,
    previewAiSnapshot: spies.previewAiSnapshot,
  }),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  spies.allowed.clear();
});

const SECRETS = {
  runId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  companyId: "33333333-3333-4333-8333-333333333333",
  taskIds: ["T01", "T02"],
  rawText: '{"suggestions":[{"task":"T01"}]}',
  error: "PostgrestError: permission denied for table agent_runs",
  stack: "at runAnalysisWorkflow (ai-agent-workflow.ts:231)",
  userId: "11111111-1111-4111-8111-111111111111",
};
const LEAK =
  /aaaaaaaa-aaaa|33333333-3333|11111111-1111|T01|T02|suggestions"|PostgrestError|permission denied|agent_runs|ai-agent-workflow|sk-/;

function button(): HTMLButtonElement {
  return screen.getByRole("button", { name: /AI 分析|分析中/ });
}

function pokeEveryWay(target: HTMLElement): void {
  fireEvent.click(target);
  fireEvent.doubleClick(target);
  fireEvent.mouseDown(target);
  fireEvent.mouseUp(target);
  fireEvent.pointerDown(target);
  fireEvent.pointerUp(target);
  fireEvent.touchStart(target);
  fireEvent.touchEnd(target);
  target.focus();
  for (const key of ["Enter", " ", "Spacebar"]) {
    fireEvent.keyDown(target, { key });
    fireEvent.keyPress(target, { key, charCode: key === "Enter" ? 13 : 32 });
    fireEvent.keyUp(target, { key });
  }
  fireEvent.submit(target);
}

describe("U1 the block on the page is shut", () => {
  it("U1.1 shows 尚未開放, a disabled button and an explanation, and calls nothing on mount", () => {
    render(<AiAnalysisEntry />);
    expect(screen.getByText("AI 分析", { exact: true })).toBeInTheDocument();
    expect(screen.getByText("尚未開放", { exact: true })).toBeInTheDocument();
    expect(screen.getByText(/這項功能尚未開放，按鈕目前無法使用/)).toBeInTheDocument();
    expect(button()).toBeDisabled();
    expect(button()).toHaveTextContent("開始 AI 分析");
    expect(spies.runAiAnalysis).not.toHaveBeenCalled();
  });

  it("U1.2 clicks, touches and keys on the button never call the entry", () => {
    render(<AiAnalysisEntry />);
    pokeEveryWay(button());
    expect(spies.runAiAnalysis).not.toHaveBeenCalled();
    // Nothing changed on screen either.
    expect(button()).toHaveTextContent("開始 AI 分析");
    expect(screen.queryByText(/分析進行中/)).toBeNull();
  });

  it("U1.3 even with the disabled attribute stripped in the browser, the button does nothing", () => {
    render(<AiAnalysisEntry />);
    const target = button();
    target.removeAttribute("disabled");
    target.disabled = false;
    pokeEveryWay(target);
    expect(spies.runAiAnalysis).not.toHaveBeenCalled();
  });

  it("U1.4 keys anywhere in the block, and mounting it again, call nothing", () => {
    const first = render(<AiAnalysisEntry />);
    for (const key of ["Enter", " ", "a", "Escape"]) {
      fireEvent.keyDown(document.body, { key });
      fireEvent.keyDown(first.container, { key, ctrlKey: true });
    }
    first.unmount();
    render(<AiAnalysisEntry />);
    expect(spies.runAiAnalysis).not.toHaveBeenCalled();
  });

  it("U1.5 a shut panel never calls onStart, whatever state it is given", () => {
    const states: AiAnalysisPanelState[] = [
      { phase: "idle" },
      { phase: "running" },
      { phase: "done", result: { ok: false, status: "disabled", message: "x" } },
    ];
    for (const state of states) {
      const onStart = vi.fn();
      const view = render(<AiAnalysisPanel open={false} state={state} onStart={onStart} />);
      const target = within(view.container).getByRole("button");
      expect(target).toBeDisabled();
      target.removeAttribute("disabled");
      pokeEveryWay(target);
      expect(onStart).not.toHaveBeenCalled();
      view.unmount();
    }
  });
});

describe("U2 the page shows the block only to people with 執行 AI 分析", () => {
  async function renderPage() {
    const { Route } = await import("@/routes/_authenticated/assistant");
    const Page = Route.options.component;
    if (!Page) throw new Error("the assistant route has no component");
    return render(<Page />);
  }

  it("U2.1 without the permission: no AI 分析 block, no connection test, no preview", async () => {
    await renderPage();
    expect(screen.queryByText("AI 分析", { exact: true })).toBeNull();
    expect(screen.queryByRole("button", { name: "開始 AI 分析" })).toBeNull();
    expect(screen.queryByText("AI 連線測試")).toBeNull();
    expect(screen.queryByText("AI 分析資料預覽")).toBeNull();
    // The rest of the page is still there.
    expect(screen.getByText("今日工作摘要")).toBeInTheDocument();
    expect(spies.runAiAnalysis).not.toHaveBeenCalled();
  });

  it("U2.2 with the permission: three separate blocks, the existing two unchanged and usable", async () => {
    spies.allowed.add("ai_analyze");
    await renderPage();
    expect(screen.getByText("AI 連線測試")).toBeInTheDocument();
    expect(screen.getByText("AI 分析資料預覽")).toBeInTheDocument();
    expect(screen.getByText("AI 分析", { exact: true })).toBeInTheDocument();
    for (const title of [
      "今日工作摘要",
      "逾期提醒",
      "工作優先順序建議",
      "各公司任務進度",
      "異常預警",
      "人員工作負荷",
    ]) {
      expect(screen.getByText(title)).toBeInTheDocument();
    }
    expect(screen.getByRole("button", { name: "測試 AI 連線" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "產生資料預覽" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "開始 AI 分析" })).toBeDisabled();
    // Opening the page calls none of the three.
    expect(spies.runAiAnalysis).not.toHaveBeenCalled();
    expect(spies.testAiConnection).not.toHaveBeenCalled();
    expect(spies.previewAiSnapshot).not.toHaveBeenCalled();
  });
});

describe("U3 what a result would look like (stand-in results; the block stays shut)", () => {
  const refused = (
    status: "blocked" | "not_allowed" | "not_started" | "failed" | "unknown",
    message: string,
    mayHaveBeenCharged: boolean,
  ): AnalysisEntryResult => ({ ok: false, status, message, mayHaveBeenCharged });

  const cases: { name: string; result: AnalysisEntryResult; label: string; note: RegExp | null }[] =
    [
      {
        name: "disabled",
        result: { ok: false, status: "disabled", message: ANALYSIS_ENTRY_MESSAGES.disabled },
        label: "尚未開放",
        note: null,
      },
      {
        name: "success with counts",
        result: {
          ok: true,
          status: "success",
          message: ANALYSIS_ENTRY_MESSAGES.success,
          suggestionsCreated: 3,
          suggestionsDiscarded: 1,
        },
        label: "分析完成",
        note: /新增建議 3 筆，略過 1 筆/,
      },
      {
        name: "blocked: already running",
        result: refused("blocked", ANALYSIS_ENTRY_MESSAGES.blockedRunning, false),
        label: "目前無法分析",
        note: /沒有送出 AI 請求/,
      },
      {
        name: "blocked: an earlier unknown run",
        result: refused("blocked", ANALYSIS_ENTRY_MESSAGES.blockedUnknown, false),
        label: "目前無法分析",
        note: /沒有送出 AI 請求/,
      },
      {
        name: "not signed in",
        result: refused("not_allowed", ANALYSIS_ENTRY_MESSAGES.notSignedIn, false),
        label: "無法執行",
        note: /沒有送出 AI 請求/,
      },
      {
        name: "not allowed",
        result: refused("not_allowed", ANALYSIS_ENTRY_MESSAGES.notAllowed, false),
        label: "無法執行",
        note: /沒有送出 AI 請求/,
      },
      {
        name: "not started",
        result: refused("not_started", ANALYSIS_ENTRY_MESSAGES.notStarted, false),
        label: "沒有開始",
        note: /沒有送出 AI 請求/,
      },
      {
        name: "failed, not charged",
        result: refused("failed", ANALYSIS_ENTRY_MESSAGES.failedNotCharged, false),
        label: "分析沒有完成",
        note: /沒有送出 AI 請求/,
      },
      {
        name: "failed, possibly charged",
        result: refused("failed", ANALYSIS_ENTRY_MESSAGES.failedCharged, true),
        label: "分析沒有完成",
        note: /可能已經使用 AI 點數.*不要直接再試一次/,
      },
      {
        name: "unknown",
        result: refused("unknown", ANALYSIS_ENTRY_MESSAGES.unknown, true),
        label: "結果不明",
        note: /可能已經使用 AI 點數.*不要直接再試一次/,
      },
    ];

  it.each(cases)("U3.1 $name: fixed label, the fixed sentence, no way to run again", (entry) => {
    const onStart = vi.fn();
    render(
      <AiAnalysisPanel open state={{ phase: "done", result: entry.result }} onStart={onStart} />,
    );
    expect(screen.getByText(entry.label, { exact: true })).toBeInTheDocument();
    expect(screen.getByText(entry.result.message, { exact: true })).toBeInTheDocument();
    if (entry.note) expect(screen.getByText(entry.note)).toBeInTheDocument();
    // One button only, and it is off: no retry, in particular after an unknown result.
    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(1);
    expect(buttons[0]).toBeDisabled();
    expect(screen.queryByRole("button", { name: /重試|再試|重新/ })).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
    pokeEveryWay(button());
    expect(onStart).not.toHaveBeenCalled();
  });

  it("U3.2 a success whose counts could not be read shows no numbers", () => {
    render(
      <AiAnalysisPanel
        open
        state={{
          phase: "done",
          result: {
            ok: true,
            status: "success",
            message: ANALYSIS_ENTRY_MESSAGES.successNoCounts,
            suggestionsCreated: null,
            suggestionsDiscarded: null,
          },
        }}
        onStart={vi.fn()}
      />,
    );
    expect(screen.getByText(ANALYSIS_ENTRY_MESSAGES.successNoCounts)).toBeInTheDocument();
    expect(screen.queryByText(/新增建議/)).toBeNull();
  });

  it("U3.3 while running: says so, the button is off and cannot start a second run", () => {
    const onStart = vi.fn();
    render(<AiAnalysisPanel open state={{ phase: "running" }} onStart={onStart} />);
    expect(button()).toBeDisabled();
    expect(button()).toHaveTextContent("分析中…");
    expect(screen.getByText(/分析進行中/)).toBeInTheDocument();
    button().removeAttribute("disabled");
    pokeEveryWay(button());
    expect(onStart).not.toHaveBeenCalled();
  });

  it("U3.4 control: an open, idle panel does start once on a click (so the tests above can fail)", () => {
    const onStart = vi.fn();
    render(<AiAnalysisPanel open state={{ phase: "idle" }} onStart={onStart} />);
    expect(button()).toBeEnabled();
    expect(screen.queryByText("尚未開放", { exact: true })).toBeNull();
    fireEvent.click(button());
    expect(onStart).toHaveBeenCalledTimes(1);
  });
});

describe("U4 nothing but the fixed wording reaches the screen", () => {
  const statuses = [
    "success",
    "blocked",
    "not_allowed",
    "not_started",
    "failed",
    "unknown",
    "disabled",
  ];

  it.each(statuses)(
    "U4.1 %s with extra fields and a tampered sentence shows none of it",
    (status) => {
      const tampered = {
        ok: status === "success",
        status,
        message: `${SECRETS.error} run ${SECRETS.runId} ${SECRETS.rawText}`,
        suggestionsCreated: SECRETS.runId,
        suggestionsDiscarded: -5,
        mayHaveBeenCharged: "no",
        ...SECRETS,
        flags: [{ type: "name", text: "林雅婷" }],
      } as unknown as AnalysisEntryResult;
      const view = render(
        <AiAnalysisPanel open state={{ phase: "done", result: tampered }} onStart={vi.fn()} />,
      );
      const text = view.container.textContent ?? "";
      expect(text).not.toMatch(LEAK);
      expect(text).not.toMatch(/林雅婷/);
      expect(view.container.innerHTML).not.toMatch(LEAK);
      // The sentence shown is one of the fixed ones.
      const shown = describeAnalysisResult(tampered);
      expect(Object.values(ANALYSIS_ENTRY_MESSAGES)).toContain(shown.message);
      expect(shown.created).toBeNull();
      expect(shown.discarded).toBeNull();
    },
  );

  it("U4.2 a status that is not on the list is shown as 結果不明 and treated as possibly charged", () => {
    const odd = {
      ok: true,
      status: "done",
      message: SECRETS.error,
    } as unknown as AnalysisEntryResult;
    const shown = describeAnalysisResult(odd);
    expect(shown.status).toBe("unknown");
    expect(shown.message).toBe(ANALYSIS_ENTRY_MESSAGES.unknown);
    expect(shown.mayHaveBeenCharged).toBe(true);
    const inherited = {
      ok: true,
      status: "toString",
      message: "x",
    } as unknown as AnalysisEntryResult;
    expect(describeAnalysisResult(inherited).status).toBe("unknown");
  });
});

describe("U5 wiring (source only; the build output is checked separately)", () => {
  const imports = (source: string) => [...source.matchAll(/from "([^"]+)"/g)].map((m) => m[1]);

  it("U5.1 the page imports the block and the block imports the declaration, both statically", () => {
    expect(imports(assistantSource)).toContain("@/components/ai-analysis-entry");
    expect(imports(componentSource)).toContain("@/lib/ai-agent-analysis.functions");
    expect(assistantSource).toContain('{can("ai_analyze") ? <AiAnalysisEntry /> : null}');
    expect(assistantSource).not.toMatch(/runAiAnalysis|ai-agent-analysis\.(functions|server)/);
  });

  it("U5.2 the block imports no server-only module and reads nothing to send", () => {
    for (const specifier of imports(componentSource)) expect(specifier).not.toMatch(/\.server$/);
    expect(componentSource).not.toMatch(/import\(/);
    expect(componentSource).not.toMatch(
      /fetch\(|supabase|localStorage|process\.env|import\.meta\.env/,
    );
    expect(componentSource).not.toMatch(/setTimeout|setInterval|useEffect|retry\s*[:(=]/i);
    // One call site, with no argument; the page passes a literal false.
    expect(componentSource.match(/callAnalysis\(/g)).toEqual(["callAnalysis("]);
    expect(componentSource).toContain("await callAnalysis();");
    expect(componentSource.match(/open=\{false\}/g)).toHaveLength(1);
    expect(componentSource).not.toMatch(/open=\{(?!false\})/);
  });
});
