# Deploy automático do checkout (UK, IE e PT)

O deploy automático está ligado. A variável de repositório `DEPLOY_UK_ENABLED` está a `true` (run com sucesso a 14 de dezembro de 2026). Os secrets `DEPLOY_SSH_KEY` e `DEPLOY_KNOWN_HOSTS` estão definidos.

O workflow `.github/workflows/deploy-uk.yml` (**Deploy checkout UK**) corre em cada push para o `main` e à mão em **Actions → Deploy checkout UK → Run workflow** (branch `main`). O job só arranca no `main`, com `DEPLOY_UK_ENABLED=true`, no environment `production-uk`.

Entra por SSH em `armenio-plus@88.198.116.118`. A chave só pode correr o command forçado `/home/armenio-plus/bin/deploy-checkout-uk.sh`.

O script faz `git pull --ff-only` do `main`, reconstrói o `checkout-uk` e espera pelo healthy. A seguir reconstrói o `checkout-ie` e o `checkout-pt` quando esses serviços existem no compose (mesmo código, outro `.env`). Estão no compose: cada push para o `main` faz deploy de UK, IE e PT. O script só espera pelo healthy do `checkout-uk`.

O clone em `/home/hermes/dronline-plus/checkout-uk` é do `hermes` e o `origin` fica em HTTPS. O script não muda essa configuração: o pull usa a deploy key só de leitura em `~/.ssh/github_checkout_ro`. O SSH corre a cópia em `~/bin`, não o ficheiro do clone. Quando o script mudar no `main`, voltar a instalar:

~~~bash
install -m 755 /home/hermes/dronline-plus/checkout-uk/deploy/deploy-checkout-uk.sh ~/bin/deploy-checkout-uk.sh
~~~

O health check público do workflow só testa `https://plus.dronline.uk/healthz` (`ok:true`). IE e PT confirmam-se à mão, depois do deploy:

- `https://plus.dronline.ie/healthz` — `ok:true` e `country` `ie`
- `https://plus.dronline.pt/healthz` — `ok:true` e `country` `pt`

## Já está feito

- `safe.directory` do `armenio-plus` para `/home/hermes/dronline-plus/checkout-uk` e deploy key só de leitura em `~/.ssh/github_checkout_ro`.
- Script em `/home/armenio-plus/bin/deploy-checkout-uk.sh`, com `command` forçado nessa linha de `authorized_keys`.
- Secrets `DEPLOY_SSH_KEY` e `DEPLOY_KNOWN_HOSTS`; `DEPLOY_UK_ENABLED=true`.
- Run com sucesso a 14 de dezembro de 2026. Os pushes seguintes no `main` também passaram.

## Se o deploy falhar no servidor

- `permission denied` no socket do Docker: o `armenio-plus` tem de estar no grupo `docker` (quem o acrescenta é o hermes/root) e de entrar outra vez na sessão.
- Falha a ler o compose ou `checkout-uk/.env`: este utilizador tem de conseguir atravessar `/home/hermes/dronline-plus` e ler os dois. O `docker compose` abre o `env_file` com as permissões do `armenio-plus`; um `.env` em modo 600 de outro dono faz o deploy falhar.

## Desativar / revogar

- Pausar: `gh variable set DEPLOY_UK_ENABLED -b false -R armeniovganga/dronline-plus-checkout`
- Voltar a ligar: `gh variable set DEPLOY_UK_ENABLED -b true -R armeniovganga/dronline-plus-checkout`
- Revogar de vez: apagar a linha `github-actions-deploy-checkout-uk` em `/home/armenio-plus/.ssh/authorized_keys`
  (`sed -i '/github-actions-deploy-checkout-uk/d' ~/.ssh/authorized_keys`) e apagar o secret `DEPLOY_SSH_KEY`
  (`gh secret delete DEPLOY_SSH_KEY -R armeniovganga/dronline-plus-checkout`).
