# Auditoria de segurança, privacidade e LGPD — LIFEFlow AI

> Data: 2026-12-15. Base: branch `develop` (código pós-D-011, Supabase). Resposta ao "Prompt Master de segurança máxima".
> **Honestidade do relatório:** isto é uma auditoria técnica do **código, das migrações e da CI**. Não é parecer jurídico
> (os pontos jurídicos exigem advogado), não inclui teste de invasão contra produção e **não alcançou o projeto Supabase
> real** (o projeto informado, `keffdtexxjfcspldljkf`, não aparece na conta conectada a esta sessão; ver "Limites").
> Status só é **APROVADO** quando houve teste executado; caso contrário, PARCIAL/REPROVADO.

## 1. Escopo e método

Lido e analisado: 3 migrações SQL (26 tabelas, RLS, grants, funções), Worker (`auth`, `app`, `http`, `logger`, `admin`, `account`),
front (`supabase.ts`, `auth/*`, `_headers`), workflows de CI/deploy/backup, documentação existente, configuração do repositório
(via API REST do GitHub). Executado: lint, typecheck, build, testes (504 locais), `pnpm audit --prod`, e — na CI — integração
contra GoTrue/PostgREST reais locais e ensaio de recuperação (execuções anteriores, run 45264674894).

Já estava correto e **não foi refeito** (regra "não substituir o que funciona"): RLS em 26/26 tabelas, `REVOKE` geral +
`GRANT` mínimo, funções `lf_*` `SECURITY INVOKER` com `search_path` fixo, `lf_erase_user` (`SECURITY DEFINER`) só para
`service_role`, JWT assimétrico validado por JWKS (HS256 recusado), `uid` só do token, `service_role` restrito à lista
fechada `SystemDb`, logs sem token/corpo, exportação e exclusão de conta (D-010), CORS de origem única, ausência de
analytics/pixels/scripts de terceiros, nenhum sink de XSS (`innerHTML`/`eval`), secret scanning + push protection ativos
no GitHub, `pnpm audit --prod` sem vulnerabilidades, backup criptografado (`BACKUP_PASSPHRASE`).

## 2. Achados

Classificação: Gravidade (C/A/M/B) · Probabilidade · Impacto · Prioridade (P1 = agora).

| ID | Achado | Grav. | Prob. | Impacto | Prio. | Situação após esta rodada |
|---|---|---|---|---|---|---|
| A1 | **Sem rate limiting no Worker** (abuso, força bruta de API, custo de IA) | Alta | Média | Alto | P1 | **PARCIAL** — gancho por usuário implementado e testado (`RATE_LIMITER`); falta criar o binding no Cloudflare e a regra de borda por IP |
| A2 | **Sem tela de recuperação de senha** (`resetPasswordForEmail`/redefinição não existem no front) | Alta | Alta | Médio | P1 | **ABERTO** |
| A3 | **MFA de administrador**: antes nada exigia `aal2` | Alta | Baixa | Alto | P1 | **PARCIAL** — Worker exige `aal2` (`mfa_required`, testado); **falta a tela de cadastro de MFA**, sem ela nenhum admin consegue entrar em produção |
| A4 | **Sem Política de Privacidade, Termos de Uso, Política de Cookies nem identificação do controlador/encarregado** (o app trata dados financeiros, de agenda e conversas de IA) | Alta | Certa | Alto (jurídico) | P1 | **ABERTO** — depende de dados da empresa (ver §6) e de revisão jurídica |
| A5 | **Branch `main` sem proteção** (API: "Branch not protected"); repositório público | Alta | Média | Alto | P1 | **ABERTO** — configuração do dono do repositório |
| M1 | **Registro de consentimento insuficiente**: `consents` guarda só `granted`/`updated_at` e só para `audio`; sem texto, versão, histórico nem revogação datada | Média | Alta | Médio | P2 | **ABERTO** |
| M2 | **Direitos do titular incompletos**: há exportação e exclusão, mas não há portal, correção formal, protocolo/prazo/histórico de solicitações | Média | Média | Médio | P2 | **PARCIAL** |
| M3 | **Sessões e dispositivos**: logout só local (`scope: "local"`); sem "sair de todos os dispositivos", sem lista de sessões, sem alerta de novo acesso/troca de senha/e-mail | Média | Média | Médio | P2 | **ABERTO** |
| M4 | **Sessão em `localStorage`** (padrão do `supabase-js` em SPA) | Média | Baixa | Alto | P2 | **RISCO RESIDUAL** — mitigado por CSP sem inline/terceiros e ausência de sinks de XSS; migrar para cookie HttpOnly exige um BFF (mudança de arquitetura; só com autorização) |
| M5 | **Cadastro revelava se o e-mail já existia** ("Este e-mail já está cadastrado") | Média | Média | Baixo | P2 | **CORRIGIDO** (mensagem genérica; teste atualizado) |
| M6 | **CSP com curingas** `https://*.supabase.co` e `https://*.workers.dev` em `connect-src` | Média | Baixa | Médio | P2 | **ABERTO** — fixar nas URLs reais no deploy |
| M7 | **Acesso direto à Data API**: o cliente autenticado pode gravar nas próprias linhas sem passar pelo Worker; RLS/gatilhos garantem dono, formato e imutabilidade, **não** consistência entre documentos (D-006) | Média | Baixa | Médio (só afeta o próprio usuário) | P3 | **RISCO ACEITO** — mitigado por conciliação (`/v1/reconcile`) |
| M8 | **Auditoria incompleta**: logs de admin e IA são só de inclusão, mas não há retenção definida, alerta de anomalia nem registro de tentativas negadas (RLS) | Média | Média | Médio | P2 | **ABERTO** |
| M9 | **Sem plano de resposta a incidentes** nem registro de incidentes por 5 anos (Res. CD/ANPD 15/2024) | Média | Baixa | Alto | P2 | **ABERTO** — roteiro entregue como rascunho em §5 |
| M10 | **Sem mapeamento de dados (ROPA)** nem RIPD | Média | Certa | Médio | P2 | **RASCUNHO** em §4 (validar com encarregado/advogado) |
| B1 | Sem `FORCE ROW LEVEL SECURITY` e sem `ALTER DEFAULT PRIVILEGES` para tabelas futuras (hoje coberto por `REVOKE ALL`) | Baixa | Baixa | Baixo | P3 | ABERTO |
| B2 | Cabeçalhos: faltavam HSTS/COOP/X-Frame-Options/`object-src` no front e HSTS/CSP/Referrer-Policy na API | Baixa | — | Baixo | P3 | **CORRIGIDO** |
| B3 | Sem Dependabot, sem análise estática e sem `audit` na CI | Baixa | — | Médio | P2 | **CORRIGIDO** (config adicionada; ainda não executada na CI) |
| B4 | Repositório público expõe documentação interna de segurança | Baixa | — | Baixo | P3 | Avaliar |
| B5 | Dependabot *security updates* desabilitado no repositório | Baixa | — | Médio | P2 | ABERTO (configuração do dono) |

**Críticas:** nenhuma encontrada **no código**. O estado do projeto Supabase de produção é desconhecido (ver Limites).

### Riscos jurídicos (para validação profissional)
- Operar com dados pessoais sem Política de Privacidade/Termos/Cookies e sem identificação do controlador (A4): risco direto
  de descumprir transparência (LGPD art. 6º VI, 9º) e o CDC.
- Dados financeiros e conversas com IA seguem para fornecedores (Supabase, Cloudflare, Mercado Pago, DeepSeek, Groq):
  **transferência internacional** e necessidade de contratos/cláusulas e de base legal documentada por finalidade.
- Consentimento sem prova suficiente (M1) enfraquece a defesa em caso de contestação.
- Contratação de assinatura recorrente: exigir transparência de preço/renovação, cancelamento acessível e arrependimento (CDC);
  a tela de assinatura existe, mas **não foi revisada juridicamente**.
- Proteção patrimonial de sócios/desenvolvedores: **não há mecanismo técnico que a garanta**; depende de estrutura societária,
  contratos e conduta, a avaliar com advogado. Nada aqui afirma isenção de responsabilidade.

## 3. Corrigido nesta rodada (com evidência)

| Mudança | Arquivos | Evidência |
|---|---|---|
| Cabeçalhos da API: HSTS, CSP `default-src 'none'; frame-ancestors 'none'`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY` | `workers/api/src/app.ts` | `hardening.test.ts` (aprovado, local) |
| Admin exige `aal2` (`mfa_required`); `ADMIN_REQUIRE_MFA=false` só para testes | `auth.ts`, `app.ts`, `env.ts`, `test/helpers.ts`, `test/stack.ts` | 4 testes novos (aprovados, local) |
| Rate limit por usuário via binding opcional; falha do limitador não derruba a API; requisição sem token não consome limite | `app.ts`, `env.ts` | 2 testes novos (aprovados, local) |
| Mensagem genérica de cadastro (anti-enumeração) | `apps/web/src/auth/errors.ts` + teste | `errors.test.ts` (aprovado) |
| Front: HSTS, COOP, `X-Frame-Options`, `object-src 'none'`, `upgrade-insecure-requests`, `microphone=(self)` explícito | `apps/web/public/_headers` | Revisão do arquivo; **não testado** em Cloudflare Pages real |
| CI: `pnpm audit --prod --audit-level=high`, CodeQL (`security-extended`), Dependabot | `.github/*` | **Ainda não executados na CI** |

Migrações executadas: **nenhuma** (nenhuma alteração de banco nesta rodada; nada tocou em produção).
Políticas RLS criadas/alteradas: **nenhuma** (as existentes foram auditadas e mantidas).

## 4. Mapeamento de dados (rascunho — a validar com encarregado e advogado)

| Dado | Finalidade | Base legal provável | Onde | Retenção atual | Compartilhamento | Exclusão |
|---|---|---|---|---|---|---|
| E-mail, senha (hash), identificadores de sessão | Acesso à conta | Execução de contrato | Supabase Auth | Até exclusão da conta | Supabase (operador) | `lf_erase_user` apaga `auth.users` |
| Perfil (nome, fuso, moeda) | Operação do serviço | Contrato | Postgres (`profiles`) | Até exclusão | — | Cascata |
| Contas, lançamentos, transferências, contas a pagar | Controle financeiro do usuário | Contrato | Postgres | Até exclusão (**definir** prazo para obrigações legais) | — | Cascata; exportável |
| Agenda, tarefas, lembretes, notificações | Operação do serviço | Contrato | Postgres | Até exclusão | — | Cascata |
| Conversas e ações do assistente de IA | Funcionalidade de IA | Contrato (+ consentimento p/ voz) | Postgres | Texto apagável; ações/logs ficam (**sem prazo definido**) | DeepSeek (texto), Groq (áudio) — **transferência internacional** | Cascata na exclusão da conta |
| Áudio de voz | Transcrição | Consentimento | Não armazenado (repassado e descartado) | Nenhuma | Groq | — |
| Assinatura e pagamentos (ids, status, valores) | Cobrança | Contrato / obrigação legal | Postgres + Mercado Pago | **Definir** (obrigações fiscais) | Mercado Pago (controlador/operador a definir) | Cancelada no provedor antes da exclusão |
| IP, user-agent, logs de requisição | Segurança e operação | Legítimo interesse (**avaliação documentada pendente**) | Logs do Cloudflare/Supabase | Conforme fornecedor | Cloudflare, Supabase | Conforme fornecedor |
| Logs administrativos | Auditoria | Legítimo interesse / segurança | Postgres (`admin_logs`) | **Sem prazo** | — | — |

Não há analytics, pixels, replay de sessão nem geolocalização no código; portanto **não há cookie não essencial a bloquear hoje**
(o armazenamento de sessão é estritamente necessário). Se algum for adicionado, o banner de consentimento passa a ser obrigatório antes.
Não há tratamento específico de crianças e adolescentes nem barreira de idade: **a definir** (Termos exigirão maioridade ou o fluxo do art. 14).

## 5. Plano de resposta a incidentes (rascunho a adotar após revisão do encarregado)

1. **Detectar:** alertas (login suspeito, picos 401/403/429, exportações volumosas, mudanças em políticas RLS, uso anormal de `service_role`) — **ainda não implementados**.
2. **Classificar:** P1 (vazamento/acesso indevido a dados pessoais), P2 (indisponibilidade), P3 (tentativa bloqueada).
3. **Conter:** revogar sessões (`auth.admin` sign-out global), rotacionar `SUPABASE_SECRET_KEY` e chaves de IA/pagamento, desativar rota afetada.
4. **Investigar/preservar:** exportar logs do Cloudflare/Supabase e `admin_logs` antes de qualquer limpeza; registrar linha do tempo.
5. **Comunicar:** avaliar na hora se há risco ou dano relevante; se sim, iniciar comunicação à ANPD e aos titulares **em até 3 dias úteis** (Res. CD/ANPD 15/2024), sem esperar o fim da investigação; texto validado pelo responsável jurídico.
6. **Registrar:** todo incidente (inclusive os não comunicados), guardado por **5 anos**.
7. **Prevenir recorrência:** causa raiz, correção e teste automatizado.

## 6. Matriz de aceite (critérios da seção 21)

| Requisito | Situação | Evidência | Pendência |
|---|---|---|---|
| RLS | **PARCIAL** | 26/26 tabelas com RLS; 44 testes de RLS/gatilhos/funções (PGlite, local) + integração real (186 aprovados na CI, run 45264674894) | Não auditado no projeto Supabase real; `FORCE RLS`/default privileges (B1) |
| Isolamento entre usuários | **APROVADO** (ambiente local/CI) | Testes ISOLAMENTO A×B em todos os módulos, no PGlite e no Supabase local real | Repetir em staging real |
| Isolamento entre organizações | **NÃO APLICÁVEL** | Não há modelo multi-organização (isolamento é por `user_id`) | — |
| Senhas | **PARCIAL** | Hash a cargo do Supabase Auth; sem tabela paralela; sem senha em logs; mínimo 8 no front | Política de produção (tamanho, senhas vazadas — depende de plano) a configurar e conferir no projeto real |
| Tentativas de login / brute force | **PARCIAL** | Limites do GoTrue (mensagens `over_request_rate_limit` tratadas); mensagem de login genérica | CAPTCHA/Attack Protection a ligar no projeto real; rate limit de borda (A1) |
| Recuperação de senha | **REPROVADO** | — | Tela e fluxo ausentes (A2) |
| Sessões | **PARCIAL** | Tokens com expiração e renovação (supabase-js); validação no Worker | Logout global, lista de sessões, alertas (M3); `localStorage` (M4) |
| Dispositivos | **REPROVADO** | — | Não implementado (M3) |
| MFA | **PARCIAL** | Enforcement no Worker testado (aal2) | Tela de cadastro/recuperação de fatores, códigos de recuperação, alerta (A3); sem teste com TOTP real |
| APIs | **PARCIAL** | Validação estrita (zod), 16 KB de corpo, CORS único, IDOR/BOLA testados, cabeçalhos, HSTS (testes locais) | Rate limit efetivo (A1); SSRF/path traversal sem teste dedicado (a API não busca URLs de entrada) |
| Segredos expostos | **PARCIAL** | Secret scanning + push protection ativos; nada no Git; `pnpm audit` limpo | Varredura de histórico completo não executada; rotação periódica não instituída |
| LGPD (governança, direitos, bases) | **PARCIAL** | Exportação e exclusão testadas; matriz em rascunho | Portal, protocolo, RIPD, contratos de operador, encarregado (A4, M1–M2, M10) |
| Política de Privacidade / Termos / Cookies | **REPROVADO** | — | A4 |
| Banner / preferências de cookies | **NÃO APLICÁVEL hoje** | Sem cookies/trackers não essenciais | Reavaliar se houver analytics |
| Cancelamento e transparência comercial | **PARCIAL** | Telas de assinatura e cancelamento existem (Fase 5) | Revisão jurídica de preço, renovação, reembolso e arrependimento |
| Exclusão de conta | **APROVADO** (local/CI) | `account.suite` no PGlite e no Supabase local real | Teste no projeto real; definir retenções legais |
| Incidentes | **REPROVADO** | Rascunho em §5 | Alertas, registro de 5 anos, modelos de comunicação |
| Auditoria administrativa | **PARCIAL** | `admin_logs` só de inclusão; falha de log nega a operação (testado) | Retenção, alertas, tentativas negadas (M8) |
| Backups | **PARCIAL** | `pg_dump` criptografado; recuperação aprovada na CI (pilha local) | Backup gerenciado do projeto real e ensaio em staging; política de retenção |
| Testes de segurança | **PARCIAL** | 504 testes locais; integração real e recuperação na CI | Pentest controlado em staging; OWASP ASVS formal não executado |

## 7. Limites desta auditoria

- O projeto `keffdtexxjfcspldljkf` **não foi acessado**: a conexão do Supabase desta sessão só enxerga dois outros projetos
  (de outros produtos), que não foram tocados. Logo, **nada foi verificado no ambiente real** (configuração do Auth, MFA,
  políticas de senha, advisors de segurança, backups, `Data API`).
- Nenhum teste de invasão foi feito contra produção. Os testes "usuário A × B" rodaram só em ambiente local/CI.
- Nenhum serviço pago foi contratado ou ativado.

## 8. Plano de correção (ordem proposta)

**Fase A — pode ser feita agora, sem dados externos:** tela de recuperação de senha (A2) · "sair de todos os dispositivos" ·
tela de MFA (cadastro TOTP, códigos de recuperação) para administradores (A3) · registro de consentimento com texto/versão/histórico (M1;
**migração aditiva**, reversível) · área de privacidade com solicitações e protocolo (M2) · documentos técnicos (retenção, incidentes).

**Fase B — precisa de decisão ou ação sua:** proteção da `main` e Dependabot security updates (A5/B5) · binding de rate limit
e regra de borda no Cloudflare (A1; **verificar custo/limites no plano**) · conferir/ligar no projeto Supabase real: MFA, CAPTCHA,
senha mínima/vazada, confirmação de e-mail, backups (PITR é pago) · dados da empresa e do encarregado para os textos legais (A4).

**Fase C — jurídico:** revisão de Política de Privacidade, Termos, Cookies, base legal por finalidade, contratos com operadores,
transferência internacional, relação de consumo da assinatura e estrutura societária.

## 9. Manutenção contínua (proposta)
Revisão trimestral de usuários privilegiados e de RLS; `pnpm audit` e CodeQL a cada PR; rotação semestral de chaves; ensaio de
restauração trimestral; revisão anual do RIPD e da matriz de dados; teste de invasão controlado antes do lançamento e a cada mudança relevante.
