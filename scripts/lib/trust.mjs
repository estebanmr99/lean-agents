// Per-CLI and per-IDE-extension-service proxy/CA trust rows for --doctor (#565).
// Never prints env or setting values — only set / not set / file exists / file missing and redacted failure classes.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parse } from 'jsonc-parser';
import { hasProxy } from './network.mjs';

const MODEL_LIST_NOTE = 'model listing is not an inference check';

const PROXY_AUTH_RE = /\b407\b|proxy authentication required|proxy-authenticate|ERR_PROXY_AUTH|proxy authentication failed/i;
const TLS_RE = /UNABLE_TO_VERIFY_LEAF_SIGNATURE|SELF_SIGNED_CERT_IN_CHAIN|DEPTH_ZERO_SELF_SIGNED_CERT|UNABLE_TO_GET_ISSUER_CERT(?:_LOCALLY)?|CERT_HAS_EXPIRED|ERR_TLS_|ERR_CERT_|x509:|certificate verify failed|self[- ]signed certificate|unable to verify the first certificate|unable to get local issuer certificate|SSL certificate problem|TLS handshake/i;
const DNS_RE = /\b(?:ENOTFOUND|EAI_AGAIN|EAI_NONAME|EAI_FAIL)\b|getaddrinfo|could not resolve host|no such host|dns lookup failed|name or service not known/i;
const HTTP_STATUS_RE = /(?:\bHTTP(?:\/(?:1\.[01]|2(?:\.0)?))?\s+|\bstatus(?:\s+code)?[:\s]+|\breturned\s+)([45]\d{2})\b|\b([45]\d{2})\s+(?:Bad Request|Unauthorized|Forbidden|Not Found|Too Many Requests|Internal Server Error|Bad Gateway|Service Unavailable|Gateway Timeout)\b/i;

// Map raw probe stderr/stdout to a redacted failure class only (never echoes hosts, URLs, paths, or credentials).
export function classifyProbeFailure(out) {
  if (!out || typeof out !== 'string') return null;
  if (PROXY_AUTH_RE.test(out)) return 'proxy auth';
  if (TLS_RE.test(out)) return 'TLS';
  if (DNS_RE.test(out)) return 'DNS';
  const m = HTTP_STATUS_RE.exec(out);
  if (m) return `HTTP status ${m[1] ?? m[2]}`;
  return null;
}

function fileState(value, fsx) {
  if (Array.isArray(value)) {
    const items = value.filter((v) => typeof v === 'string' && v.trim());
    if (!items.length) return { state: 'not set', missing: false };
    const allExist = items.every((p) => { try { return fsx.existsSync(p); } catch { return false; } });
    return { state: allExist ? 'set (file exists)' : 'set (file missing)', missing: !allExist };
  }
  if (typeof value !== 'string' || !value.trim()) return { state: 'not set', missing: false };
  let exists = false;
  try { exists = fsx.existsSync(value); } catch { exists = false; }
  return { state: exists ? 'set (file exists)' : 'set (file missing)', missing: !exists };
}

// Read at import, before isolate() points HOME and USERPROFILE at --home: os.homedir() at call time would be the temp home.
const REAL_HOME = os.homedir();

// %APPDATA% is only used for the real home (captured at import) or a directory inside it, so --home never writes outside the temp dir.
export function winAppData({ home, env }) {
  if (env.APPDATA) {
    const resolvedHome = path.resolve(home);
    const resolvedAppData = path.resolve(env.APPDATA);
    if (home === REAL_HOME || resolvedAppData === resolvedHome || resolvedAppData.startsWith(resolvedHome + path.sep)) {
      return env.APPDATA;
    }
  }
  return path.join(home, 'AppData', 'Roaming');
}

function editorSettingsPaths({ home, platform, env, editions }) {
  const baseFor = (edition) => {
    if (platform === 'darwin') return path.join(home, 'Library', 'Application Support', edition, 'User', 'settings.json');
    if (platform === 'win32') return path.join(winAppData({ home, env }), edition, 'User', 'settings.json');
    const cfg = env.XDG_CONFIG_HOME && path.isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : path.join(home, '.config');
    return path.join(cfg, edition, 'User', 'settings.json');
  };
  return editions.map(baseFor);
}

function readEditorSettings({ home, platform, env, fsx, editions, keys }) {
  const merged = {};
  for (const file of editorSettingsPaths({ home, platform, env, editions })) {
    try {
      if (!fsx.existsSync(file)) continue;
      const data = parse(fsx.readFileSync(file, 'utf8'), [], { allowTrailingComma: true });
      if (data && typeof data === 'object' && !Array.isArray(data)) {
        for (const key of keys) {
          if (merged[key] === undefined && data[key] !== undefined) merged[key] = data[key];
        }
      }
    } catch { /* unreadable settings.json */ }
  }
  return merged;
}

function probeCliId(argv) {
  const bin = path.basename(String(argv?.[0] ?? '')).toLowerCase().replace(/\.(exe|cmd|bat)$/, '');
  if (bin === 'claude') return 'claude';
  if (bin === 'opencode' || bin === 'opencode2') return 'opencode-v2';
  if (bin === 'agy') return 'antigravity';
  if (bin === 'cursor-agent') return 'cursor';
  return null;
}

function probeFailuresByCli(probes) {
  const out = {};
  for (const p of probes ?? []) {
    if (!p?.result || p.result.ok) continue;
    const cli = probeCliId(p.argv);
    if (!cli || out[cli]) continue;
    const cls = classifyProbeFailure(p.result.out);
    if (cls) out[cli] = cls;
  }
  return out;
}

export function trustRows({ home, env = process.env, platform = process.platform, fsx = fs, probes = [] }) {
  const extraCa = fileState(env.NODE_EXTRA_CA_CERTS, fsx);
  const sslCert = fileState(env.SSL_CERT_FILE, fsx);
  const useSysCa = env.NODE_USE_SYSTEM_CA ? 'set' : 'not set';
  const proxyEnv = hasProxy(env) ? 'set' : 'not set';
  const failures = probeFailuresByCli(probes);
  const agySettings = readEditorSettings({
    home,
    platform,
    env,
    fsx,
    editions: ['Antigravity', 'Code', 'Code - Insiders'],
    keys: ['antigravity.caCertificates', 'http.proxy'],
  });
  const vs = readEditorSettings({
    home,
    platform,
    env,
    fsx,
    editions: ['Code', 'Code - Insiders'],
    keys: ['http.systemCertificates', 'http.proxy'],
  });
  const agyPem = fileState(agySettings['antigravity.caCertificates'], fsx);
  const agyProxy = typeof agySettings['http.proxy'] === 'string' && agySettings['http.proxy'].trim() ? 'set' : 'not set';
  const vsProxy = typeof vs['http.proxy'] === 'string' && vs['http.proxy'].trim() ? 'set' : 'not set';
  const vsSysCert = typeof vs['http.systemCertificates'] === 'boolean' ? 'set' : 'not set';

  const cliRow = (id, label, { withSysCa = true, note = MODEL_LIST_NOTE } = {}) => {
    const fail = failures[id];
    const caParts = [
      `NODE_EXTRA_CA_CERTS=${extraCa.state}`,
      `SSL_CERT_FILE=${sslCert.state}`,
      ...(withSysCa ? [`NODE_USE_SYSTEM_CA=${useSysCa}`] : []),
    ];
    const failPart = fail ? `; last probe failed: ${fail}` : '';
    const status = fail || extraCa.missing || sslCert.missing ? 'note' : 'ok';
    return {
      item: `network trust (${label})`,
      status,
      detail: `trust: env CA (${caParts.join(', ')}); proxy env=${proxyEnv}${failPart}; ${note}`,
    };
  };

  return [
    cliRow('claude', 'claude CLI'),
    cliRow('opencode-v2', 'opencode-v2 CLI', { withSysCa: false }),
    cliRow('antigravity', 'antigravity CLI', { note: 'model listing (e.g. agy models) is not an inference check' }),
    cliRow('cursor', 'cursor CLI'),
    {
      item: 'network trust (antigravity extension)',
      status: agyPem.missing ? 'note' : 'ok',
      detail: `trust: PEM setting (antigravity.caCertificates=${agyPem.state}); http.proxy=${agyProxy}; ${MODEL_LIST_NOTE}`,
    },
    {
      item: 'network trust (antigravity background server)',
      status: 'ok',
      detail: `trust: system (reported by the vendor: uses system trust, not the extension PEM setting; lean-agents does not verify this); proxy env=${proxyEnv}; ${MODEL_LIST_NOTE}`,
    },
    {
      item: 'network trust (vscode-copilot extension)',
      status: extraCa.missing ? 'note' : 'ok',
      detail: `trust: system + env CA (http.systemCertificates=${vsSysCert}, NODE_EXTRA_CA_CERTS=${extraCa.state}); http.proxy=${vsProxy}; ${MODEL_LIST_NOTE}`,
    },
  ];
}
