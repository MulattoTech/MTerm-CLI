// SPDX-License-Identifier: MIT
// AI-Change: 2027-01-02-pack-git-lock (Anthropic / Claude; self-reported)
// A checkout can name programs for git to run. This keeps every git that a pack or the gateway starts from running them.
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

export class GitRefused extends Error {}
const refused = () => new GitRefused('This checkout has git settings the packs will not work with.');
export const network = (folder) => /^[\\/]{2}/.test(folder);

// Passed in the environment, these reach every git that is started, submodules included, and outrank the checkout.
const LOCKED = [
  ['safe.bareRepository', 'explicit'], // A committed folder that looks like a repository is not one.
  ['core.fsmonitor', 'false'],
  ['core.hooksPath', '/dev/null'],
  ['diff.autoRefreshIndex', 'false'], // A lookup does not write the index.
  ['diff.ignoreSubmodules', 'all'], // Nor does it start git inside submodules, which have settings of their own.
  ['protocol.allow', 'never'],
  ['core.unsetenvvars', ''], // Git for Windows would otherwise drop these settings for the programs it starts.
];
export function gitEnvironment(filters = []) {
  const env = {
    ...process.env,
    GIT_NO_LAZY_FETCH: '1',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_TERMINAL_PROMPT: '0',
    GH_PROMPT_DISABLED: '1',
  };
  const settings = [
    ...LOCKED,
    ...filters.flatMap((name) => [
      [`filter.${name}.clean`, ''],
      [`filter.${name}.smudge`, ''],
      [`filter.${name}.process`, ''],
      [`filter.${name}.required`, 'false'],
    ]),
  ];
  settings.forEach(([key, value], i) => {
    env['GIT_CONFIG_KEY_' + i] = key;
    env['GIT_CONFIG_VALUE_' + i] = value;
  });
  env.GIT_CONFIG_COUNT = String(settings.length);
  return env;
}

// The answer is decoded once and strictly: a name read wrongly would be overridden wrongly.
export const lockedGit = (args) =>
  new Promise((resolve, reject) => {
    const options = { timeout: 10000, windowsHide: true, encoding: 'buffer', env: gitEnvironment() };
    execFile('git', args, options, (error, stdout) => {
      if (error) return reject(error);
      try {
        resolve(new TextDecoder('utf-8', { fatal: true }).decode(stdout));
      } catch {
        reject(refused());
      }
    });
  });

// Any git command opens an included file, and opening a network path offers the user's sign-in to that host. So the
// checkout's own settings are read alone first, without following anything.
export async function refuseNetworkIncludes(folder) {
  let at = folder;
  while (!(await fs.stat(path.join(at, '.git')).catch(() => null))) {
    if (path.dirname(at) === at) return;
    at = path.dirname(at);
  }
  let directory = path.join(at, '.git');
  const pointer = await fs.readFile(directory, 'utf8').catch(() => null);
  if (pointer !== null) directory = path.resolve(at, pointer.replace(/^gitdir:\s*/, '').trim());
  if (network(directory)) throw refused();
  const common = await fs.readFile(path.join(directory, 'commondir'), 'utf8').catch(() => null);
  const shared = common === null ? directory : path.resolve(directory, common.trim());
  if (network(shared)) throw refused();
  for (const file of [path.join(shared, 'config'), path.join(directory, 'config.worktree')]) {
    if (!(await fs.stat(file).catch(() => null))) continue;
    const entries = (await lockedGit(['config', '--file', file, '--no-includes', '-z', '--list'])).split('\0');
    for (const entry of entries) {
      const [key, ...value] = entry.split('\n');
      if (/^include(if)?\..*path$/i.test(key) && network(value.join('\n'))) throw refused();
    }
  }
}

/**
 * Locks this process's environment for the checkout, so every git it starts afterwards inherits the lock.
 * Call it before the first git command on a folder.
 */
export async function lockCheckout(dir) {
  await refuseNetworkIncludes(dir);
  Object.assign(process.env, gitEnvironment());
  const top = (await lockedGit(['-C', dir, 'rev-parse', '--show-toplevel'])).trim();
  // Reading the settings starts nothing. A filter is a program git runs on a file's content, so each is blanked.
  const fields = (await lockedGit(['-C', top, 'config', '--show-scope', '--name-only', '-z', '--list'])).split('\0');
  const keys = [];
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const [scope, key] = [fields[i], fields[i + 1]];
    // A hook named in the checkout's settings cannot be switched off like a hook file.
    if (!['system', 'global', 'command'].includes(scope) && key.startsWith('hook.')) throw refused();
    if (key.startsWith('filter.')) keys.push(key);
  }
  const filters = [...new Set(keys.map((k) => k.slice('filter.'.length, k.lastIndexOf('.'))))];
  Object.assign(process.env, gitEnvironment(filters));
  return path.resolve(top);
}
