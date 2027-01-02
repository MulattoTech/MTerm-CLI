// SPDX-License-Identifier: MIT
// Project workspaces with notes and handoffs, kept as plain files in a folder the owner picks.
// Shared by the CLI and the gateway (packs/sync-gateway.mjs copies it), so it uses Node alone and starts no process.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const NAME = /^[a-z0-9][a-z0-9-]{0,47}$/;
const KINDS = ['decision', 'finding', 'todo', 'done', 'note'];
const MAX_FILE = 4 * 1024 * 1024;
const BRIEF = 6000;
const SECRET =
  /(sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY|\bBearer\s+[A-Za-z0-9._-]{20,}|\b(password|passwd|api[_-]?key|secret|token)\s*[=:]\s*\S{8,})/i;

export class WorkspaceRefused extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}
const refuse = (code, message) => {
  throw new WorkspaceRefused(code, message);
};
const text = (value, field, max) => {
  if (typeof value !== 'string' || !value.trim() || value.length > max)
    refuse('INVALID_ARGUMENT', `${field} needs 1 to ${max} characters.`);
  if (SECRET.test(value)) refuse('SECRET_REFUSED', `${field} looks like it holds a password or key; leave it out.`);
  return value.trim();
};
const inside = (root, target) => {
  const rel = path.relative(root, target);
  return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep);
};

/** The branch and commit of a checkout, read from its files so that no git program runs. */
async function gitState(folder, allowed) {
  // Every file is checked where it really lies before it is opened: inside a root, never on a network share.
  const read = async (file) => {
    if (/^[\\/]{2}/.test(file) || !allowed.some((root) => inside(root, file))) return null;
    const real = await fs.realpath(file).catch(() => null);
    if (!real || !allowed.some((root) => inside(root, real))) return null;
    const stat = await fs.stat(real).catch(() => null);
    return stat?.isFile() && stat.size <= 1_000_000 ? fs.readFile(real, 'utf8').catch(() => null) : null;
  };
  let dir = path.join(folder, '.git');
  const pointer = await read(dir);
  if (pointer?.startsWith('gitdir:')) dir = path.resolve(folder, pointer.slice(7).trim());
  const head = (await read(path.join(dir, 'HEAD')))?.trim();
  if (!head) return null;
  // Only a commit hash and a plain branch name are ever shown.
  const hash = (value) => (/^[0-9a-f]{40,64}$/.test(value ?? '') ? value.slice(0, 12) : null);
  if (!head.startsWith('ref: ')) return hash(head) && { branch: null, commit: hash(head) };
  const ref = head.slice(5);
  if (!/^refs\/heads\/[A-Za-z0-9._\/-]{1,200}$/.test(ref) || ref.includes('..')) return null;
  const shared = (await read(path.join(dir, 'commondir')))?.trim();
  const common = shared ? path.resolve(dir, shared) : dir;
  const commit =
    (await read(path.join(common, ref)))?.trim() ??
    (await read(path.join(common, 'packed-refs')))
      ?.split('\n')
      .find((line) => line.endsWith(' ' + ref))
      ?.split(' ')[0];
  return { branch: ref.slice('refs/heads/'.length), commit: hash(commit) };
}

export async function createWorkspaces({ dir, roots, allowWrite = false, now = () => new Date() }) {
  if (!path.isAbsolute(dir)) refuse('INVALID_ARGUMENT', 'The memory folder must be an absolute path.');
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  const home = await fs.realpath(dir);
  const allowed = await Promise.all(roots.map((root) => fs.realpath(root)));

  /** Walks down from a root one name at a time, so a link is seen before anything follows it. */
  async function noLinks(target) {
    const root = allowed.find((r) => inside(r, target));
    if (!root) refuse('OUTSIDE_ROOT', 'That folder is outside the allowed folders.');
    let at = root;
    for (const part of path.relative(root, target).split(path.sep).filter(Boolean)) {
      at = path.join(at, part);
      const stat = await fs.lstat(at).catch(() => null);
      if (!stat) break;
      if (stat.isSymbolicLink()) refuse('LINK_REFUSED', 'A project path may not go through a link.');
    }
    return target;
  }
  const folderOf = (name) => {
    if (typeof name !== 'string' || !NAME.test(name))
      refuse('INVALID_ARGUMENT', 'A workspace name is 1 to 48 lowercase letters, digits or dashes.');
    return path.join(home, name);
  };
  // Nothing in the memory folder may be a link that leads somewhere else.
  async function plain(target) {
    const stat = await fs.lstat(target).catch(() => null);
    if (stat?.isSymbolicLink() || (stat?.isFile() && stat.nlink > 1))
      refuse('LINK_REFUSED', 'The memory folder holds a link; remove it.');
    return target;
  }
  const memory = async (name, file) => plain(path.join(await plain(folderOf(name)), file));
  /** The saved workspace, whose project must still lie inside the roots. */
  async function record(name) {
    const raw = await fs.readFile(await memory(name, 'workspace.json'), 'utf8').catch(() => null);
    if (raw === null) refuse('NO_WORKSPACE', `No workspace called ${name}. Open it with a path first.`);
    const saved = JSON.parse(raw);
    if (typeof saved.path !== 'string' || !allowed.some((root) => inside(root, path.resolve(saved.path))))
      refuse('OUTSIDE_ROOT', 'That workspace is outside the allowed folders.');
    await noLinks(path.resolve(saved.path));
    return saved;
  }
  async function entries(name, file) {
    const raw = await fs.readFile(await memory(name, file), 'utf8').catch(() => '');
    return raw
      .split('\n')
      .filter(Boolean)
      .flatMap((line) => {
        try {
          return [JSON.parse(line)];
        } catch {
          return []; // A line cut short by a crash is skipped, not fatal.
        }
      });
  }
  async function append(name, file, entry) {
    await record(name);
    const target = await memory(name, file);
    const size = (await fs.stat(target).catch(() => ({ size: 0 }))).size;
    if (size > MAX_FILE) refuse('MEMORY_FULL', `${file} is full; start a new workspace.`);
    // A line cut short by a crash is closed off first, so it cannot swallow this one.
    let lead = '';
    if (size) {
      const handle = await fs.open(target, 'r');
      const last = Buffer.alloc(1);
      await handle.read(last, 0, 1, size - 1).finally(() => handle.close());
      if (last[0] !== 10) lead = '\n';
    }
    await fs.appendFile(target, lead + JSON.stringify(entry) + '\n', { mode: 0o600 });
  }

  /** The project folder, which must already lie inside a root; it is made when writing is allowed. */
  async function projectFolder(input) {
    let target = path.resolve(allowed[0], input);
    // A root may itself be reached by another name, such as a short or linked one.
    const named = roots.map((r) => path.resolve(r)).findIndex((r) => inside(r, target));
    if (named >= 0) target = path.join(allowed[named], path.relative(path.resolve(roots[named]), target));
    // Checked on the name first, so no outside or network location is ever touched.
    if (/^[\\/]{2}/.test(target)) refuse('OUTSIDE_ROOT', 'That folder is outside the allowed folders.');
    await noLinks(target);
    if (!(await fs.stat(target).catch(() => null))) {
      if (!allowWrite) refuse('WRITE_DISABLED', 'That folder does not exist, and writing is off.');
      await fs.mkdir(target, { recursive: true });
    }
    if (!(await fs.stat(target)).isDirectory()) refuse('INVALID_ARGUMENT', 'A workspace path must be a folder.');
    return target;
  }

  async function briefing(name) {
    const workspace = await record(name);
    const notes = await entries(name, 'notes.jsonl');
    const handoffs = await entries(name, 'handoffs.jsonl');
    const of = (kind, count) => notes.filter((n) => n.kind === kind).slice(-count);
    // A later "done" note with the same words closes a todo.
    const closed = new Set(notes.filter((n) => n.kind === 'done').map((n) => n.text.toLowerCase()));
    const line = (n) => `- ${n.text.replace(/\s+/g, ' ').slice(0, 240)}`;
    const section = (title, list) => (list.length ? `\n## ${title}\n${list.map(line).join('\n')}` : '');
    const last = handoffs.at(-1);
    const git = await gitState(workspace.path, allowed).catch(() => null);
    let out = `# ${name}\nFolder: ${workspace.path}`;
    if (git) out += `\nGit: ${git.branch ?? 'detached'} at ${git.commit ?? 'no commit'}`;
    if (last)
      out +=
        `\n## Last handoff (${last.at})\nDone: ${last.done}\nNext: ${last.next}` +
        (last.blockers ? `\nBlocked by: ${last.blockers}` : '') +
        (git && last.commit && last.commit !== git.commit ? `\nThe checkout has moved since (was ${last.commit}).` : '');
    out += section('Open todos', of('todo', 100).filter((n) => !closed.has(n.text.toLowerCase())).slice(-12));
    out += section('Decisions', of('decision', 12));
    out += section('Findings', of('finding', 10));
    out += section('Notes', of('note', 6));
    const truncated = out.length > BRIEF;
    return { workspace: name, briefing: truncated ? out.slice(0, BRIEF) + '\n…' : out, truncated };
  }

  return {
    /** No name lists; a name resumes; a name with a path opens or moves a workspace. */
    async workspace({ name, path: input } = {}) {
      if (name === undefined) {
        const names = (await fs.readdir(home).catch(() => [])).filter((n) => NAME.test(n)).slice(0, 100);
        const found = await Promise.all(names.map((n) => record(n).catch(() => null)));
        return { workspaces: found.filter(Boolean).map((w) => ({ name: w.name, path: w.path, opened: w.opened })) };
      }
      const folder = folderOf(name);
      if (input !== undefined) {
        const project = await projectFolder(text(input, 'path', 1024));
        await fs.mkdir(await plain(folder), { recursive: true, mode: 0o700 });
        const temp = path.join(folder, `.workspace-${randomUUID()}.tmp`);
        await fs.writeFile(temp, JSON.stringify({ name, path: project, opened: now().toISOString() }), {
          mode: 0o600,
          flag: 'wx',
        });
        await fs.rename(temp, path.join(folder, 'workspace.json'));
      }
      return briefing(name);
    },
    async remember({ workspace, kind = 'note', text: value } = {}) {
      if (!KINDS.includes(kind)) refuse('INVALID_ARGUMENT', 'kind is one of ' + KINDS.join(', ') + '.');
      await append(workspace, 'notes.jsonl', { at: now().toISOString(), kind, text: text(value, 'text', 2000) });
      return { saved: true, workspace, kind };
    },
    async recall({ workspace, query, kind, limit = 20 } = {}) {
      await record(workspace);
      const words = query === undefined ? [] : String(query).slice(0, 200).toLowerCase().split(/\s+/).filter(Boolean);
      const count = Math.min(50, Math.max(1, Math.trunc(Number(limit)) || 20));
      const all = [
        ...(await entries(workspace, 'notes.jsonl')),
        ...(await entries(workspace, 'handoffs.jsonl')).map((h) => ({
          at: h.at,
          kind: 'handoff',
          text: `Done: ${h.done} Next: ${h.next}${h.blockers ? ' Blocked: ' + h.blockers : ''}`,
        })),
      ]
        .filter((e) => (!kind || e.kind === kind) && words.every((w) => e.text.toLowerCase().includes(w)))
        .sort((a, b) => a.at.localeCompare(b.at));
      return { workspace, matches: all.length, entries: all.slice(-count) };
    },
    async handoff({ workspace, done, next, blockers } = {}) {
      const saved = await record(workspace);
      const git = await gitState(saved.path, allowed).catch(() => null);
      await append(workspace, 'handoffs.jsonl', {
        at: now().toISOString(),
        done: text(done, 'done', 2000),
        next: text(next, 'next', 2000),
        ...(blockers === undefined ? {} : { blockers: text(blockers, 'blockers', 1000) }),
        commit: git?.commit ?? null,
      });
      return { saved: true, workspace };
    },
  };
}

/** Names, descriptions and JSON inputs, for hosts that list tools from data. */
export const WORKSPACE_TOOLS = Object.freeze([
  {
    name: 'mterm_workspace',
    method: 'workspace',
    readOnly: false,
    description:
      'Start here in a new chat. No inputs: list workspaces. name: a short briefing (last handoff, todos, decisions). name and path: open a project folder as a workspace.',
    inputs: { name: ['string', 48], path: ['string', 1024] },
    required: [],
  },
  {
    name: 'mterm_remember',
    method: 'remember',
    readOnly: false,
    description: 'Save one decision, finding, todo, done item or note in a workspace, for later chats.',
    inputs: { workspace: ['string', 48], kind: ['string', 8, KINDS], text: ['string', 2000] },
    required: ['workspace', 'text'],
  },
  {
    name: 'mterm_recall',
    method: 'recall',
    readOnly: true,
    description: 'Search a workspace memory by words and kind; newest matches.',
    inputs: { workspace: ['string', 48], query: ['string', 200], kind: ['string', 8, [...KINDS, 'handoff']], limit: ['integer', 50] },
    required: ['workspace'],
  },
  {
    name: 'mterm_handoff',
    method: 'handoff',
    readOnly: false,
    description: 'Before you stop: record what is done, what is next and any blocker, so another chat can resume.',
    inputs: { workspace: ['string', 48], done: ['string', 2000], next: ['string', 2000], blockers: ['string', 1000] },
    required: ['workspace', 'done', 'next'],
  },
]);
