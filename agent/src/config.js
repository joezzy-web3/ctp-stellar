// Settings for the agent. Read from agent/.env (only that file: never a parent folder's .env)
// and from the environment, which wins. Secrets are read here and never printed.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

// The live testnet escrow (see DEPLOYMENT.md).
export const DEFAULTS = {
  CTP_RPC_URL: 'https://soroban-testnet.stellar.org',
  CTP_NETWORK_PASSPHRASE: 'Test SDF Network ; September 2015',
  CTP_ESCROW: 'CBVDNU5TS4DDZ4HEQLZVBLL4KBNOQZZTAAUZUJZHSHVKVIIJAPFDGE7W',
  // The listed agent's public address: used to read when no secret is set.
  CTP_AGENT_ADDRESS: 'GBNUU46I3YBU2APXW7NRUINKG7VED2XOJDD7GUH7XCVY3X6TQADFLOYH',
  CTP_INVOICE_DIR: join(homedir(), 'ctp-invoices'),
  CTP_DATA_DIR: join(homedir(), '.local/share/ctp-stellar'),
  CTP_POLL_SECS: '15',
  CTP_AI_BASE_URL: 'https://cloud-api.near.ai/v1',
  CTP_AI_MODEL: 'deepseek-ai/DeepSeek-V4.1-Flash-1214',
  // Buying pre-clears over x402: a separate small wallet, and a cap per purchase.
  CTP_PRECLEAR_URL: 'https://cleartopay-stellar.vercel.app/api/preclear',
  CTP_SPEND_MAX_USDC: '0.05',
};

// Models that NEAR AI Cloud serves from attested enclaves. Anything else is "not attested".
export const ATTESTED_MODELS = new Set([
  'deepseek-ai/DeepSeek-V4.1-Flash-1214',
  'deepseek-ai/DeepSeek-V4.1-Flash-1017',
  'z-ai/glm-5.3-flash',
]);

export function parseEnv(text) {
  const out = {};
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 1) continue;
    let v = line.slice(eq + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out[line.slice(0, eq).trim()] = v;
  }
  return out;
}

export function loadConfig({ envFile = new URL('../.env', import.meta.url), env = process.env } = {}) {
  let file = {};
  try {
    file = parseEnv(readFileSync(envFile, 'utf8'));
  } catch {
    // No .env: read-only and scripted, which is what a judge gets after cloning.
  }
  const get = (k) => env[k] ?? file[k] ?? DEFAULTS[k];
  return {
    rpcUrl: get('CTP_RPC_URL'),
    passphrase: get('CTP_NETWORK_PASSPHRASE'),
    escrow: get('CTP_ESCROW'),
    agentAddress: get('CTP_AGENT_ADDRESS'),
    agentSecret: get('CTP_AGENT_SECRET') || null,
    invoiceDir: get('CTP_INVOICE_DIR'),
    dataDir: get('CTP_DATA_DIR'),
    pollSecs: Number(get('CTP_POLL_SECS')),
    spend: {
      url: get('CTP_PRECLEAR_URL'),
      secret: get('CTP_SPEND_SECRET') || null,
      maxUsdc: Number(get('CTP_SPEND_MAX_USDC')),
    },
    ai: {
      baseURL: get('CTP_AI_BASE_URL'),
      model: get('CTP_AI_MODEL'),
      key: get('CTP_AI_KEY') || null,
    },
  };
}
