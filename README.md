# Checkout Dr.Online Plus (UK, Irlanda, Portugal)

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
    C->>G: complete_payment (transaction_id, valor, moeda)
    S-->>C: Webhook invoice.paid (validação e reconciliação)
```

## Stack

| Peça | Tecnologia | Porquê |
|---|---|---|
| Backend | **Node.js 22 + Express 5** | Simples, poucas dependências, fácil de alojar. |
| Pagamentos | **Stripe** (SDK oficial `stripe`) com **Express Checkout Element** + **Payment Element** | O formulário seguro do Stripe dentro da nossa página. Os métodos são por país, em `countries.js`: Reino Unido `card` + `link` e Express Checkout (Apple Pay / Google Pay / Link); Portugal cartão, Klarna e PayPal, sem wallets; Irlanda cartão e Klarna, com Apple Pay, Link e Amazon Pay. |
| Subscrições | Stripe Customers + Subscriptions (`default_incomplete`) | A subscrição só fica ativa quando o pagamento é confirmado. |
| Frontend | HTML, CSS e JavaScript simples (sem framework, sem build) | Páginas leves; o visual segue a dronline.uk (DM Sans, navy, azul, verde-menta). |
| Tracking | **Google Tag Manager** + dataLayer (formato ecommerce GA4) | Um único ponto de onde saem GA4, Google Ads e Meta. |
| Consentimento | **Consent Mode v2**, compatível com os cookies do **Complianz** | Respeita a escolha feita no site; nada de marketing antes de aceitar. |
| Webhooks | Stripe webhooks (`invoice.paid`, `customer.subscription.created`) | Confirmação do lado do servidor e registo para reconciliação. |
| Ambiente | **Docker Compose** (corre no **OrbStack**) + **Stripe CLI** | Um comando arranca a app e o reencaminhamento de webhooks. |

### Estrutura

```
server.js                 API, páginas e webhook do Stripe (país pelo Host)
countries.js              Configuração por país: planos, métodos, wallets, língua, textos, links legais
plans.js                  Reexporta os planos do Reino Unido (compatibilidade)
pages.js                  HTML do checkout e da confirmação, a partir da config do país
public/                   HTML do checkout e da confirmação é gerado no servidor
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
O painel **"Tracking events"** mostra cada evento a acontecer, página a página, até ao `complete_payment` com o
`transaction_id` e o valor. No Stripe (test mode), a subscrição aparece com os UTMs e o gclid em `metadata`.
`?demo=0` desliga o painel.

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

`begin_checkout`, `add_payment_info` e `complete_payment` levam também `event_id` (para deduplicar Meta Pixel/CAPI), `country` (`uk`, `pt` ou `ie`) e a moeda do plano. No `complete_payment` o `event_id` do browser é determinístico: `purchase_<transaction_id>`. O webhook `invoice.paid` guarda o id do evento Stripe em `event_id` (`evt_…`) e esse mesmo id de deduplicação em `capi_event_id` (`data/stripe-events.jsonl`).

| Evento | Quando | Campos |
|---|---|---|
| `consent_ready`, `cmplz_event_statistics`, `cmplz_event_marketing` | escolha de cookies | iguais aos do Complianz |
| `view_item_list` | abre a página de planos (só no site WordPress, não nesta app) | `ecommerce.item_list_id`, `items` (os dois planos) |
| `select_item` | clique num plano (só no site WordPress, não nesta app) | `ecommerce.items` (o plano), `plan_id` |
| `begin_checkout` | abre o checkout | `ecommerce.value`, `currency`, `items`, `plan_id` |
| `add_payment_info` | primeiro clique em pagar (formulário ou Express Checkout), uma vez por visita | idem |
| `complete_payment` | pagamento confirmado pelo servidor | `ecommerce.transaction_id` (ID da fatura), `value`, `currency`, `items`, `plan_id`, `subscription_id` |

A compra dispara **uma única vez por `transaction_id`**, mesmo que a página de confirmação seja recarregada.
Os parâmetros que o Stripe acrescenta ao URL no regresso (incluindo o `client_secret`) são removidos antes de o GTM
ler o `page_location`.

### Configuração no GTM

- **GA4**: tag de evento com o nome **`purchase`**, trigger = evento personalizado `complete_payment`,
  com "Send ecommerce data" ligado (fonte: dataLayer).
- **Google Ads**: tag de conversão no mesmo trigger, com valor `{{DLV - ecommerce.value}}`, moeda e
  ID de transação `{{DLV - ecommerce.transaction_id}}`.
- **Meta**: `fbq('trackCustom', 'complete_payment', {value, currency}, {eventID: transaction_id})` no mesmo trigger.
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
| `STRIPE_PRICE_ANNUAL`, `STRIPE_PRICE_MONTHLY` | `price_…` | Opcional. Os nomes antigos `STRIPE_PRICE_ANUAL` / `STRIPE_PRICE_MENSAL` continuam a funcionar. |
| `STRIPE_AUTOMATIC_TAX` | `true` | Opcional. Liga `automatic_tax` só no Reino Unido. PT/IE usam `STRIPE_AUTOMATIC_TAX_PT` / `STRIPE_AUTOMATIC_TAX_IE`. |
| `STRIPE_*_UK`, `STRIPE_*_PT`, `STRIPE_*_IE` | vazio | Secret key, publishable key, webhook secret e price ids por país. O sufixo `_UK` tem prioridade sobre o nome sem sufixo. PT/IE vazios = país indisponível (a app arranca na mesma). Ver `.env.example`. |
| `COOKIE_DOMAIN_PT`, `COOKIE_DOMAIN_IE`, `PLANS_URL_PT`, `PLANS_URL_IE` | vazio | Opcional. Vazio usa `.dronline.pt` / `.dronline.ie` e as URLs de `countries.js`. |
| `COUNTRY` | vazio | Fallback só quando o host não é `plus.dronline.uk` / `.pt` / `.ie`. |
| `HOST` | vazio (no preview: `127.0.0.1`) | Interface onde a app escuta. Atrás de um proxy no mesmo servidor, usar `127.0.0.1`. |
| `BASE_PATH` | vazio (no preview: `/dronline-plus`) | Pasta onde a app corre. Todos os links da app são relativos, por isso funciona na raiz ou numa pasta. |
| `PUBLIC_BASE_URL`, `PORT` | `http://localhost:3000`, `3000` | |

## Países

A mesma app serve os três mercados. O país vem do host: `plus.dronline.uk` e `www.plus.dronline.uk`, `plus.dronline.pt`, `plus.dronline.ie`. Em `localhost` / `127.0.0.1` o fallback é o Reino Unido; `?country=pt` (ou `ie`) escolhe outro, e o host de produção ignora esse parâmetro. `pt.localhost` também funciona.

| | Reino Unido | Irlanda | Portugal |
|---|---|---|---|
| Página de planos | https://dronline.uk/dronlineplus/ | https://dronline.ie/dronlineplus/ | https://dronline.pt/dronlineplus/ |
| Língua | en-GB | en-IE | pt-PT |
| Moeda | GBP | EUR | EUR |
| Planos ativos | £149/ano e £14.99/mês | €150/ano | €58,80/ano (4,90 €/mês, faturado anualmente) |
| Mensal | ativo | na config, desligado | na config, desligado |
| Métodos | cartão + Link, Express Checkout (Apple Pay, Google Pay, Link) | cartão + Klarna, Express Checkout (Apple Pay, Link, Amazon Pay) | cartão, Klarna, PayPal, sem wallets |
| Consentimento | frase com link para os termos | nenhum | caixa obrigatória, PT/EN |
| GTM | `GTM_ID` (agora `GTM-W94XS28Z` nos três) | o mesmo | o mesmo |

Sem `STRIPE_SECRET_KEY_PT` + `STRIPE_PUBLISHABLE_KEY_PT` (ou `_IE`), esse país fica indisponível: `/`, `/plus` e `/checkout` respondem 302 para a página de planos, com a query string (`utm_*`, `gclid`, `fbclid`, `_gl`, …). A app arranca com só as chaves do Reino Unido.

Preços, métodos, wallets, textos, links legais e o destino do redirect estão em `countries.js`. Chaves, segredo do webhook e price ids vêm do ambiente (`.env.example`). O `metadata` da subscrição inclui `country`. Os eventos do dataLayer têm os mesmos nomes, `item_id` `plus_annual` / `plus_monthly`, a moeda do país e o campo `country`.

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
