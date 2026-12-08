// Every shipped SKILL.md (#749): frontmatter `name` equals its folder, `description` is a `Use when` line within the Agent Skills
// limit, and the body explains itself with an `## Examples` section.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const LIMIT = 1024;

function skillsIn(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && fs.existsSync(path.join(dir, e.name, 'SKILL.md')))
    .map((e) => ({ folder: e.name, file: path.join(dir, e.name, 'SKILL.md') }));
}

const SKILLS = [...skillsIn(path.join(ROOT, 'skills')), ...skillsIn(path.join(ROOT, '.claude', 'skills'))];

for (const { folder, file } of SKILLS) {
  test(`${path.relative(ROOT, file)} has a valid frontmatter and examples`, () => {
    const text = fs.readFileSync(file, 'utf8');
    const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
    assert.ok(m, 'opens with frontmatter');
    const front = Object.fromEntries(m[1].split(/\r?\n/).map((line) => {
      const i = line.indexOf(':');
      return [line.slice(0, i).trim(), line.slice(i + 1).trim()];
    }).filter(([k]) => k));
    assert.equal(front.name, folder, 'name equals the folder');
    assert.ok(front.description, 'has a description');
    assert.match(front.description, /\bUse when\b/, 'description says when to use it');
    // A plain YAML scalar cannot hold `: ` or open with an indicator; a quoted value can.
    const raw = front.description;
    if (!/^(['"])/.test(raw)) {
      assert.ok(!raw.includes(': '), 'an unquoted description has no colon-space');
      assert.doesNotMatch(raw, /^[\[\]{}&*!|>%@`#?'"-]/, 'an unquoted description does not open with a YAML indicator');
    }
    assert.ok(front.description.length <= LIMIT, `description is ${front.description.length} chars, over ${LIMIT}`);
    // \r?: on a Windows checkout the file can be CRLF, and a plain $ would never match.
    assert.match(text.slice(m[0].length).replaceAll('\r\n', '\n'), /^## Examples$/m, 'body has an ## Examples heading');
  });
}

test('the coordinate skill is retired and release-train is checked', () => {
  assert.ok(!SKILLS.some((s) => s.folder === 'coordinate'), 'no coordinate skill ships');
  assert.ok(SKILLS.some((s) => s.folder === 'release-train'), 'the dev-only release-train skill is covered');
});
