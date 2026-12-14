# Irlanda e Portugal no VPS

Cada país é um container próprio, construído a partir do mesmo clone (`checkout-uk`),
com o seu `.env` (`COUNTRY=ie` ou `COUNTRY=pt`, chaves da conta Stripe do país, GTM do país).

| País | Container | `.env` | Subdomínio | GTM | Stripe |
|---|---|---|---|---|---|
| UK | `dronline-plus-checkout-uk` | `checkout-uk/.env` | plus.dronline.uk | GTM-W94XS28Z (staging) / GTM-WC8XPWF | conta UK |
| IE | `dronline-plus-checkout-ie` | `checkout-ie.env` | plus.dronline.ie | GTM-TW9N988 | conta IE |
| PT | `dronline-plus-checkout-pt` | `checkout-pt.env` | plus.dronline.pt | GTM-TQC5TQR | conta PT |

Planos: UK £149/ano e £14.99/mês; IE só anual €150; PT só anual 58,80 €.
Métodos (iguais aos Payment Links): UK cartão + Link; IE cartão + Link + Klarna; PT cartão + Link + Klarna + PayPal,
com caixa obrigatória de aceitação dos termos (guardada em `metadata.terms_accepted_at`).

Webhook de cada conta (sandbox e depois live): `https://plus.dronline.<país>/webhooks/stripe`,
eventos `invoice.paid` e `customer.subscription.created`; o `whsec_` vai para o `.env` desse país.

Depois de um `git pull` no clone, reconstruir os três: `docker compose up -d --build checkout-uk checkout-ie checkout-pt`.
