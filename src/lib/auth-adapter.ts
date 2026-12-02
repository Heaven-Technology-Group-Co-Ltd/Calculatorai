import type { DBAdapter, Where } from "better-auth";
import { getSupabaseAdmin } from "@/lib/supabase-client";

type ModelName = "user" | "session" | "account" | "verification";
type Row = Record<string, unknown>;

interface ModelConfig {
  table: string;
  columns: Record<string, string | null>;
}

const MODELS: Record<ModelName, ModelConfig> = {
  user: {
    table: "users",
    columns: {
      id: "id",
      name: "name",
      email: "email",
      emailVerified: "email_verified",
      image: "image",
      role: "role",
      banned: "banned",
      banReason: "ban_reason",
      banExpires: "ban_expires",
      createdAt: "created_at",
      updatedAt: "updated_at",
    },
  },
  session: {
    table: "ba_sessions",
    columns: {
      id: "id",
      token: "token",
      userId: "user_id",
      expiresAt: "expires_at",
      ipAddress: "ip_address",
      userAgent: "user_agent",
      impersonatedBy: "impersonated_by",
      loginMethod: "login_method",
      createdAt: "created_at",
      updatedAt: "updated_at",
    },
  },
  account: {
    table: "accounts",
    columns: {
      id: "id",
      accountId: "provider_account_id",
      providerId: "provider",
      userId: "user_id",
      accessToken: "access_token",
      refreshToken: "refresh_token",
      idToken: "id_token",
      scope: "scope",
      password: "password",
      accessTokenExpiresAt: null,
      refreshTokenExpiresAt: null,
      createdAt: null,
      updatedAt: null,
    },
  },
  verification: {
    table: "verification_tokens",
    columns: {
      id: null,
      identifier: "identifier",
      value: "token",
      expiresAt: "expires",
      createdAt: null,
      updatedAt: null,
    },
  },
};

interface QueryResult<T> {
  data: T | null;
  error: { message: string; code?: string } | null;
  count?: number | null;
}

interface Query<T> extends PromiseLike<QueryResult<T>> {
  select(columns?: string, options?: { count?: "exact"; head?: boolean }): Query<T>;
  eq(column: string, value: unknown): Query<T>;
  neq(column: string, value: unknown): Query<T>;
  lt(column: string, value: unknown): Query<T>;
  lte(column: string, value: unknown): Query<T>;
  gt(column: string, value: unknown): Query<T>;
  gte(column: string, value: unknown): Query<T>;
  in(column: string, values: readonly unknown[]): Query<T>;
  ilike(column: string, pattern: string): Query<T>;
  not(column: string, operator: string, value: string): Query<T>;
  is(column: string, value: null): Query<T>;
  order(column: string, options: { ascending: boolean }): Query<T>;
  limit(count: number): Query<T>;
  range(from: number, to: number): Query<T>;
  single(): Query<Row> & PromiseLike<QueryResult<Row>>;
}

type RowsQuery = Query<Row[]>;

type ClauseApplier = (query: RowsQuery, column: string, value: unknown) => RowsQuery;

const OPERATORS: Record<string, ClauseApplier> = {
  eq: (query, column, value) => (value === null ? query.is(column, null) : query.eq(column, value)),
  ne: (query, column, value) => query.neq(column, value),
  lt: (query, column, value) => query.lt(column, value),
  lte: (query, column, value) => query.lte(column, value),
  gt: (query, column, value) => query.gt(column, value),
  gte: (query, column, value) => query.gte(column, value),
  in: (query, column, value) => query.in(column, value as unknown[]),
  not_in: (query, column, value) => query.not(column, "in", `(${(value as unknown[]).join(",")})`),
  contains: (query, column, value) => query.ilike(column, `%${String(value)}%`),
  starts_with: (query, column, value) => query.ilike(column, `${String(value)}%`),
  ends_with: (query, column, value) => query.ilike(column, `%${String(value)}`),
};

function modelConfig(model: string): ModelConfig {
  const config = MODELS[model as ModelName];
  if (!config) throw new Error(`supabaseAuthAdapter: unsupported model "${model}"`);
  return config;
}

function columnFor(config: ModelConfig, field: string): string {
  const mapped = config.columns[field];
  if (mapped === undefined) return field;
  if (mapped === null) throw new Error(`supabaseAuthAdapter: field "${field}" has no column on ${config.table}`);
  return mapped;
}

function insertable(config: ModelConfig, field: string): string | null {
  const mapped = config.columns[field];
  if (mapped === undefined) return field;
  return mapped;
}

function toRow(model: string, values: Row): Row {
  const config = modelConfig(model);
  const row: Row = {};
  for (const [field, value] of Object.entries(values)) {
    const column = insertable(config, field);
    if (column === null || value === undefined) continue;
    row[column] = field === "emailVerified" ? (value ? new Date().toISOString() : null) : value;
  }
  if (model === "account" && row.type === undefined && row.provider !== undefined) row.type = row.provider;
  return row;
}

function fromRow(model: string, row: Row): Row {
  const config = modelConfig(model);
  const values: Row = {};
  for (const [field, column] of Object.entries(config.columns)) {
    if (column === null || row[column] === undefined) continue;
    const value = row[column];
    if (field === "emailVerified") values[field] = value !== null;
    else if (typeof value === "string" && field.endsWith("At")) values[field] = new Date(value);
    else values[field] = value;
  }
  return values;
}

interface TableQuery {
  select(columns?: string, options?: { count?: "exact"; head?: boolean }): RowsQuery;
  insert(values: Row): RowsQuery;
  update(values: Row): RowsQuery;
  delete(): RowsQuery;
}

function tableFor(model: string): TableQuery {
  return getSupabaseAdmin().from(modelConfig(model).table) as unknown as TableQuery;
}

function queryFor(model: string, select = "*"): RowsQuery {
  return tableFor(model).select(select);
}

function applyWhere(query: RowsQuery, model: string, where: Where[] | undefined): RowsQuery {
  const config = modelConfig(model);
  let filtered = query;
  for (const clause of where ?? []) {
    if (clause.connector === "OR") throw new Error("supabaseAuthAdapter: OR connectors are not supported");
    const column = columnFor(config, clause.field);
    const applier = OPERATORS[clause.operator ?? "eq"];
    if (!applier) throw new Error(`supabaseAuthAdapter: unsupported operator "${clause.operator}"`);
    filtered = applier(filtered, column, clause.value);
  }
  return filtered;
}

function throwOnError(error: { message: string } | null): void {
  if (error) throw new Error(`supabaseAuthAdapter: ${error.message}`);
}

function isMissingRow(error: { code?: string } | null): boolean {
  return error?.code === "PGRST116";
}

type JoinOptions = { user?: boolean; account?: boolean };

async function attachRelations(adapter: DBAdapter, model: string, row: Row, join?: JoinOptions): Promise<Row> {
  if (join?.user && (model === "account" || model === "session")) {
    const user = await adapter.findOne<Row>({ model: "user", where: [{ field: "id", value: row.userId as string }] });
    return { ...row, user };
  }
  if (join?.account && model === "user") {
    const accounts = await adapter.findMany<Row>({ model: "account", where: [{ field: "userId", value: row.id as string }] });
    return { ...row, account: accounts };
  }
  return row;
}

function createAdapter(): DBAdapter {
  const adapter: DBAdapter = {
    id: "supabase",
    create: (async ({ model, data: values }: { model: string; data: Row }) => {
      const { data: created, error } = await tableFor(model).insert(toRow(model, values)).select().single();
      throwOnError(error);
      return fromRow(model, created ?? {});
    }) as DBAdapter["create"],
    findOne: (async ({ model, where, join }: { model: string; where: Where[]; join?: JoinOptions }) => {
      const { data: found, error } = await applyWhere(queryFor(model), model, where).single();
      if (isMissingRow(error)) return null;
      throwOnError(error);
      return found ? attachRelations(adapter, model, fromRow(model, found), join) : null;
    }) as DBAdapter["findOne"],
    findMany: (async ({ model, where, limit, sortBy, offset, join }: { model: string; where?: Where[]; limit?: number; sortBy?: { field: string; direction: "asc" | "desc" }; offset?: number; join?: JoinOptions }) => {
      let query = applyWhere(queryFor(model), model, where);
      if (sortBy) query = query.order(columnFor(modelConfig(model), sortBy.field), { ascending: sortBy.direction === "asc" });
      if (offset !== undefined && limit !== undefined) query = query.range(offset, offset + limit - 1);
      else if (limit !== undefined) query = query.limit(limit);
      const { data: found, error } = await query;
      throwOnError(error);
      return Promise.all((found ?? []).map((row) => attachRelations(adapter, model, fromRow(model, row), join)));
    }) as DBAdapter["findMany"],
    count: (async ({ model, where }: { model: string; where?: Where[] }) => {
      const query = tableFor(model).select("*", { count: "exact", head: true });
      const { count, error } = await applyWhere(query, model, where);
      throwOnError(error);
      return count ?? 0;
    }) as DBAdapter["count"],
    update: (async ({ model, where, update: patch }: { model: string; where: Where[]; update: Row }) => {
      const { data: updated, error } = await applyWhere(tableFor(model).update(toRow(model, patch)).select(), model, where).single();
      if (isMissingRow(error)) return null;
      throwOnError(error);
      return updated ? fromRow(model, updated) : null;
    }) as DBAdapter["update"],
    updateMany: (async ({ model, where, update: patch }: { model: string; where: Where[]; update: Row }) => {
      const { data: updated, error } = await applyWhere(tableFor(model).update(toRow(model, patch)).select("id"), model, where);
      throwOnError(error);
      return updated?.length ?? 0;
    }) as DBAdapter["updateMany"],
    delete: (async ({ model, where }: { model: string; where: Where[] }) => {
      const { error } = await applyWhere(tableFor(model).delete().select("id"), model, where);
      throwOnError(error);
    }) as DBAdapter["delete"],
    deleteMany: (async ({ model, where }: { model: string; where: Where[] }) => {
      const { data: deleted, error } = await applyWhere(tableFor(model).delete().select("id"), model, where);
      throwOnError(error);
      return deleted?.length ?? 0;
    }) as DBAdapter["deleteMany"],
    consumeOne: (async ({ model, where }: { model: string; where: Where[] }) => {
      const found = await adapter.findOne<Row>({ model, where });
      if (!found || found.id === undefined) return null;
      const { data: deleted, error } = await applyWhere(tableFor(model).delete().select("id"), model, [
        { field: "id", value: found.id as string },
      ]);
      throwOnError(error);
      return deleted?.length === 1 ? found : null;
    }) as NonNullable<DBAdapter["consumeOne"]>,
    incrementOne: (async ({ model, where, increment, set }: { model: string; where: Where[]; increment: Record<string, number>; set?: Row }) => {
      const found = await adapter.findOne<Row>({ model, where });
      if (!found) return null;
      const patch: Row = { ...set };
      for (const [field, delta] of Object.entries(increment)) {
        patch[field] = (typeof found[field] === "number" ? (found[field] as number) : 0) + delta;
      }
      return adapter.update<Row>({ model, where, update: patch });
    }) as NonNullable<DBAdapter["incrementOne"]>,
    transaction: async (callback) => callback(adapter),
    options: undefined,
  };
  return adapter;
}

type ModelHandler = (args: Row) => Promise<unknown>;
type ModelHandlers = Record<string, ModelHandler>;

const MODEL_METHODS = ["create", "findOne", "findMany", "update", "updateMany", "delete", "deleteMany", "count"] as const;

function bindModel(adapter: DBAdapter, model: ModelName): ModelHandlers {
  const handlers: ModelHandlers = {};
  for (const method of MODEL_METHODS) {
    const call = adapter[method] as (args: Row) => Promise<unknown>;
    handlers[method] = (args) => call({ ...args, model });
  }
  return handlers;
}

export type SupabaseAuthAdapter = DBAdapter & Record<ModelName, ModelHandlers> & (() => DBAdapter);

export function supabaseAuthAdapter(): SupabaseAuthAdapter {
  const hybrid = Object.assign(() => createAdapter(), createAdapter()) as SupabaseAuthAdapter;
  for (const model of Object.keys(MODELS) as ModelName[]) hybrid[model] = bindModel(hybrid, model);
  return hybrid;
}
