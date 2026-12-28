// #874: lean-team, lean-update, setup-doctor and clean-slate keep descriptions concise (<= 200 chars),
// free of first/second-person pronouns and vague placeholders, and include metadata (author, tags).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const SKILLS = ['lean-team', 'lean-update', 'setup-doctor', 'clean-slate'];
const MAX_DESC = 200;

function readFrontmatter(skill) {
  const file = path.join(ROOT, 'skills', skill, 'SKILL.md');
  const text = fs.readFileSync(file, 'utf8');
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
  assert.ok(m, `${skill}: opens with YAML frontmatter`);
  return m[1].replaceAll('\r\n', '\n');
}

for (const skill of SKILLS) {
  test(`skills/${skill}/SKILL.md meets #874 description and metadata rules`, () => {
    const fm = readFrontmatter(skill);
    const descMatch = fm.match(/^description: (.+)$/m);
    assert.ok(descMatch, `${skill}: has a description line`);
    const desc = descMatch[1].trim();
    assert.match(desc, /\bUse when\b/, `${skill}: description keeps "Use when" trigger`);
    assert.ok(desc.length <= MAX_DESC, `${skill}: description is ${desc.length} chars (max ${MAX_DESC})`);
    assert.doesNotMatch(desc, /\b(I|me|my|mine|we|us|our|ours|you|your|yours)\b/i, `${skill}: description avoids first/second-person pronouns`);
    assert.doesNotMatch(desc, /\b(something|anything|stuff|things)\b/i, `${skill}: description avoids vague placeholder words`);

    if (skill === 'setup-doctor') {
      assert.ok(desc.includes('a tool stopped loading'), 'setup-doctor names the concrete failure trigger');
    }
    if (skill === 'lean-update') {
      assert.ok(desc.includes('update lean-agents tools'), 'lean-update keeps reworded trigger quote');
    }

    const metaMatch = fm.match(/^metadata:\n((?:  [^\n]*\n?)+)/m);
    assert.ok(metaMatch, `${skill}: has a metadata block`);
    const meta = metaMatch[1];
    assert.match(meta, /^  author: lean-agents$/m, `${skill}: metadata.author is lean-agents`);
    const tagsMatch = meta.match(/^  tags:\n((?:    - [a-z0-9]+(?:-[a-z0-9]+)*\n?)+)/m);
    assert.ok(tagsMatch, `${skill}: metadata.tags has at least one lowercase kebab-case tag`);
  });
}

test('skills/clean-slate/SKILL.md covers failed steps, declined gates, partial removal, and backup location', () => {
  const text = fs.readFileSync(path.join(ROOT, 'skills', 'clean-slate', 'SKILL.md'), 'utf8').replaceAll('\r\n', '\n');
  const body = text.replace(/^---\n[\s\S]*?\n---\n/, '');
  assert.match(body, /^## Error handling$/m, 'body has an ## Error handling section');
  const section = body.slice(body.indexOf('## Error handling'));
  assert.match(section, /declin/i, 'explains what to do when a gate is declined');
  assert.match(section, /fail/i, 'explains what to do when a removal step fails');
  assert.match(section, /partial/i, 'explains what to do on partial removal');
  assert.ok(section.includes('~/.config/lean-agents/state.json'), 'names state.json where failed undo records remain'); // literal-tilde: checks markdown prose
  assert.ok(section.includes('~/.config/lean-agents/backups/'), 'names POSIX backup path'); // literal-tilde: checks markdown prose
  assert.ok(section.includes('%USERPROFILE%\\.config\\lean-agents\\backups\\'), 'names Windows backup path');
});
