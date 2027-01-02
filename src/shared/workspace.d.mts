export class WorkspaceRefused extends Error {
  constructor(code: string, message: string);
  code: string;
}
export interface Workspaces {
  workspace(input?: { name?: string; path?: string }): Promise<Record<string, unknown>>;
  remember(input: { workspace: string; kind?: string; text: string }): Promise<Record<string, unknown>>;
  recall(input: { workspace: string; query?: string; kind?: string; limit?: number }): Promise<Record<string, unknown>>;
  handoff(input: { workspace: string; done: string; next: string; blockers?: string }): Promise<Record<string, unknown>>;
}
export function createWorkspaces(options: {
  dir: string;
  roots: readonly string[];
  allowWrite?: boolean;
  now?: () => Date;
}): Promise<Workspaces>;
export const WORKSPACE_TOOLS: ReadonlyArray<{
  name: string;
  method: keyof Workspaces;
  readOnly: boolean;
  description: string;
  inputs: Record<string, [string, number, string[]?]>;
  required: string[];
}>;
