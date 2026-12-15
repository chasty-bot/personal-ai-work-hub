import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

// Static checks of the D2-2-A test seed. The file is read as text; no SQL is run and no database
// is reached, so these checks do not show that the seed works on a real backend.
const repo = path.resolve(__dirname, "../..");
const seed = readFileSync(path.join(repo, "docs/testing/d2-2-a-test-seed.sql"), "utf8");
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
    // Every select fills a variable, feeds an insert or sits inside a check.
    for (const statement of code.split(";")) {
      if (/^\s*select\b/i.test(statement)) expect(statement).toMatch(/\binto v_\w+/);
    }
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
    const linkValues = [...code.matchAll(/auth_user_id\s*=\s*(\w+|'[^']*')/g)].map((m) => m[1]);
    expect(linkValues).toEqual(["null"]);
  });

  it("has no DELETE and no upsert: nothing can be removed or overwritten by id alone", () => {
    expect(code).not.toMatch(/\bdelete\b/i);
    expect(code).not.toMatch(/on conflict/i);
    expect(code).not.toMatch(/\bmerge\b/i);
  });

  it("runs every check, and can refuse, before the first write", () => {
    expect(checks).not.toMatch(/\b(insert|update|delete)\b/i);
    expect(writes).not.toMatch(/raise exception/);
    const written = [...writes.matchAll(/insert into public\.(\w+)/g)].map((m) => m[1]);
    expect(written).toEqual(["companies", "positions", "users", "user_roles", "user_companies"]);
    expect(writes.match(/\bupdate\b/gi)).toHaveLength(1);
  });

  it("refuses a collision on a unique key or a fixed id it cannot prove it owns", () => {
    // Unique keys held by other rows.
    expect(checks).toMatch(/u\.id <> all \(v_people\) and lower\(u\.email\) = any \(v_emails\)/);
    expect(checks).toMatch(/p\.id <> all \(v_positions\)\s+and p\.name in \(/);
    // All 13 fixed ids are counted, and compared with this seed's exact rows.
    expect(checks).toMatch(/c\.id = any \(v_companies\)/);
    expect(checks).toMatch(/p\.id = any \(v_positions\)/);
    expect(checks).toMatch(/u\.id = any \(v_people\)/);
    expect(checks).toContain(
      "on c.id = s.id and c.name = s.name and c.kind = s.kind and c.active = s.active",
    );
    expect(checks).toContain(
      "on p.id = s.id and p.name = s.name and p.permissions = s.permissions",
    );
    expect(checks).toMatch(
      /on u\.id = s\.id and u\.name = s\.name and u\.position_id = s\.position_id\s+and u\.active = s\.active/,
    );
    // Roles and company links of the six people: the total and the exact matches are both counted.
    expect(checks).toMatch(
      /into v_roles from public\.user_roles r where r\.user_id = any \(v_people\)/,
    );
    expect(checks).toMatch(
      /into v_links from public\.user_companies l where l\.user_id = any \(v_people\)/,
    );
    expect(checks).toContain("on r.user_id = s.user_id and r.role::text = s.role");
    expect(checks).toContain("on l.user_id = s.user_id and l.company_id = s.company_id");
    // Fresh means nothing at all; otherwise everything must be exact, or the seed refuses.
    const decision = checks.slice(checks.lastIndexOf("if v_found = 0 then")).replace(/\s+/g, " ");
    expect(decision).toContain(
      "if v_found = 0 then if v_roles <> 0 or v_links <> 0 then raise exception",
    );
    expect(decision).toContain(
      "elsif v_found <> 13 or v_exact <> 13 or v_roles <> 6 or v_roles_exact <> 6 or v_links <> 8 or v_links_exact <> 8 then raise exception",
    );
  });

  it("checks ownership against the very rows it writes", () => {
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
      "id,name,kind,active": [2, 4],
      "id,name,permissions": [2, 3],
      "id,name,email,position_id,active": [3, 6],
      "user_id,role": [2, 6],
      "user_id,company_id": [2, 8],
    };
    for (const [columns, [copies, rows]] of Object.entries(expected)) {
      const found = lists.get(columns) ?? [];
      expect(found).toHaveLength(copies);
      expect(new Set(found).size).toBe(1);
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

  it("writes only when fresh, and when exact changes nothing but an address and its sign-in link", () => {
    const branches = writes.replace(/\s+/g, " ");
    const fresh = branches.slice(
      branches.indexOf("if v_found = 0 then"),
      branches.indexOf(" else "),
    );
    const exact = branches.slice(branches.indexOf(" else "));
    expect(fresh.match(/insert into/g)).toHaveLength(5);
    expect(fresh).not.toMatch(/\bupdate\b/);
    expect(exact).not.toMatch(/insert into/);
    expect(exact).toContain(
      "update public.users u set email = s.email, auth_user_id = null from (values",
    );
    expect(exact).toContain("where u.id = s.id and lower(u.email) is distinct from s.email;");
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
