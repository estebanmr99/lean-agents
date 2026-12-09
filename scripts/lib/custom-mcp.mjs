// Optional team MCP servers from .config/lean-agents/custom-mcp.json or --mcp-file (#730).
// Pure: validates the file and returns normalized entries. It never resolves ${VAR} values, so a secret
// stays in the plan as a name and no log or plan line can print it.
import fs from 'node:fs';
import path from 'node:path';
import { parse, parseTree, printParseErrorCode } from 'jsonc-parser';

export const CUSTOM_MCP_FILE = path.join('.config', 'lean-agents', 'custom-mcp.json');
// Names lean-agents owns itself; taking one would collide with a managed entry in every client.
// Same core/mcp.json the doctor reads, so the two lists cannot drift.
export const BUILTIN_MCP_NAMES = Object.keys(JSON.parse(fs.readFileSync(new URL('../../core/mcp.json', import.meta.url), 'utf8')).servers);

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
// 730b writes env keys as flags, TOML keys or config keys: keep them shell-variable shaped.
const ENV_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;
const TOP_KEYS = ['servers', '$schema'];
const fail = (where, msg) => { throw new Error(`custom MCP ${where}: ${msg}`); };

// parse() drops a "__proto__" key on the floor (it sets the prototype, then reads only own keys), so the
// raw tree is checked: a literal "__proto__" anywhere in the file is a mistake worth naming.
function findProto(node, where = '') {
  if (!node || typeof node !== 'object') return null;
  if (node.type === 'property' && node.children?.[0]?.value === '__proto__') return where || 'the file';
  for (const child of node.children ?? []) {
    const at = node.type === 'property' ? `${where}${where ? '.' : ''}${node.children[0].value}` : where;
    const hit = findProto(child, at);
    if (hit) return hit;
  }
  return null;
}

function server(entry, where, seen) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) fail(where, 'each server must be an object');
  const { name, command, args, env, ...rest } = entry;
  if (Object.keys(rest).length) fail(where, `unknown key ${Object.keys(rest)[0]} (only name, command, args, env)`);
  if (typeof name !== 'string' || !NAME.test(name)) fail(where, 'name must match [A-Za-z0-9][A-Za-z0-9._-]*');
  if (BUILTIN_MCP_NAMES.includes(name)) fail(where, `name "${name}" is a built-in lean-agents MCP server; pick another name`);
  if (seen.has(name)) fail(where, `duplicate name "${name}"`);
  seen.add(name);
  if (typeof command !== 'string' || !command.trim()) fail(where, 'command must be a non-empty string');
  const list = args ?? [];
  if (!Array.isArray(list) || list.some((a) => typeof a !== 'string')) fail(where, 'args must be an array of strings');
  const vars = env ?? {};
  if (!vars || typeof vars !== 'object' || Array.isArray(vars)) fail(where, 'env must be an object of string values');
  for (const [k, v] of Object.entries(vars)) {
    if (!ENV_KEY.test(k)) fail(where, `env key "${k}" must match [A-Za-z_][A-Za-z0-9_]*`);
    // A literal would land in a client's config and in `claude mcp add-json` argv, where it is printed and stored in clear.
    // `*=NAME` is Claude's client-side reference; it is still a name, never a value.
    const ref = new RegExp(`^((?:\\*=|\\$\\{)?${k}\\}?)$`);
    if (typeof v !== 'string') fail(where, `env.${k} must be a reference to an environment variable (use "\${${k}}" or "*=${k}")`);
    if (!ref.test(v)) fail(where, `env.${k} must be "\${${k}}", "*=${k}" or "${k}": a literal value would be written in clear (lean-agents passes the name, the client reads the value)`);
  }
  return { name, command, args: list, env: vars };
}

// Missing default file: []. Missing explicit --mcp-file: an error, so a typo in the path is not silent.
export function loadCustomMcp({ home, file } = {}) {
  // file != null: an empty --mcp-file is a mistake, not a request for the default file.
  if (file != null && !String(file).trim()) fail('file', 'the --mcp-file value is empty; pass a path or drop the flag');
  const target = file ? path.resolve(file) : path.join(home, CUSTOM_MCP_FILE);
  let text;
  try {
    text = fs.readFileSync(target, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT' && file == null) return [];
    throw new Error(`custom MCP file ${target}: ${e.code === 'ENOENT' ? 'not found' : e.message}`);
  }
  // jsonc-parser recovers from bad input; a recoverable error here means the file is not what the user meant to write.
  const errors = [];
  const raw = parse(text, errors, { allowTrailingComma: true, disallowComments: false });
  if (errors.length) fail(target, `not valid JSON: ${printParseErrorCode(errors[0].error)} at offset ${errors[0].offset}`);
  const at = findProto(parseTree(text, [], { allowTrailingComma: true, disallowComments: false }));
  if (at) fail(target, `a "__proto__" key is not allowed (at ${at})`);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail(target, 'the file must be an object with a "servers" array');
  const top = Object.keys(raw).find((k) => !TOP_KEYS.includes(k));
  if (top) fail(target, `unknown top-level key ${top} (only servers, or $schema)`);
  if (!Array.isArray(raw.servers)) fail(target, 'the file needs a "servers" array');
  const seen = new Set();
  return raw.servers.map((entry, i) => server(entry, `${target} servers[${i}]`, seen));
}

// For plans and JSON output: env values become "<set>" so a secret never reaches a log.
export function redactCustomMcp(servers = []) {
  return servers.map((s) => ({ name: s.name, command: s.command, args: s.args, env: Object.fromEntries(Object.keys(s.env).map((k) => [k, '<set>'])) }));
}

// A server whose args, command or env names carry the same references, with `${VAR}` rewritten by `ref` (the client's own
// env-ref syntax), so one team file reaches every client: `${env:VAR}` (VS Code) or `{env:VAR}` (OpenCode 2).
export function envRefs(server, ref) {
  const map = (s) => s.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, name) => ref(name));
  return {
    ...server,
    command: map(server.command),
    args: server.args.map(map),
    env: Object.fromEntries(Object.entries(server.env).map(([k, v]) => [k, map(v)])),
  };
}
