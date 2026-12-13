# Deploy no VPS (plus.dronline.uk)

1. `git clone` deste repo para `/home/hermes/dronline-plus/checkout-uk` e criar lá o `.env` (chmod 600) a partir do `.env.example`. Criar também `checkout-uk/data` com dono `1000:1000` (o container corre como o utilizador `node`; sem isto o registo dos webhooks falha).
2. Acrescentar o serviço de `docker-compose.checkout-uk.yml` ao compose e `docker compose up -d --build checkout-uk`.
3. Trocar o bloco de plus.dronline.uk no nginx.conf por `nginx-plus-uk.conf`, `nginx -t` e restart do dronline-plus-web.
4. Criar o webhook no Stripe (test) para `https://plus.dronline.uk/webhooks/stripe` com `invoice.paid` e `customer.subscription.created`, e pôr o `whsec_` no `.env`.

Passar a produção: trocar no `.env` as chaves para live, `GTM_ID=GTM-WC8XPWF`, webhook live, e só com OK do José `ALLOW_INDEXING=true`. Restart do container.

## Portugal e Irlanda

Os ficheiros `docker-compose.checkout-pt.yml`, `nginx-plus-pt.conf`, `docker-compose.checkout-ie.yml` e `nginx-plus-ie.conf` repetem o mesmo esquema para `plus.dronline.pt` e `plus.dronline.ie`. Cada contentor tem o seu `.env`, com `STRIPE_SECRET_KEY_PT` / `STRIPE_SECRET_KEY_IE` (e publishable key, webhook e price id). As variáveis sem sufixo continuam a ser a conta do Reino Unido — não as uses para Portugal ou Irlanda. O nginx tem de reenviar o `Host` (`proxy_set_header Host $host`): é o host que escolhe o país. Sem as chaves desse país, a app arranca e essas rotas redirecionam para a página de planos.
