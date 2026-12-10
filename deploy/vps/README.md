# Deploy no VPS (plus.dronline.uk)

1. `git clone` deste repo para `/home/hermes/dronline-plus/checkout-uk` e criar lá o `.env` (chmod 600) a partir do `.env.example`. Criar também `checkout-uk/data` com dono `1000:1000` (o container corre como o utilizador `node`; sem isto o registo dos webhooks falha).
2. Acrescentar o serviço de `docker-compose.checkout-uk.yml` ao compose e `docker compose up -d --build checkout-uk`.
3. Trocar o bloco de plus.dronline.uk no nginx.conf por `nginx-plus-uk.conf`, `nginx -t` e restart do dronline-plus-web.
4. Criar o webhook no Stripe (test) para `https://plus.dronline.uk/webhooks/stripe` com `invoice.paid` e `customer.subscription.created`, e pôr o `whsec_` no `.env`.

Passar a produção: trocar no `.env` as chaves para live, `GTM_ID=GTM-WC8XPWF`, webhook live, e só com OK do José `ALLOW_INDEXING=true`. Restart do container.
