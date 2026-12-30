// A D1Database wrapper for the performance budgets (ADR-0022): counts the round-trips and statements a
// piece of code sends and remembers each statement's SQL and bound values, so a test can fix a ceiling
// on them and run EXPLAIN QUERY PLAN on the real queries. It forwards everything to the real D1.

export interface RecordedQuery {
  sql: string;
  args: unknown[];
}

export interface QueryLog {
  /** Calls that reach D1: each first/all/run/raw is one, and a whole batch() is one. */
  trips: number;
  /** Statements executed, counting every statement inside a batch. */
  statements: number;
  queries: RecordedQuery[];
}

export function countingDb(db: D1Database): { db: D1Database; log: QueryLog } {
  const log: QueryLog = { trips: 0, statements: 0, queries: [] };
  const real = new WeakMap<object, D1PreparedStatement>();
  const info = new WeakMap<object, RecordedQuery>();

  const wrap = (stmt: D1PreparedStatement, sql: string, args: unknown[]): D1PreparedStatement => {
    const run = (name: "first" | "all" | "run" | "raw") =>
      (...a: unknown[]) => {
        log.trips++;
        log.statements++;
        log.queries.push({ sql, args });
        return (stmt[name] as (...x: unknown[]) => unknown)(...a);
      };
    const proxy = {
      bind: (...a: unknown[]) => wrap(stmt.bind(...a), sql, a),
      first: run("first"),
      all: run("all"),
      run: run("run"),
      raw: run("raw"),
    } as unknown as D1PreparedStatement;
    real.set(proxy, stmt);
    info.set(proxy, { sql, args });
    return proxy;
  };

  const wrapped = {
    prepare: (sql: string) => wrap(db.prepare(sql), sql, []),
    batch: (stmts: D1PreparedStatement[]) => {
      log.trips++;
      log.statements += stmts.length;
      for (const s of stmts) {
        const q = info.get(s);
        if (q) log.queries.push(q);
      }
      return db.batch(stmts.map((s) => real.get(s) ?? s));
    },
    exec: (sql: string) => {
      log.trips++;
      log.statements++;
      log.queries.push({ sql, args: [] });
      return db.exec(sql);
    },
    withSession: (...a: unknown[]) => (db as unknown as { withSession: (...x: unknown[]) => unknown }).withSession(...a),
  } as unknown as D1Database;
  return { db: wrapped, log };
}
