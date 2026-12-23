# Irlanda e Portugal no VPS

Cada país é um container próprio, construído a partir do mesmo clone (`checkout-uk`),
com o seu `.env` (`COUNTRY=ie` ou `COUNTRY=pt`, chaves da conta Stripe do país, GTM do país).

| País | Container | `.env` | Subdomínio | GTM | Stripe |
|---|---|---|---|---|---|
| UK | `dronline-plus-checkout-uk` | `checkout-uk/.env` | plus.dronline.uk | GTM-W94XS28Z (staging) / GTM-WC8XPWF | conta UK |
| IE | `dronline-plus-checkout-ie` | `checkout-ie.env` | plus.dronline.ie | GTM-TW9N988 | conta IE |
| PT | `dronline-plus-checkout-pt` | `checkout-pt.env` | plus.dronline.pt | GTM-TQC5TQR | conta PT |

Planos: UK £149/ano e £14.99/mês; IE €150/ano e €15/mês; PT 58,80 €/ano e 4,90 €/mês.
Na Irlanda e em Portugal o mensal só abre com `STRIPE_PRICE_MONTHLY` no `.env` desse país
(price id live, recorrente, `month`, EUR). Sem essa variável, `/checkout?plan=monthly` redireciona
para a página Plus, como antes. O UK mensal não depende desta variável (lookup_key).
Métodos (iguais aos Payment Links): UK cartão + Link; IE cartão + Link + Klarna; PT cartão + Link + Klarna + PayPal,
com caixa obrigatória de aceitação dos termos (guardada em `metadata.terms_accepted_at`).

No `.env` de cada país, `UPGRADE_TOKEN_SECRET` liga o crédito automático da consulta no anual (`?upgrade=`). Usar um segredo diferente em UK, IE e PT. Sem essa variável o checkout desse país fica só com `?promo=` no anual.

Webhook de cada conta (sandbox e depois live): `https://plus.dronline.<país>/webhooks/stripe`,
eventos `invoice.paid` e `customer.subscription.created`; o `whsec_` vai para o `.env` desse país.

Depois de um `git pull` no clone, reconstruir os três: `docker compose up -d --build checkout-uk checkout-ie checkout-pt`.
