// Formulário local (só em 127.0.0.1) para colar as chaves de TESTE do Stripe e gravar o .env.
// Uso: node scripts/setup-env.js  ->  http://127.0.0.1:3001
// Fecha sozinho depois de gravar. Não mostra nem regista as chaves.
import http from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const envPath = path.join(root, '.env');
const PORT = 3001;

const page = (msg = '', ok = false) => `<!doctype html><html lang="pt-PT"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Configurar chaves Stripe</title>
<style>body{font-family:system-ui,sans-serif;background:#f4f7f8;color:#14212b;margin:0;padding:2rem 1rem}
main{max-width:520px;margin:0 auto;background:#fff;border:1px solid #dfe6ea;border-radius:16px;padding:1.5rem}
h1{font-size:1.3rem;margin:0 0 .5rem}p{color:#5b6b78;font-size:.9rem}label{display:block;font-weight:600;font-size:.9rem;margin:1rem 0 .3rem}
input{width:100%;box-sizing:border-box;padding:.7rem;border:1px solid #dfe6ea;border-radius:10px;font:inherit}
button{margin-top:1.25rem;width:100%;padding:.8rem;border:0;border-radius:10px;background:#0b6e6e;color:#fff;font:inherit;font-weight:700;cursor:pointer}
.msg{padding:.7rem;border-radius:8px;margin-top:1rem}.err{background:#fdecea;color:#b42318}.ok{background:#e3f4ec;color:#0f7a45}</style></head>
<body><main>${ok ? `<h1>Guardado ✓</h1><p>As chaves ficaram no .env. Podes fechar esta página; o Claude continua o teste.</p>` : `
<h1>Chaves de teste do Stripe</h1>
<p>Dashboard do Stripe → Developers → API keys, em <strong>test mode</strong>. Só são aceites chaves de teste. Ficam apenas no ficheiro .env deste computador.</p>
<form method="post" autocomplete="off">
<label for="pk">Publishable key</label><input id="pk" name="pk" placeholder="pk_test_…" required spellcheck="false">
<label for="sk">Secret key</label><input id="sk" name="sk" type="password" placeholder="sk_test_… ou rk_test_…" required spellcheck="false">
<label for="gtm">GTM ID (opcional)</label><input id="gtm" name="gtm" placeholder="GTM-XXXXXXX" spellcheck="false">
<button type="submit">Guardar no .env</button></form>${msg ? `<div class="msg err">${msg}</div>` : ''}`}
</main></body></html>`;

function setVar(env, key, value) {
  const line = `${key}=${value}`;
  const re = new RegExp(`^${key}=.*$`, 'm');
  return re.test(env) ? env.replace(re, line) : env.replace(/\n?$/, `\n${line}\n`);
}

const server = http.createServer(async (req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.end(page());

  let body = '';
  for await (const chunk of req) { body += chunk; if (body.length > 10_000) return res.end(page('Pedido demasiado grande.')); }
  const f = new URLSearchParams(body);
  const pk = (f.get('pk') || '').trim();
  const sk = (f.get('sk') || '').trim();
  const gtm = (f.get('gtm') || '').trim().toUpperCase();

  if (!/^pk_test_[A-Za-z0-9]+$/.test(pk)) return res.end(page('A Publishable key tem de começar por pk_test_.'));
  if (!/^(sk|rk)_test_[A-Za-z0-9]+$/.test(sk)) return res.end(page('A Secret key tem de começar por sk_test_ ou rk_test_.'));
  if (gtm && !/^GTM-[A-Z0-9]+$/.test(gtm)) return res.end(page('O GTM ID deve ter o formato GTM-XXXXXXX.'));

  let env = '';
  try { env = await readFile(envPath, 'utf8'); } catch { /* novo */ }
  env = setVar(env, 'STRIPE_PUBLISHABLE_KEY', pk);
  env = setVar(env, 'STRIPE_SECRET_KEY', sk);
  if (gtm) env = setVar(env, 'GTM_ID', gtm);
  await writeFile(envPath, env, { mode: 0o600 });

  res.end(page('', true));
  console.log('Chaves de teste gravadas no .env' + (gtm ? ' (com GTM ID)' : ''));
  setTimeout(() => process.exit(0), 300);
});

server.listen(PORT, '127.0.0.1', () => console.log(`Formulário em http://127.0.0.1:${PORT}`));
