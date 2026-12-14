# Deploy no VPS (plus.dronline.uk)

1. `git clone` deste repo para `/home/hermes/dronline-plus/checkout-uk` e criar lá o `.env` (chmod 600) a partir do `.env.example`. Criar também `checkout-uk/data` com dono `1000:1000` (o container corre como o utilizador `node`; sem isto o registo dos webhooks falha).
2. Acrescentar o serviço de `docker-compose.checkout-uk.yml` ao compose e `docker compose up -d --build checkout-uk`.
3. Trocar o bloco de plus.dronline.uk no nginx.conf por `nginx-plus-uk.conf`, `nginx -t` e restart do dronline-plus-web.
4. Criar o webhook no Stripe (test) para `https://plus.dronline.uk/webhooks/stripe` com `invoice.paid` e `customer.subscription.created`, e pôr o `whsec_` no `.env`.

Passar a produção: trocar no `.env` as chaves para live, `GTM_ID=GTM-WC8XPWF`, webhook live, e só com OK do José `ALLOW_INDEXING=true`. Restart do container.

## Portugal e Irlanda (plus.dronline.pt / plus.dronline.ie)

O mesmo repositório, um contentor por país, cada um com a sua conta Stripe em **test mode** (EUR). O UK não se mexe: continua no serviço `checkout-uk`. Não usar o branch do PR de deploy do UK.

Os textos clínicos de PT (e a frase de saúde no banner de cookies) estão traduzidos a partir do UK e **precisam de aprovação clínica antes de ficarem públicos**. Até lá, deixar `ALLOW_INDEXING` vazio (a app envia `noindex`).

1. Criar as pastas e os `.env` (chmod 600). Não copiar chaves do UK.

   ```bash
   cd /home/hermes/dronline-plus
   git clone <este-repo> checkout-pt
   git clone <este-repo> checkout-ie
   cp checkout-pt/.env.pt.example checkout-pt/.env
   cp checkout-ie/.env.ie.example checkout-ie/.env
   chmod 600 checkout-pt/.env checkout-ie/.env
   mkdir -p checkout-pt/data checkout-ie/data
   chown -R 1000:1000 checkout-pt/data checkout-ie/data
   ```

   No `.env` de cada um: `COUNTRY=pt` ou `COUNTRY=ie`, as chaves **de teste** dessa conta Stripe, e `STRIPE_PRICE_ANNUAL` / `STRIPE_PRICE_MONTHLY` com os `price_...` dessa conta. Sem estes Price IDs o checkout abre na língua certa mas não cobra. `GTM_ID` e `GA4_ID` ficam vazios até existirem contentores; a página funciona na mesma.

2. Acrescentar os serviços de `deploy/vps/docker-compose.checkout-pt.yml` e `docker-compose.checkout-ie.yml` ao `/home/hermes/dronline-plus/docker-compose.yml` (ao lado do `checkout-uk`).

3. Caddy. Hoje `plus.dronline.pt`, `www.plus.dronline.pt`, `plus.dronline.ie` e `www.plus.dronline.ie` servem um placeholder do nginx do serviço `web`. Tirar esses `server_name` do nginx (senão o placeholder ganha à porta 80/443) e pôr os blocos de `deploy/vps/Caddyfile.plus-pt-ie` no Caddy. O Caddy tem de alcançar `dronline-plus-checkout-pt:3000` e `dronline-plus-checkout-ie:3000` na rede do compose. Recarregar o Caddy.

4. Subir os contentores:

   ```bash
   cd /home/hermes/dronline-plus
   docker compose up -d --build checkout-pt checkout-ie
   ```

5. No Stripe de cada conta (test mode), criar o webhook para `https://plus.dronline.pt/webhooks/stripe` e `https://plus.dronline.ie/webhooks/stripe` com `invoice.paid` e `customer.subscription.created`, e gravar o `whsec_` no `.env` desse país. Reiniciar o contentor. Registar o domínio em Stripe → Payment method domains (Apple Pay / Google Pay).

O URL dos termos de PT aponta para o PDF Plus de Novembro de 2026, que descreve uma campanha (preço e prazo próprios). Se o Price ID no Stripe não for esse preço, trocar `TERMS_URL` antes de abrir ao público. Na Irlanda, os termos públicos identificam a **Dr Online Inc** (Delaware); a conta Stripe chama-se "DrOnline Unipessoal, Lda (IE)". Confirmar o rodapé com `LEGAL_NAME` e `LEGAL_DETAIL` se for outra entidade.
