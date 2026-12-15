// Stage E4-4-I: the "AI 分析" block of the AI 助理 page and how it is wired to the entry.
// The server function, the server-function hook and the page's data are stand-ins: no request
// leaves this process, and the real `runAiAnalysis` is never called.
// These tests do NOT prove that the function is in the shipped build (that is read from the build
// output and reported separately), nor anything about sign-in, a session or the database.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import ts from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AiAnalysisEntry, AnalysisResultNotice } from "@/components/ai-analysis-entry";
import { describeAnalysisResult } from "@/components/ai-analysis-entry-view";
import viewSource from "@/components/ai-analysis-entry-view.ts?raw";
import componentSource from "@/components/ai-analysis-entry.tsx?raw";
import { ANALYSIS_ENTRY_MESSAGES, type AnalysisEntryResult } from "@/lib/ai-agent-analysis-entry";
import type { PermissionKey } from "@/lib/types";
import assistantSource from "@/routes/_authenticated/assistant.tsx?raw";

const spies = vi.hoisted(() => ({
  functionsLoaded: 0,
  runAiAnalysis: vi.fn(),
  useServerFn: vi.fn(),
  testAiConnection: vi.fn(),
  previewAiSnapshot: vi.fn(),
  allowed: new Set<string>(),
}));

vi.mock("@/lib/ai-agent-analysis.functions", () => {
  spies.functionsLoaded += 1;
  return { runAiAnalysis: spies.runAiAnalysis };
});
// If the block ever asked for a server-function caller, this would record it.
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
  return screen.getByRole("button", { name: "開始 AI 分析" });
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

function expectNoCall(): void {
  expect(spies.runAiAnalysis).not.toHaveBeenCalled();
  expect(spies.useServerFn).not.toHaveBeenCalled();
}

describe("U1 the block on the page cannot run anything", () => {
  it("U1.1 shows 尚未開放, an explanation and a disabled button; asks for no server-function caller", () => {
    render(<AiAnalysisEntry />);
    expect(screen.getByText("AI 分析", { exact: true })).toBeInTheDocument();
    expect(screen.getByText("尚未開放", { exact: true })).toBeInTheDocument();
    expect(screen.getByText(/這項功能尚未開放，按鈕目前無法使用/)).toBeInTheDocument();
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(button()).toBeDisabled();
    expect(button()).toHaveAttribute("type", "button");
    expectNoCall();
  });

  it("U1.2 clicks, touches and keys on the button call nothing and change nothing", () => {
    const view = render(<AiAnalysisEntry />);
    const before = view.container.innerHTML;
    pokeEveryWay(button());
    expectNoCall();
    expect(view.container.innerHTML).toBe(before);
  });

  it("U1.3 with the disabled attribute stripped in the browser there is still nothing to run", () => {
    const view = render(<AiAnalysisEntry />);
    const target = button();
    target.removeAttribute("disabled");
    target.disabled = false;
    const before = view.container.innerHTML;
    pokeEveryWay(target);
    expectNoCall();
    expect(view.container.innerHTML).toBe(before);
  });

  it("U1.4 keys anywhere, every element of the block, and mounting it again call nothing", () => {
    const first = render(<AiAnalysisEntry />);
    for (const key of ["Enter", " ", "a", "Escape"]) {
      fireEvent.keyDown(document.body, { key });
      fireEvent.keyDown(first.container, { key, ctrlKey: true });
    }
    for (const element of first.container.querySelectorAll<HTMLElement>("*")) {
      fireEvent.click(element);
      fireEvent.keyDown(element, { key: "Enter" });
    }
    first.unmount();
    render(<AiAnalysisEntry />);
    expectNoCall();
  });

  it("U1.5 the block takes no props: nothing passed to it can turn the button on", () => {
    const Loose = AiAnalysisEntry as unknown as (props: Record<string, unknown>) => React.ReactNode;
    render(
      <Loose
        open
        enabled
        disabled={false}
        onStart={spies.runAiAnalysis}
        state={{ phase: "idle" }}
      />,
    );
    expect(button()).toBeDisabled();
    pokeEveryWay(button());
    expectNoCall();
    expect(AiAnalysisEntry).toHaveLength(0);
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
    expectNoCall();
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
    expect(button()).toBeDisabled();
    pokeEveryWay(button());
    // Opening the page, and poking the AI 分析 button, calls none of the three.
    expectNoCall();
    expect(spies.testAiConnection).not.toHaveBeenCalled();
    expect(spies.previewAiSnapshot).not.toHaveBeenCalled();
  });
});

describe("U3 what a result would look like (display only, stand-in results, mounted nowhere)", () => {
  const refused = (
    status: "blocked" | "not_allowed" | "not_started" | "failed" | "unknown",
    message: string,
    mayHaveBeenCharged: boolean,
  ): AnalysisEntryResult => ({ ok: false, status, message, mayHaveBeenCharged });

  const cases: {
    name: string;
    result: AnalysisEntryResult;
    label: string;
    note: RegExp | null;
  }[] = [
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

  it.each(cases)("U3.1 $name: fixed label and sentence, and nothing to press", (entry) => {
    const view = render(<AnalysisResultNotice result={entry.result} />);
    expect(screen.getByText(entry.label, { exact: true })).toBeInTheDocument();
    expect(screen.getByText(entry.result.message, { exact: true })).toBeInTheDocument();
    if (entry.note) expect(screen.getByText(entry.note)).toBeInTheDocument();
    // Display only: no button, link or field, so no retry — in particular after an unknown result.
    expect(view.container.querySelectorAll("button, a, input, [role], [tabindex]")).toHaveLength(0);
    for (const element of view.container.querySelectorAll<HTMLElement>("*")) pokeEveryWay(element);
    expectNoCall();
  });

  it("U3.2 a success whose counts could not be read shows no numbers", () => {
    render(
      <AnalysisResultNotice
        result={{
          ok: true,
          status: "success",
          message: ANALYSIS_ENTRY_MESSAGES.successNoCounts,
          suggestionsCreated: null,
          suggestionsDiscarded: null,
        }}
      />,
    );
    expect(screen.getByText(ANALYSIS_ENTRY_MESSAGES.successNoCounts)).toBeInTheDocument();
    expect(screen.queryByText(/新增建議/)).toBeNull();
  });

  it("U3.3 the page block never shows a result, and the result view is mounted by no page", () => {
    const view = render(<AiAnalysisEntry />);
    expect(view.container.textContent).not.toMatch(/分析完成|結果不明|新增建議|可能已經使用/);
    expect(assistantSource).not.toMatch(/AnalysisResultNotice|describeAnalysisResult/);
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
      const view = render(<AnalysisResultNotice result={tampered} />);
      const text = view.container.textContent ?? "";
      expect(text).not.toMatch(LEAK);
      expect(text).not.toMatch(/林雅婷/);
      expect(view.container.innerHTML).not.toMatch(LEAK);
      // The sentence shown is one of the fixed ones.
      const shown = describeAnalysisResult(tampered);
      expect(Object.values(ANALYSIS_ENTRY_MESSAGES)).toContain(shown.message);
      expect(shown.created).toBeNull();
      expect(shown.discarded).toBeNull();
      expect(Object.keys(shown).sort()).toEqual([
        "created",
        "discarded",
        "label",
        "mayHaveBeenCharged",
        "message",
        "status",
        "tone",
      ]);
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

// ---------------------------------------------------------------------------------------------
// U5: the component file itself, read with the TypeScript parser (comments do not count).
// ---------------------------------------------------------------------------------------------

interface FileFacts {
  /** Specifier -> the names bound from it ([] for a bare `import "x"`). */
  imports: Map<string, string[]>;
  identifiers: Set<string>;
  jsxAttributes: Set<string>;
  calls: Set<string>;
  dynamicImports: number;
}

function factsOf(name: string, source: string): FileFacts {
  const file = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const facts: FileFacts = {
    imports: new Map(),
    identifiers: new Set(),
    jsxAttributes: new Set(),
    calls: new Set(),
    dynamicImports: 0,
  };
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.importClause;
      const names: string[] = [];
      if (clause?.name) names.push(clause.name.text);
      const bindings = clause?.namedBindings;
      if (bindings && ts.isNamespaceImport(bindings)) names.push(bindings.name.text);
      if (bindings && ts.isNamedImports(bindings)) {
        for (const element of bindings.elements) names.push(element.name.text);
      }
      facts.imports.set(node.moduleSpecifier.text, names);
      return; // import names are not uses
    }
    if (ts.isIdentifier(node)) facts.identifiers.add(node.text);
    if (ts.isJsxAttribute(node)) facts.jsxAttributes.add(node.name.getText(file));
    if (ts.isCallExpression(node)) {
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword) facts.dynamicImports += 1;
      else facts.calls.add(node.expression.getText(file));
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return facts;
}

describe("U5 wiring and the absence of any way to run (source; the build is checked separately)", () => {
  const component = factsOf("ai-analysis-entry.tsx", componentSource);
  const view = factsOf("ai-analysis-entry-view.ts", viewSource);

  it("U5.1 the page imports the block, and the block names the declaration file without binding it", () => {
    const assistant = factsOf("assistant.tsx", assistantSource);
    expect(assistant.imports.get("@/components/ai-analysis-entry")).toEqual(["AiAnalysisEntry"]);
    expect(assistantSource).toContain('{can("ai_analyze") ? <AiAnalysisEntry /> : null}');
    expect(assistant.identifiers.has("runAiAnalysis")).toBe(false);
    expect([...assistant.imports.keys()].some((s) => s.includes("ai-agent-analysis."))).toBe(false);

    // A bare import: the file is part of the build, and there is no name to call.
    expect(component.imports.get("@/lib/ai-agent-analysis.functions")).toEqual([]);
    expect(component.identifiers.has("runAiAnalysis")).toBe(false);
    // The stand-in for that file was loaded by importing the component, and never called.
    expect(spies.functionsLoaded).toBe(1);
    expectNoCall();
  });

  it("U5.2 the block has no caller, no handler, no state and no flag", () => {
    for (const name of [
      "useServerFn",
      "callAnalysis",
      "start",
      "onStart",
      "open",
      "enabled",
      "enable",
      "canStart",
      "useState",
      "useReducer",
      "useCallback",
      "useEffect",
      "useRef",
      "useMutation",
      "fetch",
      "setTimeout",
      "setInterval",
      "addEventListener",
    ]) {
      expect(component.identifiers.has(name), name).toBe(false);
    }
    expect([...component.jsxAttributes].filter((name) => /^on[A-Z]/.test(name))).toEqual([]);
    expect([...component.jsxAttributes].sort()).toEqual(["className", "disabled", "tone", "type"]);
    // The only function called anywhere in the file is the display rule.
    expect([...component.calls]).toEqual(["describeAnalysisResult"]);
    expect(component.dynamicImports).toBe(0);
    expect(component.imports.has("@tanstack/react-start")).toBe(false);
    expect(component.imports.has("react")).toBe(false);
    // `disabled` is written bare, not as an expression that could become false.
    expect(componentSource).toContain('<Button type="button" disabled>');
    expect(componentSource).not.toMatch(/disabled=/);
  });

  it("U5.3 neither file imports a server-only module or anything that could send a request", () => {
    for (const facts of [component, view]) {
      for (const specifier of facts.imports.keys()) {
        expect(specifier).not.toMatch(/\.server$|supabase|ai-gateway|@tanstack\/react-start/);
      }
      expect(facts.dynamicImports).toBe(0);
      for (const name of ["fetch", "XMLHttpRequest", "localStorage", "process", "window"]) {
        expect(facts.identifiers.has(name), name).toBe(false);
      }
    }
    expect([...view.imports.keys()]).toEqual(["@/lib/ai-agent-analysis-entry"]);
  });
});
