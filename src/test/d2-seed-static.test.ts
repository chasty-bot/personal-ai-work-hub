import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

// Static checks of the D2-2-A test seed. The file is read as text; no SQL is run and no database
// is reached, so these checks do not show that the seed works on a real backend.
const repo = path.resolve(__dirname, "../..");
const seed = readFileSync(path.join(repo, "docs/testing/d2-2-a-test-seed.sql"), "utf8");
const setupDoc = readFileSync(
  path.join(repo, "docs/testing/D2-2-A-isolated-backend-setup.md"),
  "utf8",
);
const stripComments = (text: string) =>
  text
    .split("\n")
    .map((line) => line.replace(/--.*$/, ""))
    .join("\n");
const code = stripComments(seed);
const END_OF_CHECKS = "-- ===== END OF CHECKS";
const checks = stripComments(seed.slice(0, seed.indexOf(END_OF_CHECKS)));
const writes = stripComments(seed.slice(seed.indexOf(END_OF_CHECKS)));
const migration = (name: string) =>
  readFileSync(path.join(repo, "drizzle/migrations", name), "utf8");

/** Every "(values ...) as s(columns)" list, keyed by its columns, with whitespace collapsed. */
function valueLists(text: string): Map<string, string[]> {
  const lists = new Map<string, string[]>();
  for (const match of text.matchAll(/\(values([\s\S]*?)\)\s+as s\(([^)]*)\)/g)) {
    const columns = (match[2] ?? "").replace(/\s+/g, "");
    const rows = (match[1] ?? "").replace(/\s+/g, " ").trim();
    lists.set(columns, [...(lists.get(columns) ?? []), rows]);
  }
  return lists;
}

describe("D2-2-A test seed (static)", () => {
  it("is one DO block with no psql syntax and nothing that returns or prints a value", () => {
    expect(seed.split(END_OF_CHECKS)).toHaveLength(2);
    expect(code.match(/\bdo \$seed\$/g)).toHaveLength(1);
    expect(code.trim().endsWith("$seed$;")).toBe(true);
    expect(code).not.toMatch(/^\s*\\/m);
    expect(code).not.toMatch(/:'|:"|\bbegin;|\bcommit;/);
    expect(code).not.toMatch(
      /set_config|current_setting|raise\s+(notice|info|warning|log|debug)|returning/i,
    );
    // No statement is a bare select: every select feeds an insert or sits inside a check.
    for (const statement of code.split(";")) expect(statement).not.toMatch(/^\s*select\b/i);
    expect(code).not.toMatch(/\binto v_\w+/);
  });

  it("holds only placeholder addresses, edited in one block, and never puts one in a message", () => {
    const addresses = seed.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g) ?? [];
    expect(addresses).toHaveLength(6);
    for (const address of addresses)
      expect(address).toMatch(/^replace-[a-z]+@d2-seed-placeholder\.invalid$/);
    expect(new Set(addresses).size).toBe(6);
    expect(seed.match(/TEST ACCOUNT E-MAILS/g)).toHaveLength(2);
    const messages = code.match(/raise exception\s+'[^']*'/g) ?? [];
    expect(messages).toHaveLength(8);
    for (const message of messages) expect(message).not.toMatch(/%|@|\|\|/);
    expect(code).not.toMatch(/raise exception[^;]*\busing\b/i);
    expect(checks).toMatch(/like '%\.invalid'/);
  });

  it("reads the address list through an explicit column, never a bare table alias", () => {
    const uses = code.match(/unnest\(v_emails\)[^\n]*/g) ?? [];
    expect(uses).toHaveLength(3);
    for (const use of uses) expect(use).toMatch(/^unnest\(v_emails\) as x\(email\)/);
    expect(code).not.toMatch(/\be (is null|like|!~)|distinct e\b/);
    expect(checks.match(/x\.email/g)?.length).toBeGreaterThanOrEqual(5);
  });

  it("does not depend on demo rows and uses only ids it declares", () => {
    expect(seed).not.toMatch(/0000000000[abc][1-5]'/);
    const ids = code.match(/'00000000-0000-4000-8000-[0-9a-f]{12}'/g) ?? [];
    expect(ids).toHaveLength(13);
    expect(new Set(ids).size).toBe(13);
    for (const id of ids) expect(id).toMatch(/-00000000d2[abc][0-6]'$/);
  });

  it("creates no account and changes no definition, grant, policy or function", () => {
    expect(code).not.toMatch(/\b(create|alter|drop|grant|revoke|truncate|perform|execute|call)\b/i);
    expect(code).not.toMatch(
      /auth\.users|link_user_account|save_member|start_agent_run|decide_suggestion/,
    );
    // The sign-in link is never written or cleared: the column does not appear at all.
    expect(code).not.toContain("auth_user_id");
  });

  it("only inserts: no UPDATE, DELETE, upsert or MERGE, so no existing row can change", () => {
    expect(code).not.toMatch(/\b(update|delete|merge)\b/i);
    expect(code).not.toMatch(/on conflict/i);
    expect(code).not.toMatch(/\bset\s+\w+\s*=/i);
  });

  it("runs every check, and can refuse, before the first write", () => {
    expect(checks).not.toMatch(/\b(insert|update|delete|merge)\b/i);
    expect(checks.match(/raise exception/g)).toHaveLength(8);
    expect(writes).not.toMatch(/raise exception/);
    // After the checks there is no branch: five plain inserts, in dependency order.
    expect(writes).not.toMatch(/\b(if|else|elsif|loop|case)\b/i);
    const statements = writes
      .replace(/\bend\s+\$seed\$;\s*$/, "")
      .split(";")
      .map((statement) => statement.trim())
      .filter(Boolean);
    expect(statements).toHaveLength(5);
    for (const statement of statements) expect(statement).toMatch(/^insert into public\.\w+ \(/);
    const written = [...writes.matchAll(/insert into public\.(\w+)/g)].map((m) => m[1]);
    expect(written).toEqual(["companies", "positions", "users", "user_roles", "user_companies"]);
  });

  it("refuses when any fixed id exists, whatever the row holds", () => {
    const flat = checks.replace(/\s+/g, " ");
    // One existing id of any of the three kinds is enough, with no comparison of content.
    expect(flat).toContain(
      "if exists (select 1 from public.companies c where c.id = any (v_companies)) " +
        "or exists (select 1 from public.positions p where p.id = any (v_positions)) " +
        "or exists (select 1 from public.users u where u.id = any (v_people)) then " +
        "raise exception 'D2 seed refused: a fixed test id already exists",
    );
    // A role or a company link on any of the six people ids refuses too.
    expect(flat).toContain(
      "if exists (select 1 from public.user_roles r where r.user_id = any (v_people)) " +
        "or exists (select 1 from public.user_companies l where l.user_id = any (v_people)) then " +
        "raise exception 'D2 seed refused: a role or company link exists",
    );
    // The arrays the checks use hold exactly the 13 declared ids.
    const array = (name: string) =>
      (code.match(new RegExp(`${name}\\s+uuid\\[\\] := array\\[([^\\]]*)\\]`))?.[1] ?? "")
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean);
    const declared = (prefix: string) =>
      [...code.matchAll(new RegExp(`\\b(${prefix}_\\w+)\\s+constant uuid`, "g"))].map((m) => m[1]);
    expect(array("v_companies")).toEqual(declared("c"));
    expect(array("v_positions")).toEqual(declared("p"));
    expect(array("v_people")).toEqual(declared("u"));
    expect(declared("c")).toHaveLength(4);
    expect(declared("p")).toHaveLength(3);
    expect(declared("u")).toHaveLength(6);
    // Nothing is left of the content-equality ("exact") path.
    expect(code).not.toMatch(/v_exact|v_found|v_roles|v_links|is distinct from/);
    expect(code).not.toMatch(/\bjoin\b/i);
  });

  it("refuses a unique key held by any existing row", () => {
    const flat = checks.replace(/\s+/g, " ");
    expect(flat).toContain(
      "if exists (select 1 from public.users u where lower(u.email) = any (v_emails)) then raise exception",
    );
    expect(flat).toMatch(/if exists \(select 1 from public\.positions p where p\.name in \(/);
  });

  it("writes each list of rows once and guards the names it writes", () => {
    const lists = valueLists(code);
    expect([...lists.keys()].sort()).toEqual(
      [
        "id,name,email,position_id,active",
        "id,name,kind,active",
        "id,name,permissions",
        "user_id,company_id",
        "user_id,role",
      ].sort(),
    );
    const expected: Record<string, [copies: number, rows: number]> = {
      "id,name,kind,active": [1, 4],
      "id,name,permissions": [1, 3],
      "id,name,email,position_id,active": [1, 6],
      "user_id,role": [1, 6],
      "user_id,company_id": [1, 8],
    };
    for (const [columns, [copies, rows]] of Object.entries(expected)) {
      const found = lists.get(columns) ?? [];
      expect(found).toHaveLength(copies);
      expect((found[0] ?? "").match(/\((c|p|u)_\w+,/g)).toHaveLength(rows);
    }
    // The position names guarded against collision are the names written.
    const guarded = checks.match(/p\.name in \(([^)]*)\)/)?.[1] ?? "";
    const names = [...(lists.get("id,name,permissions")?.[0] ?? "").matchAll(/'(D2 [^']+)'/g)].map(
      (m) => m[1],
    );
    expect(names).toHaveLength(3);
    for (const name of names) expect(guarded).toContain(`'${name}'`);
  });

  it("comes with no cleanup SQL: neither the seed nor the document can delete by fixed id", () => {
    expect(seed).not.toMatch(/\$cleanup\$/);
    expect(setupDoc).not.toMatch(/\$cleanup\$/);
    expect(setupDoc).not.toMatch(/\b(delete\s+from|truncate\s+(table\s+)?public|drop\s+table)\b/i);
    // No runnable block in the document changes data or definitions, or names a fixed test id.
    const blocks = [...setupDoc.matchAll(/```(\w*)\n([\s\S]*?)```/g)];
    expect(blocks.length).toBeGreaterThan(0);
    for (const [, , raw] of blocks) {
      const block = stripComments(raw ?? "");
      expect(block).not.toMatch(/\b(delete|update|insert|truncate|merge|drop|alter)\b/i);
      expect(block).not.toMatch(/\bdo\s+\$/i);
      expect(block).not.toMatch(/00000000d2[abc][0-6]/);
    }
    // The document states the consequence instead.
    expect(setupDoc).toContain("不支援在同一個 Backend 重跑");
    expect(setupDoc).toContain("不提供任何依固定 ID 刪除的陳述式");
  });

  it("uses only values the table definitions allow", () => {
    const allowed = migration("0003_add_ai_analyze_permission.sql").match(/'(\w+)'::text/g) ?? [];
    const permissions = new Set(allowed.map((p) => p.slice(1, p.indexOf("'", 1))));
    expect(permissions.has("ai_analyze")).toBe(true);
    const used = [...code.matchAll(/array\[('[a-z_]+'(?:, '[a-z_]+')*)\]/g)].flatMap((m) =>
      (m[1] ?? "").split(", ").map((p) => p.slice(1, -1)),
    );
    expect(used.length).toBeGreaterThan(0);
    for (const permission of used) expect(permissions.has(permission)).toBe(true);
    const core = migration("0000_create_core_schema.sql");
    expect(core).toContain("check (kind in ('company', 'clinic'))");
    expect(core).toContain("name text not null unique,");
    expect(core).toContain("unique (user_id, role)");
    expect(core).toContain("primary key (user_id, company_id)");
    expect(core).toContain(
      "create unique index users_email_lower_idx on public.users (lower(email));",
    );
    for (const kind of code.match(/'(company|clinic)'/g) ?? [])
      expect(["'company'", "'clinic'"]).toContain(kind);
    for (const name of code.match(/'D2 測試[^']+'/g) ?? [])
      expect([...name].length - 2).toBeLessThanOrEqual(50);
  });

  it("keeps the cases apart: analysis without management, management without analysis", () => {
    const positions = valueLists(code).get("id,name,permissions")?.[0] ?? "";
    expect(positions).toContain("(p_analyst, 'D2 測試分析員', array['ai_analyze', 'log_view'])");
    const manager =
      positions.match(/\(p_manager, 'D2 測試管理類人員', array\[([^\]]*)\]\)/)?.[1] ?? "";
    expect(manager).toContain("'member_manage'");
    expect(manager).not.toContain("ai_analyze");
    // Only the admin has the admin role; the manager case must not lean on it.
    const roles = valueLists(code).get("user_id,role")?.[0] ?? "";
    expect(roles.match(/'admin'/g)).toHaveLength(1);
    expect(roles).toContain("(u_manager, 'user')");
    // The no-company analyst and the admin have no company link; the marker is linked only to
    // people without ai_analyze.
    const links = valueLists(code).get("user_id,company_id")?.[0] ?? "";
    expect(links).not.toMatch(/\(u_nocompany,|\(u_admin,/);
    expect(links).not.toMatch(/\(u_(analyst|inactive),\s+c_marker\)/);
    expect(links).toMatch(/\(u_viewer,\s+c_marker\)/);
  });
});
