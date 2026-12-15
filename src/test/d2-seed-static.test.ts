import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

// Static checks of the D2-2-A test seed. The file is read as text; no SQL is run and no database
// is reached, so these checks do not show that the seed works on a real backend.
const repo = path.resolve(__dirname, "../..");
const seed = readFileSync(path.join(repo, "docs/testing/d2-2-a-test-seed.sql"), "utf8");
const code = seed
  .split("\n")
  .map((line) => line.replace(/--.*$/, ""))
  .join("\n");
const migration = (name: string) =>
  readFileSync(path.join(repo, "drizzle/migrations", name), "utf8");

describe("D2-2-A test seed (static)", () => {
  it("is one DO block with no psql syntax and nothing that returns or prints a value", () => {
    expect(code.match(/\bdo \$seed\$/g)).toHaveLength(1);
    expect(code.trim().endsWith("$seed$;")).toBe(true);
    expect(code).not.toMatch(/^\s*\\/m);
    expect(code).not.toMatch(/:'|:"|\bbegin;|\bcommit;/);
    expect(code).not.toMatch(
      /set_config|current_setting|raise\s+(notice|info|warning|log|debug)|returning/i,
    );
    // Every select sits inside a check; none stands alone as a statement that returns rows.
    expect(code).not.toMatch(/(^|;)\s*select\b/im);
  });

  it("holds only placeholder addresses, edited in one block, and never puts one in a message", () => {
    const addresses = seed.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g) ?? [];
    expect(addresses).toHaveLength(6);
    for (const address of addresses)
      expect(address).toMatch(/^replace-[a-z]+@d2-seed-placeholder\.invalid$/);
    expect(new Set(addresses).size).toBe(6);
    expect(seed.match(/TEST ACCOUNT E-MAILS/g)).toHaveLength(2);
    for (const message of code.match(/raise exception '[^']*'/g) ?? []) {
      expect(message).not.toMatch(/%|@|\|\|/);
    }
    expect(code).toMatch(/like '%\.invalid'/);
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
    expect(code).not.toMatch(/auth_user_id\s*=\s*'/);
    const written = [...code.matchAll(/insert into public\.(\w+)/g)].map((m) => m[1]);
    expect(written).toEqual(["companies", "positions", "users", "user_roles", "user_companies"]);
  });

  it("deletes only the roles and company links of its own six people", () => {
    const deletes = code.match(/delete from [^;]+;/g) ?? [];
    expect(deletes).toEqual([
      "delete from public.user_roles where user_id = any (v_people);",
      "delete from public.user_companies where user_id = any (v_people);",
    ]);
    expect(code).not.toMatch(/\bupdate public\./i);
  });

  it("clears a sign-in link when the address changes and never sets one", () => {
    expect(code).toContain(
      "auth_user_id = case when lower(u.email) = excluded.email then u.auth_user_id end",
    );
  });

  it("uses only values the table definitions allow", () => {
    const allowed = migration("0003_add_ai_analyze_permission.sql").match(/'(\w+)'::text/g) ?? [];
    const permissions = new Set(allowed.map((p) => p.slice(1, p.indexOf("'", 1))));
    expect(permissions.has("ai_analyze")).toBe(true);
    const used = [...code.matchAll(/'\{([a-z_,]+)\}'/g)].flatMap((m) => (m[1] ?? "").split(","));
    expect(used.length).toBeGreaterThan(0);
    for (const permission of used) expect(permissions.has(permission)).toBe(true);
    const core = migration("0000_create_core_schema.sql");
    expect(core).toContain("check (kind in ('company', 'clinic'))");
    expect(core).toContain("unique (user_id, role)");
    expect(core).toContain("primary key (user_id, company_id)");
    for (const name of code.match(/'D2 測試[^']+'/g) ?? [])
      expect([...name].length - 2).toBeLessThanOrEqual(50);
  });

  it("keeps the cases apart: analysis without management, management without analysis", () => {
    expect(code).toMatch(/p_analyst, 'D2 測試分析員', '\{ai_analyze,log_view\}'/);
    const manager = code.match(/p_manager, 'D2 測試管理類人員',\s*'\{([a-z_,]+)\}'/)?.[1] ?? "";
    expect(manager.split(",")).toContain("member_manage");
    expect(manager).not.toContain("ai_analyze");
    // Only the admin has the admin role; the manager case must not lean on it.
    expect(code.match(/'admin'/g)).toHaveLength(1);
    expect(code).toContain("(u_manager, 'user')");
    // The no-company analyst and the admin have no company link; the marker is linked only to
    // people without ai_analyze.
    const links = code.slice(code.indexOf("insert into public.user_companies"));
    expect(links).not.toMatch(/\(u_nocompany,|\(u_admin,/);
    expect(links).not.toMatch(/\(u_(analyst|inactive),\s+c_marker\)/);
    expect(links).toMatch(/\(u_viewer,\s+c_marker\)/);
  });
});
