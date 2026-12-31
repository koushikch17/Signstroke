export const SCENARIOS: readonly string[];
export function startFake(options?: { port?: number; scenario?: string; workMs?: number; slowMs?: number; replies?: Record<string, unknown> }): Promise<{ url: string; close(): Promise<void> }>;
