# Deploy automático do checkout UK (GitHub Actions)

Com a variável de repositório `DEPLOY_UK_ENABLED` a `true`, cada commit no `main` faz deploy no VPS: o GitHub entra por SSH como `armenio-plus` com uma chave que só pode correr `deploy-checkout-uk.sh` (`git pull --ff-only` do `main`, rebuild do `checkout-uk` e espera pelo healthy). Também dá para correr à mão em **Actions → Deploy checkout UK → Run workflow** (branch `main`).

O clone em `/home/hermes/dronline-plus/checkout-uk` é do `hermes` e o `origin` fica em HTTPS. O script não muda essa configuração: o pull usa a deploy key só de leitura.

## Já está feito

- O `armenio-plus` já tem `safe.directory` para `/home/hermes/dronline-plus/checkout-uk`.
- A deploy key só de leitura já está em `~/.ssh/github_checkout_ro` e lê o repositório.

Para confirmar o pull, sem mexer no `origin`:

~~~bash
cd /home/hermes/dronline-plus/checkout-uk
GIT_SSH_COMMAND="ssh -i ~/.ssh/github_checkout_ro -o IdentitiesOnly=yes" \
  git pull --ff-only git@github.com:armeniovganga/dronline-plus-checkout.git main
~~~

## 1. Instalar o script

No servidor, como `armenio-plus`, depois deste PR estar no `main`:

~~~bash
mkdir -p ~/bin
install -m 755 /home/hermes/dronline-plus/checkout-uk/deploy/deploy-checkout-uk.sh ~/bin/deploy-checkout-uk.sh
~/bin/deploy-checkout-uk.sh   # teste à mão: deve acabar em "OK: ... healthy"
~~~

O SSH executa esta cópia em `~/bin`, não o ficheiro do clone. Quando o script mudar no `main`, volta a correr o `install`.

- Se `docker compose` disser `permission denied` no socket: o `armenio-plus` tem de estar no grupo `docker` (quem o acrescenta é o hermes/root) e de entrar outra vez na sessão.
- Se falhar a ler o compose ou `checkout-uk/.env`: este utilizador tem de conseguir atravessar `/home/hermes/dronline-plus` e ler os dois. O `docker compose` abre o `env_file` com as permissões do `armenio-plus`; um `.env` em modo 600 de outro dono faz o deploy falhar.

## 2. Chave do GitHub Actions e command forçado

Chave gerada no servidor. A privada sai só para o secret do GitHub; no servidor fica a pública, limitada ao script.

~~~bash
(
  set -euo pipefail
  ssh-keygen -t ed25519 -f "$HOME/gh_deploy_checkout_uk" -N "" -C "github-actions-deploy-checkout-uk"
  mkdir -p "$HOME/.ssh"
  chmod 700 "$HOME/.ssh"
  touch "$HOME/.ssh/authorized_keys"
  chmod 600 "$HOME/.ssh/authorized_keys"
  # Linha nova à frente, para não colar a chave à linha anterior.
  printf '\nrestrict,command="%s" %s\n' \
    '/home/armenio-plus/bin/deploy-checkout-uk.sh' \
    "$(cat "$HOME/gh_deploy_checkout_uk.pub")" >> "$HOME/.ssh/authorized_keys"
)
~~~

## 3. Secrets e variável no GitHub

No teu Mac (ou noutra máquina de confiança), com o `gh` autenticado. A chave privada passa por um ficheiro temporário com modo 600 e é apagada a seguir; um `ssh` falhado não grava um secret vazio.

~~~bash
(
  set -euo pipefail
  umask 077
  key=$(mktemp)
  trap 'rm -f "$key"' EXIT
  ssh armenio-plus@88.198.116.118 'cat ~/gh_deploy_checkout_uk' > "$key"
  test -s "$key"
  gh secret set DEPLOY_SSH_KEY -R armeniovganga/dronline-plus-checkout < "$key"
)
~~~

Impressão digital do servidor. Confirma que bate certo com `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` **no servidor** antes do bloco seguinte. O workflow só aceita esta chave ed25519 (`StrictHostKeyChecking=yes`) e recusa a ligação se não coincidir.

~~~bash
umask 077
ssh-keyscan -t ed25519 88.198.116.118 > "$HOME/known_hosts_uk"
ssh-keygen -lf "$HOME/known_hosts_uk"
~~~

~~~bash
(
  set -euo pipefail
  test -s "$HOME/known_hosts_uk"
  gh secret set DEPLOY_KNOWN_HOSTS -R armeniovganga/dronline-plus-checkout < "$HOME/known_hosts_uk"
  rm -f "$HOME/known_hosts_uk"
)
~~~

~~~bash
gh variable set DEPLOY_UK_ENABLED -b true -R armeniovganga/dronline-plus-checkout
~~~

Depois apagar a chave privada do servidor: `rm ~/gh_deploy_checkout_uk` (fica só o `.pub`).

Sem `gh`: GitHub → repo → Settings → Secrets and variables → Actions (secrets `DEPLOY_SSH_KEY` e `DEPLOY_KNOWN_HOSTS`; variável `DEPLOY_UK_ENABLED` = `true`). O workflow usa o environment `production-uk` (o GitHub cria-o na primeira execução, se ainda não existir). Cria-o antes se quiseres pôr lá os secrets: em Settings → Environments → `production-uk`, limita **Deployment branches** a `main`. Assim um workflow doutro branch não consegue usar a chave. Secrets só ao nível do repositório também funcionam, mas qualquer branch com permissão de escrita consegue usá-los.

## 4. Testar

Actions → **Deploy checkout UK** → **Run workflow** (branch `main`). O job deve mostrar o commit antes e depois, `healthy` e o `/healthz` público a responder `{"ok":true,...}`.

## Desativar / revogar

- Pausar: `gh variable set DEPLOY_UK_ENABLED -b false -R armeniovganga/dronline-plus-checkout`
- Revogar de vez: apagar a linha `github-actions-deploy-checkout-uk` em `/home/armenio-plus/.ssh/authorized_keys`
  (`sed -i '/github-actions-deploy-checkout-uk/d' ~/.ssh/authorized_keys`) e apagar o secret `DEPLOY_SSH_KEY`
  (`gh secret delete DEPLOY_SSH_KEY -R armeniovganga/dronline-plus-checkout`).
