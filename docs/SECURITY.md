# SECURITY

> Auditoria de segurança/LGPD de 2026-12-15: ver [`AUDIT_SECURITY_LGPD.md`](AUDIT_SECURITY_LGPD.md) (achados, matriz de aceite e plano).

## Requisitos (MASTER_PROMPT Parte L)

JWT validado no Worker, autorização por regras do banco, validação de entrada, rate limiting,
proteção XSS/CSRF/injeção, secrets apenas em ambiente, auditoria, gestão de sessão, proteção
de endpoints administrativos, proteção contra prompt injection, sem dados financeiros em
prompts sem necessidade.

> **D-011 (2026-11-23): banco e login migraram do Firebase para o Supabase.** As linhas abaixo que citam Security Rules/Firestore/emulador são históricas; o equivalente atual é a RLS + gatilhos (`supabase/migrations`, 44 testes em Postgres local). A verificação do JWT pelo PostgREST/GoTrue reais e a RLS sob `supabase start` rodaram **só na CI** (CI run 45264674894: 186 testes de integração aprovados); nenhum projeto Supabase hospedado foi usado.

## Estado (Fases 1 e 2)

| Controle | Estado |
|---|---|
| Validação criptográfica de JWT no Worker (assinatura, iss, aud, exp, sub) | Implementado e testado com mocks |
| Segurança de dados por Security Rules (equivalente à RLS) | Implementado; 19 testes negativos aprovados no emulador (CI, run 42659605727) |
| `uid` vem só do token; `uid` do cliente nunca é identidade | Implementado e testado |
| Sem conta de serviço em requisições de usuário | Implementado (Worker não possui credencial de serviço) |
| Sem refresh token no Worker | Implementado |
| CORS restrito à origem configurada | Implementado |
| Logs estruturados sem token/corpo | Implementado |
| Cache: nada de resposta autenticada no service worker | Implementado (cache só de arquivos estáticos) |
| Isolamento dos dados financeiros (contas, lançamentos, transferências, contas a pagar, recorrências) | Implementado; 51 testes de regras e 31 testes de API aprovados no emulador (CI) |
| Idempotência e prevenção de duplicidade em operações financeiras | Implementado e testado (inclui requisições simultâneas) |
| Ids de documento controlados (`^[A-Za-z0-9_-]{1,80}$`) contra manipulação de caminho | Implementado (API, regras e rotas) |
| Exportação CSV sem injeção de fórmulas; token só em cabeçalho | Implementado e testado |
| Livro-razão sem exclusão (estorno em vez de delete) | Implementado nas regras |
| Garantia de que saldo = lançamentos contra cliente mal-intencionado | **Parcial**: regras não provam; há conciliação (`/v1/reconcile`); ver D-006 |
| Rate limiting | **Aberto (A4)**: não existe no Worker; regra de borda do Cloudflare obrigatória antes do lançamento (`RUNBOOK.md`) |
| Auditoria | Implementada: `aiLogs` (IA) e `adminLogs` (painel admin), só de inclusão |
| Endpoints administrativos | Implementado (Fase 5): `app_metadata.admin` + auditoria |
| Proteção contra prompt injection | Implementada e testada com modelo simulado (Fase 4) |

## Regras de repositório

- Nenhuma credencial real no Git; `.env*` ignorados, exceto `.env.example`.
- A URL do Supabase e a chave **publicável** (`sb_publishable_…`) são identificadores públicos de cliente,
  não segredos; a segurança vem da RLS. A chave **secreta** só existe como secret do Worker. Ainda assim não há valores reais no Git.
- Operações privilegiadas, quando necessárias, serão restritas e auditadas. Não existe
  caminho genérico de bypass das regras.

## Agenda (Fase 3)

- Regras para `events`, `eventExceptions`, `tasks`, `taskCategories`, `reminders`, `notifications` com validação de
  formato (tipo, horário, duração, fuso, link, lembretes, recorrência, custo), `uid` imutável, ids validados.
  Exclusão permitida só em eventos, exceções, tarefas e lembretes; notificações não são excluídas.
- Avisos de vencimento financeiro não contêm valores. Descrição de evento não é enviada em edições.
- 43 testes de regras e 44 de API no emulador real (CI) cobrem isolamento A×B, formato e imutabilidade.
- Limite conhecido: o cliente, com o próprio token, pode gravar nos próprios dados fora do Worker; as regras
  garantem formato e dono, não a consistência entre documentos (ex.: vínculo evento↔despesa).

## Testes de isolamento exigidos

Usuário A não lê/altera/exclui dados de B; sem token ou JWT inválido não há acesso;
troca manual de `uid` não permite apropriação. Resultados reais em `PHASE_01_FOUNDATION.md`.

## Conformidade

Não afirmar conformidade com a LGPD sem revisão jurídica e operacional.

## Assistente de IA (Fase 4)

- **Ameaça: prompt injection** (texto em títulos de eventos/lançamentos tentando comandar o modelo). Mitigação:
  saída de ferramenta marcada como DADOS, truncada e sem campos internos; o modelo nunca executa — só propõe; ações
  pendentes mostram um resumo montado pelo backend; estorno/baixa/edição/exclusão sempre exigem confirmação; após
  ler texto livre o turno não executa nada automaticamente. Testado com um modelo simulado que *obedece* a injeção.
- **Ferramentas:** lista fechada de 23; nome fora da lista, JSON quebrado, campo extra (`uid`, `allowDuplicate`) e
  ids de outro usuário são recusados e auditados.
- **Parâmetros congelados:** `argsHash` conferido na execução; o corpo de `confirm` não aceita parâmetros.
- **Segredos:** `DEEPSEEK_API_KEY` e `GROQ_API_KEY` só como secrets do Worker; mensagens de erro de provedor não
  vazam corpo nem credencial (testado).
- **Voz:** consentimento explícito e revogável; áudio repassado e descartado; limites de tamanho/duração/tipo.
- **Auditoria:** `aiLogs` é só de inclusão (regras). **Retenção:** apagar uma conversa remove o texto, mas `aiActions`
  (com os parâmetros e resumo) e `aiLogs` ficam, como trilha de auditoria; não há ainda rotina de exclusão/expiração
  (a decidir com a revisão de privacidade, Fase 6).
- **Dados enviados ao provedor de LLM:** o texto da conversa e os resultados das ferramentas consultadas (valores,
  descrições, títulos). Isso precisa constar na política de privacidade; **não** há revisão jurídica.
- **Limite conhecido:** o cliente tem o próprio JWT do Supabase, então um cliente malicioso poderia gravar
  diretamente os próprios documentos de IA dentro do que a RLS e os gatilhos permitem (afeta só o próprio usuário).

## SaaS e administração (Fase 5)

- **Plano/assinatura/pagamento só mudam pelo backend** (regras `write: false`); o cliente só lê o que é dele.
- **Webhook:** HMAC-SHA256 em tempo constante; assinatura inválida → `401` sem tocar em nada; o estado é sempre
  relido no provedor; deduplicação e idempotência; o webhook só altera a assinatura cujo `providerSubscriptionId` e
  `externalReference` (uid) conferem.
- **Caminho privilegiado restrito (`SystemDb`):** conta de serviço com lista fechada de caminhos (`plans`,
  `subscriptions`, `webhookEvents`, `adminLogs`, `users/{uid}/billingPayments`) e consultas de grupo só de
  `aiUsage`/`aiLogs` para agregação. Qualquer outro caminho lança `SystemAccessError` (testado, inclusive tentativas
  em `transactions`/`accounts`). Rotas normais continuam usando só o token do usuário (regras valem).
- **Admin:** claim `admin` do token verificado (cabeçalho, query e corpo não concedem nada); 403 para os demais; cada
  chamada em `adminLogs`, com falha de auditoria negando escritas; respostas sem identificadores do provedor nem
  conteúdo de usuários. Conceder a claim é passo manual do dono do projeto.
- **Segredos:** token do Mercado Pago, segredo do webhook e conta de serviço só como secrets; o painel mostra apenas "configurado".
- **Risco aceito:** a conta de serviço ignora as Security Rules; a proteção é o código do `SystemDb`, coberto por testes.

## Lançamento (Fase 6)

Auditoria completa em [`AUDIT_PHASE_06.md`](AUDIT_PHASE_06.md). Resumo do que mudou:

- **Dependências:** zod 4, react-router 7 e override do `@grpc/grpc-js`; o pacote `firebase` foi removido na D-011; restam só avisos de desenvolvimento (reauditar com `pnpm audit`).
- **Exclusão de conta e exportação (LGPD):** `POST /v1/account/delete` exige a frase de confirmação **e login recente**
  (≤ 5 min, `auth_time` do token); cancela a cobrança no provedor **antes** de apagar (se falhar, nada é apagado);
  `UserErasure` é o único trecho privilegiado que alcança conteúdo de usuário e está **preso ao uid do solicitante**
  (`users/{uid}/**` e `subscriptions/{uid}`). `GET /v1/account/export` devolve todos os dados do próprio usuário.
- **Testes de segurança** (HTTP): toda rota `/v1` exige token válido; tokens expirados/forjados/audiência errada;
  uid só do token; CORS; cabeçalhos; ids de travessia de caminho; corpos malformados/grandes/campos extras; injeção de
  campos protegidos (saldo, status, origem, plano); **logs sem token, descrições, mensagens nem valores**; erro interno
  genérico.
- **Testes de isolamento** (todos os módulos, inclusive com as regras reais no emulador): B não lê, altera, apaga nem
  confirma nada de A; não usa a conta de A para lançar/transferir/pagar; a IA de B nunca recebe dados de A; assinatura
  e pagamentos invisíveis; painel admin inacessível a usuário comum.
- **Prontidão:** `/readyz` só devolve 200 com configuração de produção completa; público só vê o veredito.
- **Limites desta fase:** sem pentest, sem revisão jurídica, nada testado contra serviços reais.
