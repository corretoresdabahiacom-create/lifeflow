# CHANGELOG

## [Não lançado]

### Auditoria de segurança/LGPD (2026-12-15)
- Relatório `AUDIT_SECURITY_LGPD.md` (achados, matriz de aceite, plano). Nenhuma migração nem alteração de produção.
- Worker: HSTS/CSP/Referrer-Policy/X-Frame-Options; administrador exige MFA (`aal2`, `ADMIN_REQUIRE_MFA`); gancho de rate limit por usuário (`RATE_LIMITER`, opcional).
- Front: cabeçalhos extras no `_headers`; mensagem de cadastro anti-enumeração.
- CI: `pnpm audit --prod`, CodeQL e Dependabot (primeira execução pendente).

### Migração para o Supabase — D-011 (2026-11-23)
- Firestore → **Supabase Postgres** (26 tabelas, RLS, gatilhos, funções `lf_get/lf_commit/lf_query/lf_count/lf_erase_user`) e Firebase Auth → **Supabase Auth** (JWT ES256/RS256 via JWKS).
- Worker: `firestore.ts` → `db.ts` (mesma interface de documentos, agora RPC com o JWT do usuário); `service_role` só para `SystemDb` e `lf_erase_user`. Front: `@supabase/supabase-js` só para login; `firebase` removido.
- Testes: 137 testes de Security Rules removidos; 44 testes de RLS/API do banco (PGlite) adicionados; suíte do Worker roda em Postgres local. Total local: 498.
- CI/deploy/backup: `supabase-integration`, `supabase-recovery`, `supabase db push`, `pg_dump`. Scripts `backup-db`/`restore-db`.
- **Na CI (CI run 45264674894):** integração com GoTrue/PostgREST reais (`supabase start`) 186 aprovados/5 pulados; recuperação pg_dump→pg_restore OK. Foram necessárias 3 correções após a 1ª execução.
- **Não executado:** projeto Supabase hospedado, `supabase db push`, deploy. Nenhum dado foi migrado (não havia dados reais).

### Fase 6 — Lançamento (2026-11-18)
- Auditoria (`AUDIT_PHASE_06.md`); dependências de produção corrigidas (zod 4, react-router 7, grpc-js).
- **Exportação completa dos dados** e **exclusão de conta** (LGPD): API, tela em Ajustes, `UserErasure` preso ao uid. D-010.
- Testes de **segurança** e **isolamento** em todos os módulos; `/readyz`; Firestore falso mais fiel (ordenação com desigualdade).
- **Recuperação:** teste export → perda total → import no emulador; scripts de backup/restauração; workflows de deploy e backup.
- Documentação: `RUNBOOK.md`, `BACKUP_RECOVERY.md`, `PRODUCTION_CHECKLIST.md`.
- **Nada foi implantado nem testado contra serviços reais**; backup de produção e deploy nunca executados.

### Fase 5 — SaaS (2026-11-12)
- Planos Free/Pro/Premium AI configuráveis; assinatura (checkout, troca, cancelamento, sincronização), pagamentos e
  histórico; **limites de IA agora vêm da assinatura** (`AI_DEFAULT_PLAN` removida).
- Webhook do Mercado Pago com HMAC, releitura do estado no provedor e idempotência; carência de 3 dias na inadimplência.
- Caminho privilegiado restrito (conta de serviço) e painel administrativo (indicadores, planos, assinaturas, consumo,
  logs, integrações) com claim `admin` e auditoria; o admin não acessa conteúdo financeiro dos clientes.
- Telas `/assinatura` e `/admin`; regras do Firestore e índices de grupo.
- **Mercado Pago nunca foi chamado de verdade**; regras/emulador só na CI. Testes: `pnpm test` = 421. D-009.

### Fase 4 — Assistente de IA (2026-11-12)
- Chat com 23 ferramentas (contas, saldo, lançamentos, resumo, contas a pagar, eventos, tarefas, lembretes); a IA só
  **propõe**, o usuário confirma; parâmetros congelados com hash; confirmação reforçada acima do limite do usuário.
- Adaptadores DeepSeek (`deepseek-flash`) e Groq (`whisper-large-v3-turbo`) atrás de interfaces; **sem teste contra as APIs reais**.
- Prompt injection: saída de ferramentas tratada como dado não confiável; estorno/baixa/edição/exclusão sempre confirmam.
- Auditoria (`aiLogs`), consumo por plano (30 mensagens e sem voz no gratuito), automação com limites, voz com consentimento.
- Lançamentos com origem `manual`/`ai` (selo "IA"); `PATCH /v1/reminders/{id}`.
- Testes: `pnpm test` = 354 (shared 97, web 70, api 187); regras e emulador na CI.
- Decisão D-008. Limites em `PHASE_04_AI.md`.

### Fase 3 — Agenda (2026-11-10)
- Calendário (dia/semana/mês/lista), eventos com fuso IANA, recorrências (diária, semanal, mensal, anual,
  personalizada), edição de uma ocorrência / esta e as próximas / toda a série, detecção de conflitos (só avisa).
- Tarefas com prioridade, prazo, categoria e atraso; lembretes avulsos; central de notificações com horário silencioso.
- Notificações idempotentes (ids determinísticos), geradas sob demanda; **sem Web Push nem agendador**.
- Custo previsto de evento vira despesa só por ação explícita, uma única vez.
- Regras do Firestore para 6 novas coleções; frontend em `/agenda`, `/agenda/tarefas`, `/agenda/notificacoes`.
- Testes: `pnpm test` = 274 (shared 93, web 57, api 124); emulador (CI) = 113 de regras + 75 de API.
- Decisão D-007. Limites em `PHASE_03_AGENDA.md`.

### Fase 2 — Financeiro (2026-11-09)
- Contas, categorias, receitas, despesas, transferências atômicas, estorno, contas a pagar/receber com baixa
  atômica e idempotente, recorrências sob demanda, relatórios, exportação CSV, conciliação de saldos e painel.
- Dinheiro em centavos inteiros; saldo por incremento atômico no mesmo commit do lançamento; idempotência por
  ids determinísticos (`Idempotency-Key` obrigatória nas criações); prevenção de duplicidade.
- Firestore Security Rules das 6 novas coleções (sem exclusão; imutabilidade; conta existente).
- Frontend: telas de lançamentos/transferências, contas e categorias, a pagar e receber, relatórios e painel com
  números reais da API.
- Testes: `pnpm test` = 170 (shared 62, web 31, api 77); emulador (CI) = 70 de regras + 31 de API.
- Ajuste em teste da Fase 1: `accounts` deixou de ser coleção "não declarada".
- Decisão D-006. Pendências e limites em `PHASE_02_FINANCE.md`.

### Fase 1 — Fundação (2026-11-09)
- Substituição do Supabase por Firebase (Firestore + Auth), D-004; modelo `deepseek-flash` registrado (D-005).
- Monorepo pnpm: `apps/web`, `workers/api`, `packages/shared`, `firebase`.
- Worker: validação de JWT do Firebase (RS256, `iss`, `aud`, `exp`, `sub`), cliente do Firestore por
  requisição com o token do usuário, rotas `/healthz`, `/v1/me`, `/v1/profile`, `/v1/preferences`.
- Firestore Security Rules por operação, negado por padrão, `uid` imutável.
- Frontend: login/cadastro/logout, rota protegida, layout responsivo, tema claro/escuro, PWA básica.
- Testes: 57 passando em `pnpm test`; 19 testes de regras aprovados no emulador (CI, run 42659605727);
  não executados na máquina de desenvolvimento por bloqueio de rede. Checklist manual pendente.
- CI no GitHub Actions (verify + firestore-rules).

### Fase 0 — Inspeção e inicialização (2026-11-09)
- Repositório encontrado vazio; relatório apresentado e inicialização autorizada.
- Esqueleto do monorepo e documentação permanente (Parte O). Nenhum código de aplicação.
