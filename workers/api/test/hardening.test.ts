import { beforeAll, describe, expect, it } from "vitest";
import type { Env, RateLimiter } from "../src/env";
import { makeApp, makeSigner, signToken, type Signer } from "./helpers";

/** Endurecimento (auditoria de segurança): cabeçalhos da API, MFA de administrador e limite por usuário. */

describe("endurecimento da API", () => {
  let signer: Signer;
  beforeAll(async () => {
    signer = await makeSigner("k1");
  });
  const stub = (async () => new Response("{}", { status: 200 })) as typeof fetch;
  const app = (override: Partial<Env> = {}) => makeApp(signer, stub, override);

  it("toda resposta traz HSTS, CSP restritiva, Referrer-Policy e proteção contra enquadramento", async () => {
    for (const r of [await app()("/healthz"), await app()("/v1/me"), await app()("/rota-inexistente")]) {
      expect(r.headers.get("Strict-Transport-Security")).toMatch(/max-age=\d{7,}/);
      expect(r.headers.get("Content-Security-Policy")).toBe("default-src 'none'; frame-ancestors 'none'");
      expect(r.headers.get("Referrer-Policy")).toBe("no-referrer");
      expect(r.headers.get("X-Frame-Options")).toBe("DENY");
      expect(r.headers.get("X-Content-Type-Options")).toBe("nosniff");
    }
  });

  it("administrador SEM segundo fator (aal1) é recusado com mfa_required; usuário comum continua admin_required", async () => {
    const a = app();
    const noMfa = await signToken(signer, { uid: "adm", admin: true, aal: "aal1" });
    const r = await a("/v1/admin/overview", {}, noMfa);
    expect(r.status).toBe(403);
    expect(((await r.json()) as { error: { code: string } }).error.code).toBe("mfa_required");

    const plain = await signToken(signer, { uid: "u", aal: "aal2" });
    const p = await a("/v1/admin/overview", {}, plain);
    expect(((await p.json()) as { error: { code: string } }).error.code).toBe("admin_required");
  });

  it("administrador com MFA (aal2) passa pela porta do MFA", async () => {
    const ok = await signToken(signer, { uid: "adm", admin: true, aal: "aal2" });
    const r = await app()("/v1/admin/overview", {}, ok);
    const code = ((await r.json().catch(() => ({}))) as { error?: { code: string } }).error?.code;
    expect(code).not.toBe("mfa_required");
    expect(code).not.toBe("admin_required");
  });

  it("ADMIN_REQUIRE_MFA=false desliga só a exigência de MFA (ambientes de teste), nunca a de papel admin", async () => {
    const a = app({ ADMIN_REQUIRE_MFA: "false" });
    const adminNoMfa = await signToken(signer, { uid: "adm", admin: true, aal: "aal1" });
    const code = async (t: string) => (((await (await a("/v1/admin/overview", {}, t)).json().catch(() => ({}))) as { error?: { code: string } }).error?.code);
    expect(await code(adminNoMfa)).not.toBe("mfa_required");
    expect(await code(await signToken(signer, { uid: "u" }))).toBe("admin_required");
  });

  it("limite por usuário: sem saldo => 429 com Retry-After; limitador fora do ar NÃO derruba a API; sem binding = sem limite", async () => {
    const token = await signToken(signer, { uid: "u1" });
    const keys: string[] = [];
    const deny: RateLimiter = { limit: async ({ key }) => (keys.push(key), { success: false }) };
    const r = await app({ RATE_LIMITER: deny })("/v1/me", {}, token);
    expect(r.status).toBe(429);
    expect(r.headers.get("Retry-After")).toBe("60");
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatch(/^u:[0-9a-f-]{36}$/);

    const broken: RateLimiter = { limit: async () => { throw new Error("indisponível"); } };
    expect((await app({ RATE_LIMITER: broken })("/v1/me", {}, token)).status).not.toBe(429);
    expect((await app()("/v1/me", {}, token)).status).not.toBe(429);
  });

  it("requisição sem token válido NÃO consome o limite de nenhum usuário", async () => {
    let calls = 0;
    const counting: RateLimiter = { limit: async () => (calls++, { success: true }) };
    const r = await app({ RATE_LIMITER: counting })("/v1/me");
    expect(r.status).toBe(401);
    expect(calls).toBe(0);
  });
});
