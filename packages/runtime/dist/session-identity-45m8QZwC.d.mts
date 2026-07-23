import { K as ConversationStreamStore } from "./agent-execution-store-eENqoxpL.mjs";

//#region src/runtime/sql-conversation-stream-store.d.ts
/**
 * A query inside a {@link SqlConversationDialect} transaction: a SQL string
 * built from dialect placeholders plus positional parameters, resolving to
 * result rows as plain objects.
 */
interface SqlConversationDialectTx {
  query(sql: string, params: readonly unknown[]): Promise<Record<string, unknown>[]>;
}
/**
 * The async SQL dialect seam that {@link defineSqlConversationStreamStore} runs
 * the canonical conversation-stream fence against. A backend supplies its own
 * placeholder syntax, row-locking clause, upsert spelling, and `RETURNING`
 * support so the Postgres / libSQL / MySQL adapters share one fence
 * implementation rather than hand-copying it.
 */
interface SqlConversationDialect {
  /** Render a 1-based positional placeholder (pg: `$N`; libsql/mysql: `?`). */
  placeholder(index1Based: number): string;
  /** Appended to row-locking SELECTs (`FOR UPDATE` for pg/mysql; `''` for libsql). */
  readonly lockClause: string;
  /** Leading keywords for the createStream insert (`INSERT` or `INSERT IGNORE`). */
  readonly insertIgnorePrefix: string;
  /** Trailing clause for the createStream insert (`ON CONFLICT (path) DO NOTHING` or `''`). */
  readonly insertIgnoreSuffix: string;
  /** Whether the backend supports `UPDATE ... RETURNING` (pg/libsql) or not (mysql). */
  readonly supportsReturning: boolean;
  /** Inline the read `LIMIT` as a literal rather than a placeholder (mysql). */
  readonly inlineReadLimit?: boolean;
  /** Optional per-operation path validation (mysql enforces a length limit). */
  validatePath?(path: string, operation: string): void;
  query(sql: string, params: readonly unknown[]): Promise<Record<string, unknown>[]>;
  transaction<T>(fn: (tx: SqlConversationDialectTx) => Promise<T>): Promise<T>;
}
/**
 * Build a {@link ConversationStreamStore} over an async SQL backend described by
 * {@link SqlConversationDialect}. The fence algorithm — producer epoch / incarnation
 * staleness checks, idempotent retry detection, sequence-gap rejection, and
 * submission-authorization — is identical across Postgres, libSQL, and MySQL; only
 * the dialect constants differ.
 */
declare function defineSqlConversationStreamStore(dialect: SqlConversationDialect): ConversationStreamStore;
//#endregion
//#region src/session-identity.d.ts
declare function createSessionStorageKey(instanceId: string, harness: string, session: string): string;
//#endregion
export { defineSqlConversationStreamStore as i, SqlConversationDialect as n, SqlConversationDialectTx as r, createSessionStorageKey as t };