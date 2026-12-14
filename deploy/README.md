# Deploy automático do checkout UK (GitHub Actions)

Com a variável de repositório `DEPLOY_UK_ENABLED` a `true`, cada commit no `main` faz deploy no VPS: o GitHub entra por SSH como `armenio-plus` com uma chave que só pode correr `deploy-checkout-uk.sh` (`git pull --ff-only`, rebuild do `checkout-uk` e espera pelo healthy). Também dá para correr à mão em **Actions → Deploy checkout UK → Run workflow** (branch `main`).

> **Ativar só com o OK do José Lima.** É um novo caminho de acesso ao servidor.

O repositório é **privado**, por isso o `git pull` no servidor precisa de credenciais de leitura próprias. O passo 1 confirma se o `armenio-plus` já consegue fazer pull.

## 1. No servidor (como armenio-plus)

~~~bash
# O armenio-plus consegue fazer pull no clone? (deve dizer "Already up to date" ou atualizar)
cd /home/hermes/dronline-plus/checkout-uk && git remote -v && git pull --ff-only
~~~

- Se aparecer `dubious ownership`: `git config --global --add safe.directory /home/hermes/dronline-plus/checkout-uk`
- Se aparecer `Permission denied` a escrever em `.git`: o clone tem de ser gravável pelo `armenio-plus` (pedir ao hermes/root que dê permissão de grupo).
- Se pedir utilizador/palavra-passe ou der `Repository not found`: criar uma deploy key **só de leitura**. A chave pública que o comando imprime vai para GitHub → repo → Settings → Deploy keys (sem "Allow write access"). O alias `github-checkout` evita mexer num bloco `Host github.com` que já exista. Confirma a impressão digital do GitHub em <https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/githubs-ssh-key-fingerprints> antes de voltares a fazer pull.

~~~bash
(
  set -euo pipefail
  mkdir -p "$HOME/.ssh"
  chmod 700 "$HOME/.ssh"
  ssh-keygen -t ed25519 -f "$HOME/.ssh/github_checkout_ro" -N "" -C "vps-read-checkout"
  chmod 600 "$HOME/.ssh/github_checkout_ro"
  cat >> "$HOME/.ssh/config" <<'EOF'
Host github-checkout
  HostName github.com
  User git
  IdentityFile ~/.ssh/github_checkout_ro
  IdentitiesOnly yes
EOF
  chmod 600 "$HOME/.ssh/config"
  ssh-keyscan -t ed25519 github.com | tee -a "$HOME/.ssh/known_hosts" | ssh-keygen -lf -
  git -C /home/hermes/dronline-plus/checkout-uk remote set-url origin git@github-checkout:armeniovganga/dronline-plus-checkout.git
)
echo "Chave pública para Deploy keys (sem Allow write access):"
cat ~/.ssh/github_checkout_ro.pub
~~~

- Se `docker compose` disser `permission denied` no socket: o `armenio-plus` tem de estar no grupo `docker` (quem o acrescenta é o hermes/root) e de entrar outra vez na sessão.
- Se falhar a ler o compose ou `checkout-uk/.env`: este utilizador tem de conseguir atravessar `/home/hermes/dronline-plus` e ler os dois. O `docker compose` abre o `env_file` com as permissões do `armenio-plus`; um `.env` em modo 600 de outro dono faz o deploy falhar.

~~~bash
# Instalar o script (a partir do clone, depois deste PR estar no main)
mkdir -p ~/bin
install -m 755 /home/hermes/dronline-plus/checkout-uk/deploy/deploy-checkout-uk.sh ~/bin/deploy-checkout-uk.sh
~/bin/deploy-checkout-uk.sh   # teste à mão: deve acabar em "OK: ... healthy"

# O SSH executa esta cópia em ~/bin, não o ficheiro do clone.
# Quando o script mudar no main, volta a correr o install acima.

# Chave do GitHub Actions (gerada por ti, não sai do servidor exceto para o secret)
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

## 2. Secrets e variável no GitHub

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
# Ativar (só com o OK do José Lima)
gh variable set DEPLOY_UK_ENABLED -b true -R armeniovganga/dronline-plus-checkout
~~~

Depois apagar a chave privada do servidor: `rm ~/gh_deploy_checkout_uk` (fica só o `.pub`).

Sem `gh`: GitHub → repo → Settings → Secrets and variables → Actions (secrets `DEPLOY_SSH_KEY` e `DEPLOY_KNOWN_HOSTS`; variável `DEPLOY_UK_ENABLED` = `true`). O workflow usa o environment `production-uk` (o GitHub cria-o na primeira execução, se ainda não existir). Cria-o antes se quiseres pôr lá os secrets: em Settings → Environments → `production-uk`, limita **Deployment branches** a `main`. Assim um workflow doutro branch não consegue usar a chave. Secrets só ao nível do repositório também funcionam, mas qualquer branch com permissão de escrita consegue usá-los.

## 3. Testar

Actions → **Deploy checkout UK** → **Run workflow** (branch `main`). O job deve mostrar o commit antes e depois, `healthy` e o `/healthz` público a responder `{"ok":true,...}`.

## Desativar / revogar

- Pausar: `gh variable set DEPLOY_UK_ENABLED -b false -R armeniovganga/dronline-plus-checkout`
- Revogar de vez: apagar a linha `github-actions-deploy-checkout-uk` em `/home/armenio-plus/.ssh/authorized_keys`
  (`sed -i '/github-actions-deploy-checkout-uk/d' ~/.ssh/authorized_keys`) e apagar o secret `DEPLOY_SSH_KEY`
  (`gh secret delete DEPLOY_SSH_KEY -R armeniovganga/dronline-plus-checkout`).
