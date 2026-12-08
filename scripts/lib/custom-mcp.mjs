// Optional team MCP servers from .config/lean-agents/custom-mcp.json or --mcp-file (#730).
// Pure: validates the file and returns normalized entries. It never resolves ${VAR} values, so a secret
// stays in the plan as a name and no log or plan line can print it.
import fs from 'node:fs';
import path from 'node:path';
import { parse } from 'jsonc-parser';

export const CUSTOM_MCP_FILE = path.join('.config', 'lean-agents', 'custom-mcp.json');
// Names lean-agents owns itself; taking one would collide with a managed entry in every client.
export const BUILTIN_MCP_NAMES = ['serena', 'playwright', 'playwright-extension', 'context-mode'];

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const fail = (where, msg) => { throw new Error(`custom MCP ${where}: ${msg}`); };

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
  for (const [k, v] of Object.entries(vars)) if (typeof v !== 'string') fail(where, `env.${k} must be a string (use "\${VAR}" for a secret)`);
  return { name, command, args: list, env: vars };
}

// Missing default file: []. Missing explicit --mcp-file: an error, so a typo in the path is not silent.
export function loadCustomMcp({ home, file } = {}) {
  const target = file ? path.resolve(file) : path.join(home, CUSTOM_MCP_FILE);
  let text;
  try {
    text = fs.readFileSync(target, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT' && !file) return [];
    throw new Error(`custom MCP file ${target}: ${e.code === 'ENOENT' ? 'not found' : e.message}`);
  }
  const raw = parse(text, [], { allowTrailingComma: true, disallowComments: false });
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail(target, 'the file must be an object with a "servers" array');
  if (!Array.isArray(raw.servers)) fail(target, 'the file needs a "servers" array');
  const seen = new Set();
  return raw.servers.map((entry, i) => server(entry, `${target} servers[${i}]`, seen));
}

// For plans and JSON output: env values become "<set>" so a secret never reaches a log.
export function redactCustomMcp(servers = []) {
  return servers.map((s) => ({ name: s.name, command: s.command, args: s.args, env: Object.fromEntries(Object.keys(s.env).map((k) => [k, '<set>'])) }));
}
