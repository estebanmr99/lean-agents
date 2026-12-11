// #839: rtk and context-mode are lean-owned. A pinned install records its undo, so --uninstall (and --remove-tools) take
// back only a copy lean-agents installed. gh, git, uv, bun and the tool Node are installed if missing and never removed.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CURL_RETRY } from './retry.mjs';
import { PINS } from './pins.mjs';

const VERIFY = fileURLToPath(new URL('./verify-sha256.mjs', import.meta.url));
export const UNOWNED_NOTE = 'gh, git, uv, bun and the tool Node are installed only if missing and never removed: their version is not enforced';

// The rtk release archive for this platform and arch (asset name, and the key into the pin's sha256 map), or null.
export function rtkArchive(platform, arch, pin = PINS.rtk) {
  const os = platform === 'win32' ? 'windows-msvc' : platform === 'darwin' ? 'apple-darwin' : null;
  const key = os && `${platform === 'win32' ? 'windows' : 'darwin'}-${arch}`;
  return key && pin.sha256?.[key] ? { key, asset: `rtk-${arch === 'arm64' ? 'aarch64' : 'x86_64'}-${os}` } : null;
}

// True only while this state, written by lean-agents that records owners, says lean installed that exact file.
// #839: an install record carries its undo and the path it created; a setup step (`rtk init`) carries its undo and no path,
// so it always undoes and only the install record waits for state.json to still claim that path.
export const ownsBin = (state, bin) => Boolean(bin) && Number(String(state?.version ?? '0').split('.')[0]) >= 3
  && (state.commands ?? []).some((c) => c.tool === 'rtk' && c.owner === 'lean' && c.ok !== false && c.bin === bin);

// What installing one owned tool plans: `install`/`update rtk <pin>` with a run and its undo, or (already on PATH, not lean's)
// a note with no run. `installed` is the copy on PATH or null. `owned` reads as `update` (an earlier pin is behind): the
// caller installs it only when that copy is lean-agents' own (--update).
export function ownedToolStep(tool, { home, platform = process.platform, arch = process.arch, pin = PINS[tool], installed = null, owned = false }) {
  const next = `${owned ? 'update' : 'install'} ${tool} ${pin.version}`;
  if (installed) return { tool, desc: `${tool} ${installed} is yours: left in place, lean-agents does not own it`, owner: 'user' };
  if (tool !== 'rtk') return null;
  const a = rtkArchive(platform, arch, pin);
  if (!a) return { tool, desc: `rtk ${pin.version} has no pinned ${platform} ${arch} archive or SHA256: install it from https://github.com/rtk-ai/rtk#installation`, owner: 'none', manual: true };
  const share = path.join(home, '.local', 'share', 'lean-agents');
  const stash = path.join(share, `rtk-${pin.version}.${platform === 'win32' ? 'zip' : 'tar.gz'}`);
  const dir = path.join(home, '.local', 'bin');
  const exe = platform === 'win32' ? 'rtk.exe' : 'rtk';
  const target = path.join(dir, exe);
  const unpack = path.join(share, 'rtk-unpack');
  const url = `https://github.com/${pin.source}/releases/download/${pin.version}/${a.asset}`;
  // Refuse to write over any file, so the undo only ever removes what this step put there. The stash keeps the verified
  // archive (the share folder may already hold a lean-agents file the undo of another action keeps).
  const run = `set -euo pipefail; [ ! -e "${target}" ] || { echo "${target} already exists: left unchanged" >&2; exit 1; }; mkdir -p "${dir}" "${share}"; curl -fsSL ${CURL_RETRY.join(' ')} -o "${stash}" '${url}'; node "${VERIFY}" "${stash}" '${pin.sha256[a.key]}'; rm -rf "${unpack}"; mkdir -p "${unpack}"; ${platform === 'win32' ? 'unzip -qo' : 'tar -xzf'} "${stash}" -C "${unpack}" ${exe}; mv -f "${path.join(unpack, exe)}" "${target}"; chmod +x "${target}" 2>/dev/null || true; rm -rf "${unpack}"`;
  // The archive is kept for the undo: lean-agents owns exactly the tree that unpacks from the pinned archive, so a copy
  // replaced, upgraded (rtk upgrade) or put there since is not that tree and stays. No network in --uninstall.
  const unpackAt = (into) => `rm -rf "${into}"; mkdir -p "${into}"; ${platform === 'win32' ? 'unzip -qo' : 'tar -xzf'} "${stash}" -C "${into}" ${exe}`;
  const undo = `set -euo pipefail; if [ -f "${target}" ] && [ -f "${stash}" ]; then ${unpackAt(unpack)}; if cmp -s "${path.join(unpack, exe)}" "${target}"; then rm -f "${target}"; fi; fi; rm -rf "${unpack}" "${stash}"; rmdir "${dir}" 2>/dev/null || true`;
  return { tool, owner: 'lean', desc: next, bin: target, run: [['bash', '-c', run]], undo: [['bash', '-c', undo]] };
}
