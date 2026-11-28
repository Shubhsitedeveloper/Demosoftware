export function isSchemaChangeAllowed(env: Record<string, string | undefined>): boolean;
export function syncPlan(state: { tableCount: number; hasMigrationsTable: boolean }): "deploy" | "baseline";
export function diffResult(exitCode: number | null): "match" | "differs" | "error";
export function migrationNames(entries: { name: string; isDirectory: boolean }[]): string[];
