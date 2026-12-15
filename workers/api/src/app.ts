import {
  DEFAULT_PREFERENCES,
  PreferencesInputSchema,
  ProfileInputSchema,
  type Preferences,
  type Profile,
} from "@lifeflow/shared";
import {
  defaultKeyResolver,
  extractBearerToken,
  verifySupabaseToken,
  type AuthenticatedUser,
  type KeyResolver,
} from "./auth";
import type { Env } from "./env";
import { HttpError } from "./errors";
import { DbClient, type DocData } from "./db";
import { handleAgenda } from "./agenda";
import { handleAi } from "./ai/routes";
import type { PaymentProvider } from "./billing/provider";
import { handleAdmin } from "./admin/routes";
import { handleAccount } from "./account/routes";
import { handleBilling } from "./billing/routes";
import { createSystemDb } from "./system";
import { handleWebhook } from "./billing/webhook";
import type { LLMProvider, SpeechToTextProvider } from "./ai/providers";
import { handleFinance } from "./finance";
import { allow, json, parseBody } from "./http";
import { log } from "./logger";

export interface AppDeps {
  fetchImpl?: typeof fetch;
  keyResolver?: (env: Env) => KeyResolver;
  now?: () => Date;
  /** Substitutos de provedores (testes). Em produção são criados a partir do ambiente. */
  llm?: LLMProvider;
  stt?: SpeechToTextProvider;
  payments?: PaymentProvider;
}

/** Itens indispensáveis para operar em produção. Vazio = pronto.  */
export function readinessProblems(env: Env): string[] {
  const problems: string[] = [];
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.(co|in)\/?$/.test(env.SUPABASE_URL ?? "")) problems.push("supabase_url");
  if (!env.SUPABASE_PUBLISHABLE_KEY) problems.push("supabase_publishable_key");
  if (!/^https:\/\//.test(env.ALLOWED_ORIGIN)) problems.push("allowed_origin_https");
  if (env.JWKS_URL) problems.push("jwks_url_override");
  if (!env.SUPABASE_SECRET_KEY) problems.push("supabase_secret_key");
  if (!env.MERCADOPAGO_ACCESS_TOKEN || !env.MERCADOPAGO_WEBHOOK_SECRET) problems.push("payments");
  if (!env.WEB_BASE_URL || !env.API_PUBLIC_URL) problems.push("public_urls");
  if (!env.DEEPSEEK_API_KEY) problems.push("llm");
  return problems;
}

export function createHandler(deps: AppDeps = {}) {
  const now = deps.now ?? (() => new Date());
  const resolveKeys = deps.keyResolver ?? defaultKeyResolver;

  return async function handle(request: Request, env: Env): Promise<Response> {
    const requestId = crypto.randomUUID();
    const started = Date.now();
    const url = new URL(request.url);
    const base = { requestId, method: request.method, path: url.pathname };
    let uid: string | undefined;

    const finish = (response: Response, errorCode?: string): Response => {
      const headers = new Headers(response.headers);
      headers.set("X-Request-Id", requestId);
      headers.set("X-Content-Type-Options", "nosniff");
      headers.set("Cache-Control", "private, no-store");
      // API pura (JSON/CSV): nada aqui deve ser carregado como página, enquadrado ou lembrar a origem.
      headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
      headers.set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
      headers.set("Referrer-Policy", "no-referrer");
      headers.set("X-Frame-Options", "DENY");
      applyCors(headers, request, env);
      const final = new Response(response.body, { status: response.status, headers });
      log(final.status >= 500 ? "error" : "info", "request", {
        ...base,
        status: final.status,
        durationMs: Date.now() - started,
        ...(uid ? { uid } : {}),
        ...(errorCode ? { errorCode } : {}),
      });
      return final;
    };

    try {
      if (request.method === "OPTIONS") return finish(new Response(null, { status: 204 }));
      if (url.pathname === "/healthz") {
        if (request.method !== "GET") throw new HttpError(405, "method_not_allowed", "Método não permitido");
        return finish(json({ status: "ok" }));
      }
      if (url.pathname === "/readyz") {
        // Prontidão para produção: só o veredito (sem detalhes públicos); os detalhes vão para o log e o painel admin.
        if (request.method !== "GET") throw new HttpError(405, "method_not_allowed", "Método não permitido");
        const problems = readinessProblems(env);
        if (problems.length > 0) {
          log("warn", "not_ready", { ...base, problems: problems.join(",") });
          return finish(json({ status: "not_ready" }, 503), "not_ready");
        }
        return finish(json({ status: "ready" }));
      }
      if (url.pathname === "/webhooks/mercadopago") {
        return finish(await handleWebhook(request, url, { env, fetchImpl: deps.fetchImpl ?? fetch, ...(deps.payments ? { payments: deps.payments } : {}) }, now));
      }
      if (!url.pathname.startsWith("/v1/")) throw new HttpError(404, "not_found", "Rota não encontrada");

      // Autenticação: a identidade vem somente do token validado, nunca do cliente.
      const token = extractBearerToken(request);
      const user: AuthenticatedUser = await verifySupabaseToken(token, env, resolveKeys(env));
      uid = user.uid;

      // Limite por usuário (se o binding existir). Falhar do lado do limitador NÃO derruba a API.
      if (env.RATE_LIMITER) {
        const verdict = await env.RATE_LIMITER.limit({ key: `u:${user.uid}` }).catch(() => ({ success: true }));
        if (!verdict.success) throw new HttpError(429, "rate_limited", "Muitas requisições; tente novamente em instantes", { "Retry-After": "60" });
      }

      const db = new DbClient(env, {
        accessToken: token,
        ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
      });

      const response = await route(request, url, user, db, now, env, deps);
      return finish(response);
    } catch (error) {
      if (error instanceof HttpError) {
        return finish(
          json({ error: { code: error.code, message: error.message, requestId } }, error.status, error.headers),
          error.code,
        );
      }
      log("error", "unhandled_error", { ...base, errorCode: "internal_error" });
      return finish(
        json({ error: { code: "internal_error", message: "Erro interno", requestId } }, 500),
        "internal_error",
      );
    }
  };
}

async function route(
  request: Request,
  url: URL,
  user: AuthenticatedUser,
  db: DbClient,
  now: () => Date,
  env: Env,
  deps: AppDeps,
): Promise<Response> {
  const method = request.method;
  // Todos os caminhos de documento são derivados do uid do token.
  const profilePath = `users/${user.uid}`;
  const prefsPath = `users/${user.uid}/preferences/app`;

  const finance = await handleFinance({ request, url, uid: user.uid, db, now });
  if (finance) return finance;
  const agenda = await handleAgenda({ request, url, uid: user.uid, db, now });
  if (agenda) return agenda;
  if (url.pathname.startsWith("/v1/admin/")) {
    // Autorização no servidor: a claim vem do token já validado, nunca do cliente.
    if (!user.admin) throw new HttpError(403, "admin_required", "Acesso restrito a administradores");
    // Conta privilegiada: segundo fator obrigatório (o JWT só traz `aal2` depois de verificar o fator).
    if (env.ADMIN_REQUIRE_MFA !== "false" && user.aal !== "aal2") {
      throw new HttpError(403, "mfa_required", "Administradores precisam entrar com verificação em duas etapas (MFA)");
    }
    return handleAdmin({ request, url, uid: user.uid, ...(user.email ? { email: user.email } : {}), now, sys: await createSystemDb(env, deps.fetchImpl ?? fetch), env });
  }
  const account = await handleAccount(
    { request, url, uid: user.uid, db, now },
    { env, fetchImpl: deps.fetchImpl ?? fetch, ...(deps.payments ? { payments: deps.payments } : {}), ...(user.authTime !== undefined ? { authTime: user.authTime } : {}) },
  );
  if (account) return account;
  const billing = await handleBilling(
    { request, url, uid: user.uid, db, now },
    { env, fetchImpl: deps.fetchImpl ?? fetch, ...(deps.payments ? { payments: deps.payments } : {}), ...(user.email ? { email: user.email } : {}) },
  );
  if (billing) return billing;
  const ai = await handleAi(
    { request, url, uid: user.uid, db, now },
    {
      env,
      fetchImpl: deps.fetchImpl ?? fetch,
      ...(deps.llm ? { llm: deps.llm } : {}),
      ...(deps.stt ? { stt: deps.stt } : {}),
    },
  );
  if (ai) return ai;

  switch (url.pathname) {
    case "/v1/me": {
      allow(method, ["GET"]);
      return json({ uid: user.uid, ...(user.email ? { email: user.email } : {}) });
    }
    case "/v1/profile": {
      allow(method, ["GET", "PUT"]);
      if (method === "GET") {
        const stored = await db.get(profilePath);
        if (!stored) throw new HttpError(404, "not_found", "Perfil ainda não criado");
        return json(stored as unknown as Profile);
      }
      const input = await parseBody(request, ProfileInputSchema);
      const existing = await db.get(profilePath);
      const timestamp = now().toISOString();
      const createdAt = typeof existing?.["createdAt"] === "string" ? existing["createdAt"] : timestamp;
      const doc: DocData = { ...input, uid: user.uid, createdAt, updatedAt: timestamp };
      await db.upsert(profilePath, doc);
      return json(doc as unknown as Profile);
    }
    case "/v1/preferences": {
      allow(method, ["GET", "PUT", "DELETE"]);
      if (method === "GET") {
        const stored = await db.get(prefsPath);
        if (!stored) {
          const defaults: Preferences = { ...DEFAULT_PREFERENCES, uid: user.uid, updatedAt: now().toISOString() };
          return json({ ...defaults, stored: false });
        }
        return json({ ...(stored as unknown as Preferences), stored: true });
      }
      if (method === "DELETE") {
        await db.delete(prefsPath);
        return new Response(null, { status: 204 });
      }
      const input = await parseBody(request, PreferencesInputSchema);
      const doc: DocData = { ...input, uid: user.uid, updatedAt: now().toISOString() };
      await db.upsert(prefsPath, doc);
      return json({ ...(doc as unknown as Preferences), stored: true });
    }
    default:
      throw new HttpError(404, "not_found", "Rota não encontrada");
  }
}

function applyCors(headers: Headers, request: Request, env: Env): void {
  headers.append("Vary", "Origin");
  const origin = request.headers.get("Origin");
  if (origin && origin === env.ALLOWED_ORIGIN) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
    headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type, Idempotency-Key, X-Audio-Seconds");
    headers.set("Access-Control-Expose-Headers", "Idempotent-Replay, X-Request-Id, Content-Disposition");
    headers.set("Access-Control-Max-Age", "600");
  }
}
