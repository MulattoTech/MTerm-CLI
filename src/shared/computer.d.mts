export class ComputerRefused extends Error {
  constructor(code: string, message: string);
  code: string;
}
export interface Computer {
  look(input?: { window?: string; maxWidth?: number; board?: unknown }): Promise<Record<string, unknown>>;
  act(input: { window: string; actions: unknown[]; maxWidth?: number; look?: boolean; board?: unknown; picture?: string }): Promise<Record<string, unknown>>;
  close(): Promise<void>;
}
export function createComputer(options: { windows: readonly string[] }): Computer;
export function computerContent(result: Record<string, unknown>): {
  content: Array<{ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }>;
};
export function planActions(actions: unknown): Array<Record<string, unknown>>;
export const ACTION_HELP: string;
