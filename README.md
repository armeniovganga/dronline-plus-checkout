# Checkout Dr.Online Plus UK

Protótipo de um checkout próprio para as subscrições **Dr.Online Plus** do Reino Unido, com o Stripe embebido
na nossa página, para conseguirmos medir as vendas no GTM, GA4, Google Ads e Meta.

## O problema

Na página [dronline.uk/dronlineplus](https://dronline.uk/dronlineplus/), os botões **"Pay £149 upfront"** e
**"Pay monthly"** são **Payment Links do Stripe** (`buy.stripe.com/...`). Ao clicar, o cliente **sai do nosso site**
e paga numa página do Stripe.

Consequências:

- **A compra não é medida.** Na página do Stripe não corre o nosso GTM, por isso o GA4, o Google Ads e o Pixel da
  Meta nunca veem a conversão.
- **Perdemos a atribuição.** Não sabemos que campanha, anúncio ou palavra-chave trouxe cada subscrição; o GA4 tende a
  atribuir a venda ao próprio Stripe (referral).
- **As campanhas otimizam às cegas.** O Google Ads e a Meta não recebem conversões com valor, logo não conseguem
  otimizar para quem realmente subscreve.

```
Hoje:   anúncio → dronline.uk/dronlineplus → buy.stripe.com (✗ sem tracking) → fim
```

## A solução

Um checkout nosso, num subdomínio (ex.: `plus.dronline.uk`), com o formulário do Stripe **dentro** da página
(Stripe Payment Element). O cliente nunca sai do nosso domínio, e cada passo do funil entra no dataLayer.

```
Novo:   anúncio → dronline.uk/dronlineplus → plus.dronline.uk (✓ GTM, GA4, Ads, Meta) → confirmação (✓ compra medida)
                                                    │
                                                    └── Stripe: Customer + Subscription com UTMs/gclid/fbclid em metadata
```

```mermaid
sequenceDiagram
    participant U as Cliente
    participant P as dronline.uk/dronlineplus
    participant C as Checkout (esta app)
    participant S as Stripe
    participant G as GTM → GA4 / Ads / Meta

    U->>P: Chega por um anúncio (utm, gclid, fbclid)
    P->>C: Clique no plano → /checkout?plan=...&utm...
    C->>G: begin_checkout
    U->>C: Email + cartão (formulário Stripe embebido)
    C->>G: add_payment_info
    C->>S: Cria Customer + Subscription (atribuição em metadata)
    U->>S: Confirma o pagamento (3DS se preciso)
    S-->>C: Redireciona para /success
    C->>S: Confirma que a fatura está paga
    C->>G: purchase (transaction_id, valor, moeda)
    S-->>C: Webhook invoice.paid (validação e reconciliação)
```

## Stack

| Peça | Tecnologia | Porquê |
|---|---|---|
| Backend | **Node.js 22 + Express 5** | Simples, poucas dependências, fácil de alojar. |
| Pagamentos | **Stripe** (SDK oficial `stripe`, API `2026-11-18`) com **Express Checkout Element** + **Payment Element** | O formulário seguro do Stripe dentro da nossa página: 3DS, Apple Pay / Google Pay / Link e PCI tratados pelo Stripe. Só `card` + `link`, como em produção (sem SEPA, Bacs, Revolut Pay nem Klarna). |
| Subscrições | Stripe Customers + Subscriptions (`default_incomplete`) | A subscrição só fica ativa quando o pagamento é confirmado. |
| Frontend | HTML, CSS e JavaScript simples (sem framework, sem build) | Páginas leves; o visual segue a dronline.uk (DM Sans, navy, azul, verde-menta). |
| Tracking | **Google Tag Manager** + dataLayer (formato ecommerce GA4) | Um único ponto de onde saem GA4, Google Ads e Meta. |
| Consentimento | **Consent Mode v2**, compatível com os cookies do **Complianz** | Respeita a escolha feita no site; nada de marketing antes de aceitar. |
| Webhooks | Stripe webhooks (`invoice.paid`, `customer.subscription.created`) | Confirmação do lado do servidor e registo para reconciliação. |
| Ambiente | **Docker Compose** (corre no **OrbStack**) + **Stripe CLI** | Um comando arranca a app e o reencaminhamento de webhooks. |

### Estrutura

```
server.js                 API, páginas e webhook do Stripe
upgrade.js                Crédito `?upgrade=` (token, Stripe, desconto, uso único)
upgrade-match.js          Parser, exclusões e aliases do tipo de consulta
plans.js                  Planos (preço, moeda, intervalo) — £149/ano e £14.99/mês
public/
  checkout.html           Checkout (Express Checkout + Payment Element); mobile-first
  success.html            Confirmação; dispara purchase
  img/dronline-logo-white.png  Logo (servido localmente)
  js/tracking.js          Consentimento, GTM, atribuição e helpers do dataLayer
  js/checkout.js          Cria a subscrição e confirma o pagamento
  js/success.js           Confirma no servidor e envia a compra (uma só vez)
  js/demo-panel.js        Painel de demonstração dos eventos (?demo=1)
  css/style.css           Estilo alinhado com dronline.uk
wordpress-snippet.html    Script opcional para os botões da página real em WordPress (data-plan="annual"/"monthly")
scripts/setup-env.js      Formulário local para colar as chaves de teste no .env
docker-compose.yml        App + Stripe CLI
```

## Demonstração (para o board)

Com a app a correr, abrir:

```
http://localhost:3000/checkout?plan=annual&demo=1&utm_source=google&utm_medium=cpc&utm_campaign=board&gclid=DEMO123
```

Pagar com o cartão de teste `4242 4242 4242 4242`, validade `12/30`, CVC `123`.
O painel **"Tracking events"** mostra cada evento a acontecer, página a página, até ao `purchase` com o
`transaction_id` e o valor. No Stripe (test mode), a subscrição aparece com os UTMs e o gclid em `metadata`.
`?demo=0` desliga o painel.

## Código promocional no URL

Nos planos anuais de Portugal, da Irlanda e do Reino Unido (`promoCodesEnabled`), o checkout lê o código do URL, preenche o campo e aplica-o ao carregar a página:

```
https://plus.dronline.pt/checkout?plan=annual&utm_source=phonecall&promo=UPGRADEPLUS39
https://plus.dronline.ie/checkout?plan=annual&utm_source=phonecall&promo=UPGRADEPLUS75
https://plus.dronline.uk/checkout?plan=annual&utm_source=phonecall&promo=UPGRADEPLUS59
```

O parâmetro principal é **`promo`**. Também são aceites `prefilled_promo_code` (convenção do Stripe Checkout) e `coupon`; se vier mais do que um, ganha `promo`. Os UTMs e restantes parâmetros de atribuição mantêm-se. Um código inválido, expirado ou indisponível mostra o erro no bloco do cupão e o pagamento segue sem desconto.

## Crédito automático da consulta (anual PT, IE e UK)

No plano anual de Portugal, da Irlanda e do Reino Unido, um link assinado `?upgrade=` desconta o valor da consulta na primeira fatura, sem código promocional. Os links `?promo=` continuam a funcionar. O crédito e o código **não se acumulam**. Cada país usa o seu `UPGRADE_TOKEN_SECRET` e a sua conta Stripe.

```
https://plus.dronline.pt/checkout?plan=annual&utm_source=phonecall&upgrade=TOKEN
https://plus.dronline.ie/checkout?plan=annual&utm_source=phonecall&upgrade=TOKEN
https://plus.dronline.uk/checkout?plan=annual&utm_source=phonecall&upgrade=TOKEN
```

O token é `v1.<paymentIntentId em base64url>.<HMAC-SHA256 em base64url>`, assinado com o `UPGRADE_TOKEN_SECRET` desse país. Não leva preço, email nem nome. O servidor lê o PaymentIntent na conta Stripe desse país e usa o valor líquido recebido (após reembolsos parciais). Sem `UPGRADE_TOKEN_SECRET`, a funcionalidade fica desligada.

Regras: PaymentIntent `succeeded`, moeda do plano (EUR em PT/IE, GBP no UK), consulta ou encomenda da loja antiga elegível, tipo incluído a 0 € no Plus desse país, ainda não usado. Consultas de booking: `metadata.bookingId` / `bookingIds` / `source=online_booking` / `bookingDate` / `paymentAmount` / `patient`. O tipo lê-se da `description` (`Nome - Tipo - Data`) a partir do fim: tira-se a data e o nome do paciente, juntam-se os segmentos do meio (o tipo pode conter ` - `) e removem-se durações (`15 minutes`, `30 Mins`). Se o nome do paciente também tiver ` - `, o matcher tenta o sufixo do tipo depois das exclusões. A lista oficial e os aliases estão em `PLUS_UPGRADE_INCLUDED_TYPES` (`upgrade-match.js`). A comparação é exacta depois de normalizar acentos, maiúsculas, pontuação, apóstrofos curvos e `Videoconsultation` → `Video Consultation`. Não há fallback por palavra-chave.

Loja antiga (`Order N from DrOnline.pt` / `.ie` / `Dr.Online UK`): o produto está no metadata `product_<id>` com o valor `Nome x 1`. Um único produto elegível pode receber o crédito. Se a encomenda tiver vários produtos, o crédito é recusado: o metadata do Stripe não traz o valor de cada linha, por isso não é possível creditar só a consulta. Payment links Semble e faturas de subscrição Plus continuam recusados.

Exclusões, verificadas primeiro: crianças / paediatric / pediatric / kids, dermatologia, perda de peso, psiquiatria, ADHD/PHDA, psicologia, nutrição, menopausa, endocrinologia; em PT também Consulta da Dor, Consulta da Pele, Consulta de Hipertensão, Ginecologia, Neurologia, Enxaqueca, Viajante, atestados de creche/escola/universidade, qualquer psicotécnico e Baixas Médicas com Referenciação. No UK, marcações de parceiro (`(Patchs)`, `(Way's Pharmacy)`, `(Totum)` e etiquetas semelhantes) são recusadas. `(loyalty discount)` em marcação directa é aceite. `Medical Letter` genérico já não é aceite.

Portugal (`https://dronline.pt/dronlineplus/beneficios/`): Consulta Baixa Médica (Certificado Incapacidade Temporária), Consulta Médica Urgente (adultos), Consulta Clínica Geral / Check Up (adultos), Consulta da Pílula e Métodos Contraceptivos, Consulta das Alergias, Consulta de Infeção Urinária, Gripe, Covid-19 e Infeções Respiratórias, Consulta de Queda de Cabelo, Consulta de Sexologia, Requisição de Exames e Análises Clínicas, Atestado de Doença, Atestado Profissional, Atestado Médico de Carta de Condução, Atestado de Licença de Caça ou Porte de Arma, Atestado de Renovação de Carta de Navegar, Atestado de Mergulho, Consulta de Renovação de Tratamento Médico. Variantes Stripe aceites incluem Baixa Médica Online, Atestado Médico Carta de Condução, Atestado de Renovação de Carta de Navegador, Driving Licence Medical Certificate, Medical Treatment Renewal, Sickness Medical Certificate, General Practice Consultation / Check-Up (Adults) e os nomes da loja antiga (Consulta Médica Urgente (Adultos), Renovação de Tratamento Médico, Renovar Receita Médica, etc.).

Irlanda (`https://dronline.ie/en/dronlineplus/benefits/`): Online Doctor Consultation (GP), Allergy Consultation, Influenza, COVID-19 and Respiratory Infections, Medical Erectile Dysfunction Video Consultation, Migraine Video Consultation, Pain Video Consultation, Sick Leave, Treatment refill, Diabetes Video Consultation, Hypertension Video Consultation. Variantes: Medical Erectile Dysfunction Videoconsultation, General GP Video Appointment, Online Doctor, Sick Note, NEW Sick Leave, GP Video / Phone Consultation - Select Your Doctor. Same day Video Consultation fica de fora (ambíguo).

Reino Unido (`https://dronline.uk/dronlineplus/benefits/`): Online GP Appointment, Sick Note Video Consultation, Disability Access Support Letter, Travel With Medication Letter, Self-Certification Sickness Certificate, Dr.Online Self Referral Service, Self Referral Video Consultation, Medicine Treatment Video Appointment. Variantes Stripe aceites: General GP Video Appointment, Follow up GP appointment, Sick Note Video Appointment, Self Referral Video Appointment, Acute Medicine Treatment Video Appointment, Acute Medicine Prescription Video Appointment, Self-certification. Children's Online Triage Consultation fica de fora: o upgrade é para o plano anual de adulto.

Cada recusa fica num log estruturado no servidor (`upgrade_credit_refused`: mercado, PaymentIntent, produto ou tipo, motivo), sem nome, email nem `UPGRADE_TOKEN_SECRET`. Qualquer description sem tipo identificável é recusada e o checkout segue ao preço normal. O checkout não aplica prazo técnico: uma consulta antiga continua a poder ser creditada, uma única vez. Os emails de marketing podem dizer que a oferta dura 10 dias; isso não é verificado no checkout. O desconto vale só na primeira fatura; a renovação volta ao preço anual do país (58,80 €, €150 ou £149). O crédito não ultrapassa o preço do plano. Se o resto ficar abaixo do mínimo cobrável do Stripe, o total de hoje fica 0.

### Gerar um link (call-center / bot)

Precisa de `UPGRADE_TOKEN_SECRET` desse país. Para `--pi` não é preciso chamar o Stripe. Para `--booking-id` é precisa a `STRIPE_SECRET_KEY` da conta desse país. Com `COUNTRY=ie` ou `COUNTRY=uk`, o URL gerado aponta para `plus.dronline.ie` ou `plus.dronline.uk`.

```bash
UPGRADE_TOKEN_SECRET=... node scripts/generate-upgrade-link.js --pi pi_xxx
```

```bash
UPGRADE_TOKEN_SECRET=... STRIPE_SECRET_KEY=sk_live_... node scripts/generate-upgrade-link.js --booking-id BOOKING_ID
```

Lote (um `pi_...` ou `bookingId` por linha, ou CSV com essas colunas):

```bash
node scripts/generate-upgrade-link.js --batch ids.txt --json
```

O URL gerado inclui `plan=annual` e `utm_source=phonecall`. `--booking-id` procura `metadata.bookingId` e, no online booking UK, `metadata.bookingIds`. A folha Contactos ainda não tem PaymentIntent nem bookingId: obter o `pi_` no Dashboard Stripe desse país (Pagamentos → o pagamento da consulta → ID) ou acrescentar `bookingId` à folha / CRM.

Dica: depois do CVC, carregar em Tab antes de "Pay and subscribe" (o Stripe abre uma caixa opcional do Link que
desloca o botão).

## Correr localmente (OrbStack)

1. Criar o `.env` com as chaves **de teste** do Stripe. Duas opções:
   - `node scripts/setup-env.js` e abrir http://127.0.0.1:3001 (formulário que só aceita chaves de teste), ou
   - copiar `.env.example` para `.env` e preencher à mão.
2. Obter o segredo do webhook e colá-lo em `STRIPE_WEBHOOK_SECRET`:
   ```bash
   docker compose run --rm stripe-cli listen --print-secret
   ```
3. Arrancar:
   ```bash
   docker compose up --build
   ```
4. Abrir http://localhost:3000/checkout?plan=annual&demo=1

No arranque, em test mode, a app cria sozinha o produto "Dr.Online Plus" e os preços de `plans.js`
(procurados pelo `lookup_key`). Para 3DS, testar com `4000 0027 6000 3184`.

## dataLayer

Todos os eventos usam o formato de ecommerce do GA4 e **nunca levam email, nome ou telefone**.

`begin_checkout`, `add_payment_info` e `purchase` levam também `event_id` (para deduplicar Meta Pixel/CAPI). No `purchase` é determinístico: `purchase_<transaction_id>` (o webhook `invoice.paid` regista o mesmo valor em `data/stripe-events.jsonl`).

| Evento | Quando | Campos |
|---|---|---|
| `consent_ready`, `cmplz_event_statistics`, `cmplz_event_marketing` | escolha de cookies | iguais aos do Complianz |
| `view_item_list` | abre a página de planos (só no site WordPress, não nesta app) | `ecommerce.item_list_id`, `items` (os dois planos) |
| `select_item` | clique num plano (só no site WordPress, não nesta app) | `ecommerce.items` (o plano), `plan_id` |
| `begin_checkout` | abre o checkout | `ecommerce.value`, `currency`, `items`, `plan_id` |
| `add_payment_info` | primeiro clique em pagar (formulário ou Express Checkout), uma vez por visita | idem |
| `purchase` | pagamento confirmado pelo servidor | `ecommerce.transaction_id` (ID da fatura), `value`, `currency`, `items`, `plan_id`, `subscription_id` |

A compra dispara **uma única vez por `transaction_id`**, mesmo que a página de confirmação seja recarregada.
Os parâmetros que o Stripe acrescenta ao URL no regresso (incluindo o `client_secret`) são removidos antes de o GTM
ler o `page_location`.

### Configuração no GTM

- **GA4**: tag de evento com o nome **`purchase`**, trigger = evento personalizado `purchase` (o mesmo das
  compras que os sites já medem),
  com "Send ecommerce data" ligado (fonte: dataLayer).
- **Google Ads**: tag de conversão no mesmo trigger, com valor `{{DLV - ecommerce.value}}`, moeda e
  ID de transação `{{DLV - ecommerce.transaction_id}}`.
- **Meta**: no mesmo trigger `purchase`, a tag envia o evento personalizado `complete_payment`
  (`fbq('trackCustom', 'complete_payment', {value, currency}, {eventID: transaction_id})`).
  **Não usar `Purchase` nem `Subscribe`** (restrições da Meta para medicamentos).
- Nas tags de marketing, ligar "Additional consent checks" (`ad_storage`). GA4 e Ads respeitam o Consent Mode v2.
- Na tag Google do GA4, `cookie_domain` em `auto`: no subdomínio o `_ga` fica em `.dronline.uk` e o utilizador é o
  mesmo do site.

## Consentimento e privacidade

- Consent Mode v2 começa tudo em `denied`.
- A app lê os cookies do Complianz (`cmplz_statistics`, `cmplz_marketing`). Com o Complianz do WordPress a gravar
  cookies em `.dronline.uk` e `COOKIE_DOMAIN=dronline.uk`, a escolha feita no site vale no checkout.
- Sem escolha anterior, mostra um banner próprio que grava os mesmos cookies.
- A atribuição (UTMs/gclid/fbclid) vem só pelo URL e vai para o Stripe ao criar a subscrição; não fica guardada no
  browser. `_ga`, `_fbp` e `_fbc` só são lidos se existirem, ou seja, com consentimento.
- Nenhum dado de saúde nem dado pessoal vai para o GTM, a Google ou a Meta.

## Ligar a página real (WordPress)

Os dois botões do `#pricing` apontam para `https://plus.dronline.uk/checkout?plan=annual` e `?plan=monthly` (com os UTMs, gclid e fbclid do URL). Alternativa: ver `wordpress-snippet.html` e pôr `data-plan="annual"` / `data-plan="monthly"` nos dois botões de pagamento e colar o
script. Ele troca os Payment Links pelo checkout e acrescenta os UTMs, gclid e fbclid do URL.

## Variáveis de ambiente

| Variável | Exemplo | Notas |
|---|---|---|
| `STRIPE_SECRET_KEY` | `sk_test_…` | Em local, só chaves de teste. |
| `STRIPE_PUBLISHABLE_KEY` | `pk_test_…` | |
| `STRIPE_WEBHOOK_SECRET` | `whsec_…` | Do Stripe CLI em local; do endpoint no Dashboard em produção. |
| `GTM_ID` | `GTM-XXXXXXX` | Vazio = GTM não é carregado (o dataLayer funciona na mesma). |
| `COOKIE_DOMAIN` | `dronline.uk` | Vazio em local. |
| `PLANS_URL` | `https://dronline.uk/dronlineplus/` | Para onde volta o "Change how you pay" e para onde vão `/`, `/plus` e `/checkout` sem `plan` válido (302, com a query string toda). |
| `STRIPE_PRICE_ANNUAL`, `STRIPE_PRICE_MONTHLY` | `price_…` | Opcionais no UK (há lookup_key). Na Irlanda e em Portugal, `STRIPE_PRICE_MONTHLY` é o que abre `/checkout?plan=monthly` (€15/mês e 4,90 €/mês); vazio = esse URL redireciona para a página Plus. Os nomes antigos `STRIPE_PRICE_ANUAL` / `STRIPE_PRICE_MENSAL` continuam a funcionar. |
| `STRIPE_AUTOMATIC_TAX` | `true` | Opcional. Liga `automatic_tax` nas subscrições; os preços do Stripe têm de ter `tax_behavior` definido. |
| `UPGRADE_TOKEN_SECRET` | (vazio) | HMAC do `?upgrade=` nesta instância. Vazio = crédito da consulta desligado. Um segredo por país, só no anual. |
| `HOST` | vazio (no preview: `127.0.0.1`) | Interface onde a app escuta. Atrás de um proxy no mesmo servidor, usar `127.0.0.1`. |
| `BASE_PATH` | vazio (no preview: `/dronline-plus`) | Pasta onde a app corre. Todos os links da app são relativos, por isso funciona na raiz ou numa pasta. |
| `PUBLIC_BASE_URL`, `PORT` | `http://localhost:3000`, `3000` | |

## Próximo passo: os 3 países (GB, IE, PT)

O protótipo está feito para o Reino Unido, mas o mesmo problema existe nos três mercados. A ideia é **uma só app**
que serve os três, com uma configuração por país:

| | Reino Unido | Irlanda | Portugal |
|---|---|---|---|
| Página de origem | dronline.uk/dronlineplus | (site IE) | doutoronline.pt (Dr.Online Plus) |
| Subdomínio do checkout | `plus.dronline.uk` | `checkout.<domínio IE>` | `checkout.doutoronline.pt` |
| Língua | en-GB | en-IE | pt-PT |
| Moeda | GBP | EUR | EUR |
| Preços | £149 / £14.99 | a definir | a definir |
| Conta / preços Stripe | a confirmar se é a mesma conta | a confirmar | a confirmar |
| GTM, GA4, Ads, Meta | container e contas do UK | do IE | do PT |
| `COOKIE_DOMAIN` | `dronline.uk` | domínio IE | `doutoronline.pt` |

O que muda no código:

1. `plans.js` passa a `markets.js`, com um bloco por país: planos, moeda, língua, URL da página de planos,
   `GTM_ID` e domínio dos cookies.
2. O país é escolhido pelo **domínio** do pedido (cada subdomínio aponta para a mesma app) ou por `?market=` em local.
3. Os textos das páginas saem para um ficheiro de traduções por língua (en-GB, en-IE, pt-PT).
4. O `metadata` da subscrição no Stripe passa a levar `market`, para relatórios e reconciliação por país.
5. Os eventos do dataLayer ficam iguais em todos os países (mesmos nomes e campos), com a moeda de cada mercado
   e um campo `market`. Assim, a configuração do GTM é a mesma em todo o lado.

O que é preciso decidir por país antes de avançar: preços, conta do Stripe, container GTM e o subdomínio.

## Preview: preview.gangasdigital.pt/dronline-plus

Para mostrar o fluxo ao board sem depender de um Mac, a app corre numa pasta do servidor de preview da Gangas Digital,
sempre com o Stripe em modo de teste e um container GTM de teste.

| | Valor |
|---|---|
| URL de entrada | `https://preview.gangasdigital.pt/dronline-plus/checkout?plan=annual&demo=1` |
| `BASE_PATH` | `/dronline-plus` |
| `PLANS_URL` | `https://dronline.uk/dronlineplus/` |
| `PUBLIC_BASE_URL` | `https://preview.gangasdigital.pt` |
| `GTM_ID` | o container GTM de teste |
| Stripe | chaves de teste; webhook no Dashboard (test mode) para `https://preview.gangasdigital.pt/dronline-plus/webhooks/stripe` |

Como o servidor é um alojamento cPanel partilhado (sem root nem `ProxyPass`), a instalação é feita só com a conta
cPanel `gangasdigital`:

| Peça | Onde | O que faz |
|---|---|---|
| App Node | `~/apps/dronline-plus-checkout` | Corre com o Node 22 do cPanel, só em `127.0.0.1:3417` (não fica exposta). |
| `.env` | `~/apps/dronline-plus-checkout/.env` (permissões 600) | Chaves de teste do Stripe, segredo do webhook do preview, GTM de teste, `BASE_PATH`, `PORT=3417`, `HOST=127.0.0.1`. |
| Proxy PHP | `~/public_html/preview.gangasdigital.pt/dronline-plus/` (`index.php` + `.htaccess`, de `deploy/cpanel/`) | Passa cada pedido à app com método, cabeçalhos e corpo intactos (o webhook do Stripe precisa disso). |
| Manter ligada | cron da conta: `*/2 * * * *` e `@reboot` a correr `run.sh` | Se a app não responder ao `/healthz`, volta a arrancá-la. Registos em `data/app.log` e `data/run.log`. |

Atualizar o preview a partir deste repositório:

```bash
rsync -az --exclude .env --exclude data --exclude node_modules --exclude .git ./ gangas-proj-gangasdigital:apps/dronline-plus-checkout/
ssh gangas-proj-gangasdigital 'cd ~/apps/dronline-plus-checkout && PATH=/opt/cpanel/ea-nodejs22/bin:$PATH npm ci --omit=dev && pkill -f dronline-plus-checkout/app.js; ./run.sh'
```

Num servidor onde se possa recarregar o Apache, a alternativa é registar a app no gestor Node.js do cPanel
(Passenger) com `app.js` como ponto de entrada e base URI `/dronline-plus`.

## Antes de produção

- Subdomínio (ex.: `plus.dronline.uk`) com HTTPS (pedir ao Henrique e ao David).
- Chaves live e um webhook endpoint criado no Dashboard do Stripe (em vez do Stripe CLI).
- Preços live criados no Stripe com os mesmos `lookup_key` (em live mode a app não os cria).
- Domínio registado em Stripe → Payment method domains (Apple Pay / Google Pay).
- Configurar as tags no GTM (secção acima) e validar no GTM Preview e no DebugView do GA4.
- Decidir se o pagamento mensal tem compromisso de 12 meses (hoje é uma subscrição mensal normal).
- Opcional: enviar a conversão também pelo servidor no webhook (GA4 Measurement Protocol e Meta Conversions API),
  com o mesmo `transaction_id` como `event_id`, para não perder compras por bloqueadores.
- Revisão de privacidade (DPIA screening) antes de lançar.
