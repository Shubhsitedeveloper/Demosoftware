export function isSchemaChangeAllowed(env: Record<string, string | undefined>): boolean;
export function syncPlan(state: { tableCount: number; hasMigrationsTable: boolean }): "deploy" | "baseline";
export function diffResult(exitCode: number | null): "match" | "differs" | "error";
export function migrationNames(entries: { name: string; isDirectory: boolean }[]): string[];
export function rerunsOnBaseline(sql: string | null | undefined): boolean;
export function baselinePlan(names: string[], matched: number, rerunnable: Set<string>): { resolve: string[]; rerun: string[] } | null;
export const REQUIRED_TRIGGERS: { table: string; trigger: string }[];
export function missingTriggers(present: { table: string; trigger: string }[]): { table: string; trigger: string }[];
export function withSchema(url: string, schema: string): string;
