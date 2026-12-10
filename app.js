// Ponto de entrada para o Phusion Passenger (cPanel → Setup Node.js App).
// Carrega o .env (Node 22) e arranca o servidor; o Passenger trata da porta.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const envFile = path.join(path.dirname(fileURLToPath(import.meta.url)), '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);
import('./server.js');
