// Optional team MCP servers and custom skills from <config>/lean-agents/custom.json or --custom-file (#730, #816).
// Pure: validates the file and returns normalized entries. It never resolves ${VAR} values, so a secret
// stays in the plan as a name and no log or plan line can print it.
import fs from 'node:fs';
import path from 'node:path';
import { parse, parseTree, printParseErrorCode } from 'jsonc-parser';
import { configHome } from './system.mjs';
import { SKILLS_AGENT } from './lean-team.mjs';
import { skillsCli } from './pins.mjs';
import { RETIRED_MCP } from './remove-edits.mjs';

export const customMcpFile = (home) => path.join(configHome(home), 'lean-agents', 'custom.json');
// Names lean-agents owns itself; taking one would collide with a managed entry in every client.
// Same core/mcp.json the doctor reads, so the two lists cannot drift. #923: the retired Playwright names stay taken: --update
// and --uninstall still treat an entry under them as one an earlier release wrote.
export const BUILTIN_MCP_NAMES = [...Object.keys(JSON.parse(fs.readFileSync(new URL('../../core/mcp.json', import.meta.url), 'utf8')).servers), ...RETIRED_MCP];
// The skills lean-agents installs itself (grep `--skill` in scripts/lib); a custom skill under one of these would be
// removed by its own undo. lean-update and setup-doctor ship in every install, lean-team with its tool, caveman and
// i-have-adhd with tools, and terminals.mjs lays down the Orca ones.
export const BUILTIN_SKILL_NAMES = ['lean-team', 'lean-update', 'setup-doctor', 'clean-slate', 'caveman', 'caveman-compress', 'caveman-stats', 'ultracave', 'megacave', 'i-have-adhd', 'orca-cli', 'orchestration', 'orca-computer-use'];

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
// `skills add` ignores a trailing @tag but honors #ref (scripts/lib/pins.mjs), so a custom skill must name one.
const SKILL_SOURCE = /^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9._-]+#[A-Za-z0-9._/-]+$/;
// A segment that git or the Skills CLI would read as a path or a flag, not a GitHub repo or ref.
const badRepo = (repo) => repo === '.' || repo === '..' || repo.startsWith('-');
const badRef = (ref) => ref.startsWith('-') || ref.startsWith('/') || ref.endsWith('/') || ref.includes('..') || ref.includes('//');
// 730b writes env keys as flags, TOML keys or config keys: keep them shell-variable shaped.
const ENV_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;
const TOP_KEYS = ['servers', 'skills', '$schema'];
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
    // NAME is the variable in the user's environment and may differ from the key (`TOKEN: "${CONFLUENCE_TOKEN}"`).
    if (typeof v !== 'string' || !/^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/.test(v)) {
      fail(where, `env.${k} must be an environment variable reference like "\${${k}}": a literal value would be written in clear (lean-agents passes the name, the client reads the value)`);
    }
  }
  return { name, command, args: list, env: vars };
}

function skill(entry, where, seen) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) fail(where, 'each skill must be an object');
  const { source, skill: name, ...rest } = entry;
  if (Object.keys(rest).length) fail(where, `unknown key ${Object.keys(rest)[0]} (only source, skill)`);
  if (typeof name !== 'string' || !NAME.test(name)) fail(where, 'skill must match [A-Za-z0-9][A-Za-z0-9._-]*');
  // Lowercase: macOS and Windows filesystems ignore case, so `Lean-Team` lands on lean-team's folder and `A`/`a` are one name.
  const key = name.toLowerCase();
  if (BUILTIN_SKILL_NAMES.some((b) => b.toLowerCase() === key)) fail(where, `skill "${name}" is a built-in lean-agents skill; pick another name`);
  if (seen.has(key)) fail(where, `duplicate skill "${name}"`);
  seen.add(key);
  // owner/repo#ref only: the Skills CLI takes a GitHub owner/repo, and #ref pins what it fetches.
  const at = typeof source === 'string' ? source.lastIndexOf('#') : -1;
  const repo = at > 0 ? source.slice(0, at) : '';
  const ref = at > 0 ? source.slice(at + 1) : '';
  if (repo && badRepo(repo.split('/').at(-1))) fail(where, `source repo "${repo}" must be a GitHub owner/repo, not a path or a flag`);
  if (ref && badRef(ref)) fail(where, `source ref "${ref}" must be a branch, tag or commit, not a path or a flag`);
  if (typeof source !== 'string' || !SKILL_SOURCE.test(source)) fail(where, 'source must be owner/repo#ref, like "acme/skills#v1.2.0" (a ref is required: `skills add` ignores @tag)');
  return { source, skill: name };
}

// Custom skills (#816): one Skills CLI step per selected agent, shaped like leanTeamCommands in lean-team.mjs.
// `customSkill` marks the record for --remove-tools (never a tool) and --doctor. `agent` is the lean-agents ID every other
// per-agent record uses, which --remove-agents matches on; the Skills CLI name lives in the desc, run and undo.
export function customSkillCommands(agents, skills = []) {
  return [...new Set(agents)].filter((a) => SKILLS_AGENT[a]).flatMap((a) => skills.map((s) => ({
    customSkill: s.skill,
    agent: a,
    optional: true,
    desc: `custom skill ${s.skill} for ${SKILLS_AGENT[a]} (${s.source})`,
    run: [['npx', '-y', skillsCli(), 'add', s.source, '--skill', s.skill, '-a', SKILLS_AGENT[a], '-g', '-y']],
    filesOnly: true,
    // Per agent: `remove -g` without -a keeps the folder another agent may share, and --remove-agents must undo one.
    undo: [['npx', '-y', skillsCli(), 'remove', s.skill, '-a', SKILLS_AGENT[a], '-g', '-y']],
  })));
}

// Missing default file: []. Missing explicit --custom-file: an error, so a typo in the path is not silent.
// Returns { servers, skills }; both arrays are optional, but a key that is there must be its array.
export function loadCustomMcp({ home, file } = {}) {
  // file != null: an empty --custom-file is a mistake, not a request for the default file.
  if (file != null && !String(file).trim()) fail('file', 'the --custom-file value is empty; pass a path or drop the flag');
  const target = file ? path.resolve(file) : customMcpFile(home);
  let text;
  try {
    text = fs.readFileSync(target, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT' && file == null) return { servers: [], skills: [] };
    throw new Error(`custom MCP file ${target}: ${e.code === 'ENOENT' ? 'not found' : e.message}`);
  }
  // jsonc-parser recovers from bad input; a recoverable error here means the file is not what the user meant to write.
  const errors = [];
  const raw = parse(text, errors, { allowTrailingComma: true, disallowComments: false });
  if (errors.length) fail(target, `not valid JSON: ${printParseErrorCode(errors[0].error)} at offset ${errors[0].offset}`);
  const at = findProto(parseTree(text, [], { allowTrailingComma: true, disallowComments: false }));
  if (at) fail(target, `a "__proto__" key is not allowed (at ${at})`);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail(target, 'the file must be an object with a "servers" array and/or a "skills" array');
  const top = Object.keys(raw).find((k) => !TOP_KEYS.includes(k));
  if (top) fail(target, `unknown top-level key ${top} (only servers, skills, or $schema)`);
  if (!('servers' in raw) && !('skills' in raw)) fail(target, 'the file needs a "servers" array, a "skills" array, or both');
  if ('servers' in raw && !Array.isArray(raw.servers)) fail(target, 'the file needs a "servers" array');
  const seen = new Set();
  const servers = (raw.servers ?? []).map((entry, i) => server(entry, `${target} servers[${i}]`, seen));
  if ('skills' in raw && !Array.isArray(raw.skills)) fail(target, '"skills" must be an array');
  const seenSkills = new Set();
  const skills = (raw.skills ?? []).map((entry, i) => skill(entry, `${target} skills[${i}]`, seenSkills));
  return { servers, skills };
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
