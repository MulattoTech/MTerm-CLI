// SPDX-License-Identifier: MIT
// Workspace memory and screen control inside the gateway, so web chats get the same tools as the CLI.
// Both are off unless the configuration turns them on. The work is done by the shared modules in ./packs.
import { createWorkspaces, WORKSPACE_TOOLS } from './packs/workspace.mjs';
import { createComputer, computerContent, ACTION_HELP } from './packs/computer.mjs';
import { tactics } from './packs/tactics.mjs';

const object = (properties, required) => ({ type: 'object', additionalProperties: false, properties, required });
const listed = (name, description, inputSchema, readOnly) => ({
  name, description, inputSchema, annotations: { readOnlyHint: readOnly, destructiveHint: !readOnly },
});

const workspaceTools = WORKSPACE_TOOLS.map(tool => listed(tool.name, tool.description, object(
  Object.fromEntries(Object.entries(tool.inputs).map(([key, [type, max, values]]) => [key,
    type === 'integer' ? { type, minimum: 1, maximum: max } : values ? { type, enum: values } : { type, maxLength: max }])),
  tool.required), tool.readOnly));

const window = { type: 'string', maxLength: 200 };
const maxWidth = { type: 'integer', minimum: 320, maximum: 1920 };
const cell = { type: 'array', minItems: 2, maxItems: 2, items: { type: 'integer' } };
const board = { type: 'object' };
const amount = { type: 'number' };
const computerTools = [
  listed('mterm_tactics',
    'For grid games; game tacticus adds its default rules. op guide: how to play well. moves: where a unit can go, what it can strike and who can strike it. odds: damage and kill chance. lineup: best team for event objectives. cells: screen positions.',
    object({ op: { type: 'string', enum: ['guide', 'cells', 'moves', 'odds', 'lineup'] }, board,
      roster: { type: 'array', maxItems: 60, items: { type: 'object' } }, slots: amount,
      need: { type: 'array', maxItems: 30, items: { type: 'string' } }, ban: { type: 'array', maxItems: 30, items: { type: 'string' } },
      goals: { type: 'array', maxItems: 12, items: { type: 'object' } }, from: cell, move: amount,
      range: amount, blocked: { type: 'array', maxItems: 400, items: cell },
      enemies: { type: 'array', maxItems: 40, items: { type: 'object' } }, hits: amount, damage: amount, armour: amount,
      pierce: amount, variance: amount, critChance: amount, critDamage: amount, health: amount, game: { type: 'string', enum: ['tacticus'] },
      type: { type: 'string', maxLength: 20 },
      ...Object.fromEntries(['highGround', 'trench', 'razorWire', 'tallGrass', 'targetVehicle', 'gravis', 'heavyWeapon', 'melee', 'bigTarget']
        .map(flag => [flag, { type: 'boolean' }])) }, ['op']), true),
  listed('mterm_computer_look',
    'No window: list the windows you may control. With window: a picture of it, to read positions from.',
    object({ window, maxWidth, board }, []), true),
  listed('mterm_computer_act',
    'Send mouse and keyboard to one allowed window, then see it again. Batch several steps per call. ' + ACTION_HELP,
    object({ window, maxWidth, board, look: { type: 'boolean' }, picture: { type: 'string', maxLength: 24 }, actions: { type: 'array', minItems: 1, maxItems: 60, items: { type: 'object' } } },
      ['window', 'actions']), false),
];

export const localTools = config => [
  ...(config?.workspace?.enabled === true ? workspaceTools : []),
  ...(config?.computer?.enabled === true ? computerTools : []),
];
export const isLocalTool = (config, name) => localTools(config).some(tool => tool.name === name);

/** The note a client gets on connect, so it resumes and hands off without being asked. */
export const localInstructions = config => config?.workspace?.enabled === true
  ? 'Start a task with mterm_workspace to pick up earlier work, save decisions with mterm_remember, and call mterm_handoff before you stop.'
  : undefined;

// One controller per list of windows, so a narrower configuration never borrows a wider one.
const computers = new Map();
export async function executeLocalTool(config, name, args = {}) {
  try {
    const tool = localTools(config).find(item => item.name === name);
    if (!tool) throw Object.assign(new Error('This tool is off.'), { code: 'TOOL_OFF' });
    if (args === null || typeof args !== 'object' || Array.isArray(args) ||
        Object.keys(args).some(key => !Object.hasOwn(tool.inputSchema.properties, key))) {
      throw Object.assign(new Error('Unsupported input.'), { code: 'INVALID_ARGUMENT' });
    }
    if (name === 'mterm_tactics') return { content: [{ type: 'text', text: JSON.stringify(tactics(args)) }] };
    if (name.startsWith('mterm_computer_')) {
      const grant = JSON.stringify(config.computer.windows);
      if (!computers.has(grant)) computers.set(grant, createComputer({ windows: config.computer.windows }));
      const computer = computers.get(grant);
      return computerContent(await (name.endsWith('_look') ? computer.look(args) : computer.act(args)));
    }
    // Writing here means the memory folder, and new project folders inside the named roots.
    const workspaces = await createWorkspaces({ dir: config.workspace.dir, roots: config.workspace.roots, allowWrite: true });
    const method = WORKSPACE_TOOLS.find(item => item.name === name).method;
    return { content: [{ type: 'text', text: JSON.stringify(await workspaces[method](args)) }] };
  } catch (error) {
    const known = typeof error?.code === 'string' && /^[A-Z_]+$/.test(error.code);
    return { isError: true, content: [{ type: 'text', text: known ? `${error.code}: ${error.message}` : 'The tool failed.' }] };
  }
}
