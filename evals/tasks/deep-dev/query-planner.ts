import { join } from "node:path";
import { gradeDeepTask } from "../deep-grade.ts";
import { writeFiles } from "../grade-utils.ts";
import type { EvalTask } from "../types.ts";

const TSCONFIG = `{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "allowImportingTsExtensions": true,
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "noEmit": true,
    "skipLibCheck": true
  },
  "include": ["src/**/*.ts"]
}
`;

const STARTER_TYPES = `export type SqlValue = string | number | boolean | null;
export type Row = Record<string, SqlValue>;
export type TriBool = true | false | null;

export type AggFn = "COUNT" | "SUM" | "AVG" | "MIN" | "MAX";

export interface ColumnItem {
	kind: "column";
	column: string;
	alias?: string;
}

export interface WildcardItem {
	kind: "wildcard";
}

export interface AggregateItem {
	kind: "agg";
	fn: AggFn;
	arg: string;
	distinct?: boolean;
	alias?: string;
}

export type SelectItem = ColumnItem | WildcardItem | AggregateItem;

export type Operand =
	| { kind: "col"; name: string }
	| { kind: "lit"; value: SqlValue };

export type CmpOp = "=" | "!=" | "<" | "<=" | ">" | ">=";

export type Expr =
	| { kind: "and"; left: Expr; right: Expr }
	| { kind: "or"; left: Expr; right: Expr }
	| { kind: "not"; inner: Expr }
	| { kind: "is_null"; col: string; negated: boolean }
	| { kind: "in"; left: Operand; values: Operand[]; negated: boolean }
	| { kind: "between"; left: Operand; low: Operand; high: Operand; negated: boolean }
	| { kind: "like"; left: Operand; pattern: string; negated: boolean }
	| { kind: "cmp"; op: CmpOp; left: Operand; right: Operand }
	| { kind: "agg_cmp"; fn: AggFn; arg: string; distinct?: boolean; op: CmpOp; value: SqlValue };

export interface JoinClause {
	type: "INNER" | "LEFT";
	table: string;
	alias?: string;
	on: Expr;
}

export interface OrderByClause {
	key: string;
	direction: "ASC" | "DESC";
}

export interface SelectQuery {
	distinct: boolean;
	select: SelectItem[];
	from: string;
	fromAlias?: string;
	joins: JoinClause[];
	where?: Expr;
	groupBy: string[];
	having?: Expr;
	orderBy: OrderByClause[];
	limit?: number;
	offset?: number;
}

export class QueryError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "QueryError";
	}
}
`;

const STARTER_LEXER = `import { QueryError } from "./types.ts";

export type TokenType =
	| "KW"
	| "IDENT"
	| "STRING"
	| "NUMBER"
	| "OP"
	| "PUNCT"
	| "EOF";

export interface Token {
	type: TokenType;
	value: string;
}

const KEYWORDS = new Set([
	"SELECT",
	"DISTINCT",
	"FROM",
	"INNER",
	"LEFT",
	"JOIN",
	"ON",
	"WHERE",
	"GROUP",
	"BY",
	"HAVING",
	"ORDER",
	"ASC",
	"DESC",
	"LIMIT",
	"OFFSET",
	"AS",
	"AND",
	"OR",
	"NOT",
	"IS",
	"NULL",
	"TRUE",
	"FALSE",
	"IN",
	"BETWEEN",
	"LIKE",
	"COUNT",
	"SUM",
	"AVG",
	"MIN",
	"MAX",
]);

export function tokenize(sql: string): Token[] {
	const tokens: Token[] = [];
	let i = 0;

	while (i < sql.length) {
		const ch = sql[i]!;
		if (/\\s/.test(ch)) {
			i++;
			continue;
		}
		if (ch === "'") {
			let s = "";
			i++;
			while (i < sql.length && sql[i] !== "'") {
				s += sql[i];
				i++;
			}
			if (i >= sql.length) throw new QueryError("Unterminated string literal");
			i++;
			tokens.push({ type: "STRING", value: s });
			continue;
		}
		if (/[0-9]/.test(ch)) {
			let num = "";
			while (i < sql.length && /[0-9.]/.test(sql[i]!)) {
				num += sql[i];
				i++;
			}
			tokens.push({ type: "NUMBER", value: num });
			continue;
		}
		if (/[a-zA-Z_]/.test(ch)) {
			let ident = "";
			while (i < sql.length && /[a-zA-Z0-9_.]/.test(sql[i]!)) {
				ident += sql[i];
				i++;
			}
			const upper = ident.toUpperCase();
			tokens.push({
				type: KEYWORDS.has(upper) ? "KW" : "IDENT",
				value: KEYWORDS.has(upper) ? upper : ident,
			});
			continue;
		}
		if (ch === "(" || ch === ")" || ch === "," || ch === "*") {
			tokens.push({ type: "PUNCT", value: ch });
			i++;
			continue;
		}
		if ("=<>!".includes(ch)) {
			tokens.push({ type: "OP", value: ch });
			i++;
			continue;
		}
		throw new QueryError(\`Unexpected character: \${ch}\`);
	}
	tokens.push({ type: "EOF", value: "" });
	return tokens;
}
`;

const STARTER_PARSER = `import { tokenize, type Token } from "./lexer.ts";
import {
	type AggFn,
	type CmpOp,
	type Expr,
	type JoinClause,
	type Operand,
	type OrderByClause,
	QueryError,
	type SelectItem,
	type SelectQuery,
} from "./types.ts";

class Parser {
	private tokens: Token[];
	private pos = 0;

	constructor(tokens: Token[]) {
		this.tokens = tokens;
	}

	private peek(): Token {
		return this.tokens[this.pos] ?? { type: "EOF", value: "" };
	}

	private next(): Token {
		const t = this.peek();
		this.pos++;
		return t;
	}

	private matchKw(kw: string): boolean {
		const t = this.peek();
		if (t.type === "KW" && t.value === kw) {
			this.pos++;
			return true;
		}
		return false;
	}

	private expectKw(kw: string): void {
		if (!this.matchKw(kw)) {
			throw new QueryError(\`Expected keyword \${kw}, got \${this.peek().value}\`);
		}
	}

	parseQuery(): SelectQuery {
		this.expectKw("SELECT");
		const distinct = this.matchKw("DISTINCT");
		const select = this.parseSelectList();
		this.expectKw("FROM");
		const fromTok = this.next();
		if (fromTok.type !== "IDENT") throw new QueryError("Expected table name");
		let fromAlias: string | undefined;
		if (this.matchKw("AS")) {
			fromAlias = this.next().value;
		}

		const joins: JoinClause[] = [];
		while (this.peek().type === "KW" && this.peek().value === "INNER") {
			this.next();
			this.expectKw("JOIN");
			const table = this.next().value;
			this.expectKw("ON");
			joins.push({ type: "INNER", table, on: this.parseAtom() });
		}

		let where: Expr | undefined;
		if (this.matchKw("WHERE")) {
			where = this.parseFlatExpr();
		}

		const groupBy: string[] = [];
		if (this.matchKw("GROUP")) {
			this.expectKw("BY");
			groupBy.push(this.next().value);
		}

		const orderBy: OrderByClause[] = [];
		if (this.matchKw("ORDER")) {
			this.expectKw("BY");
			const key = this.next().value;
			orderBy.push({ key, direction: "ASC" });
		}

		let limit: number | undefined;
		if (this.matchKw("LIMIT")) {
			limit = Number(this.next().value);
		}

		return {
			distinct,
			select,
			from: fromTok.value,
			fromAlias,
			joins,
			where,
			groupBy,
			orderBy,
			limit,
		};
	}

	private parseSelectList(): SelectItem[] {
		const items: SelectItem[] = [];
		while (true) {
			const t = this.peek();
			if (t.type === "PUNCT" && t.value === "*") {
				this.next();
				items.push({ kind: "wildcard" });
			} else if (
				t.type === "KW" &&
				["COUNT", "SUM", "AVG", "MIN", "MAX"].includes(t.value)
			) {
				const fn = this.next().value as AggFn;
				this.next();
				const arg = this.next().value;
				this.next();
				let alias: string | undefined;
				if (this.matchKw("AS")) alias = this.next().value;
				items.push({ kind: "agg", fn, arg, alias });
			} else {
				const col = this.next().value;
				let alias: string | undefined;
				if (this.matchKw("AS")) alias = this.next().value;
				items.push({ kind: "column", column: col, alias });
			}
			if (this.peek().type === "PUNCT" && this.peek().value === ",") {
				this.next();
				continue;
			}
			break;
		}
		return items;
	}

	private parseFlatExpr(): Expr {
		let left = this.parseAtom();
		while (
			this.peek().type === "KW" &&
			(this.peek().value === "AND" || this.peek().value === "OR")
		) {
			const op = this.next().value;
			const right = this.parseAtom();
			left =
				op === "AND" ? { kind: "and", left, right } : { kind: "or", left, right };
		}
		return left;
	}

	private parseOperand(): Operand {
		const t = this.next();
		if (t.type === "NUMBER") return { kind: "lit", value: Number(t.value) };
		if (t.type === "STRING") return { kind: "lit", value: t.value };
		if (t.type === "KW" && t.value === "NULL")
			return { kind: "lit", value: null };
		if (t.type === "KW" && t.value === "TRUE")
			return { kind: "lit", value: true };
		if (t.type === "KW" && t.value === "FALSE")
			return { kind: "lit", value: false };
		return { kind: "col", name: t.value };
	}

	private parseAtom(): Expr {
		const left = this.parseOperand();
		const op = this.next().value as CmpOp;
		const right = this.parseOperand();
		return { kind: "cmp", op, left, right };
	}
}

export function parseSelect(sql: string): SelectQuery {
	return new Parser(tokenize(sql)).parseQuery();
}
`;

const STARTER_STORAGE = `import { QueryError, type Row, type SqlValue } from "./types.ts";

export interface TableSchema {
	name: string;
	columns: string[];
	indexedColumns: Set<string>;
}

interface StoredTable {
	schema: TableSchema;
	rows: Row[];
	indexes: Map<string, Map<SqlValue, Row[]>>;
}

export class DatabaseStorage {
	private tables = new Map<string, StoredTable>();

	createTable(
		name: string,
		columns: string[],
		indexedColumns: string[] = [],
	): void {
		if (this.tables.has(name)) {
			throw new QueryError(\`Table already exists: \${name}\`);
		}
		const indexes = new Map<string, Map<SqlValue, Row[]>>();
		for (const col of indexedColumns) {
			indexes.set(col, new Map());
		}
		this.tables.set(name, {
			schema: {
				name,
				columns: [...columns],
				indexedColumns: new Set(indexedColumns),
			},
			rows: [],
			indexes,
		});
	}

	getTableColumns(name: string): string[] {
		const tbl = this.tables.get(name);
		if (!tbl) throw new QueryError(\`Unknown table: \${name}\`);
		return [...tbl.schema.columns];
	}

	insert(tableName: string, row: Row): void {
		const tbl = this.tables.get(tableName);
		if (!tbl) throw new QueryError(\`Unknown table: \${tableName}\`);
		const copy = { ...row };
		tbl.rows.push(copy);
		for (const [col, map] of tbl.indexes) {
			const val = copy[col] ?? null;
			const bucket = map.get(val) ?? [];
			bucket.push(copy);
			map.set(val, bucket);
		}
	}

	update(
		tableName: string,
		predicate: (row: Row) => boolean,
		patch: Partial<Row>,
	): number {
		const tbl = this.tables.get(tableName);
		if (!tbl) throw new QueryError(\`Unknown table: \${tableName}\`);
		let count = 0;
		for (const row of tbl.rows) {
			if (!predicate(row)) continue;
			Object.assign(row, patch);
			count++;
		}
		return count;
	}

	delete(tableName: string, predicate: (row: Row) => boolean): number {
		const tbl = this.tables.get(tableName);
		if (!tbl) throw new QueryError(\`Unknown table: \${tableName}\`);
		const before = tbl.rows.length;
		tbl.rows = tbl.rows.filter((r) => !predicate(r));
		return before - tbl.rows.length;
	}

	scan(tableName: string): Row[] {
		const tbl = this.tables.get(tableName);
		if (!tbl) throw new QueryError(\`Unknown table: \${tableName}\`);
		return tbl.rows.map((r) => ({ ...r }));
	}

	lookupIndexed(
		tableName: string,
		column: string,
		value: SqlValue,
	): Row[] | null {
		const tbl = this.tables.get(tableName);
		if (!tbl) throw new QueryError(\`Unknown table: \${tableName}\`);
		const idx = tbl.indexes.get(column);
		if (!idx) return null;
		return (idx.get(value) ?? []).map((r) => ({ ...r }));
	}
}
`;

const STARTER_EXECUTOR = `import type { DatabaseStorage } from "./storage.ts";
import {
	type Expr,
	type Operand,
	QueryError,
	type Row,
	type SelectQuery,
	type SqlValue,
} from "./types.ts";

function evalOperand(op: Operand, row: Row): SqlValue {
	if (op.kind === "lit") return op.value;
	return row[op.name] ?? null;
}

function evalExpr(expr: Expr, row: Row): boolean {
	if (expr.kind === "and")
		return evalExpr(expr.left, row) && evalExpr(expr.right, row);
	if (expr.kind === "or")
		return evalExpr(expr.left, row) || evalExpr(expr.right, row);
	if (expr.kind === "not") return !evalExpr(expr.inner, row);
	if (expr.kind === "is_null") {
		const val = row[expr.col] ?? null;
		return expr.negated ? val !== null : val === null;
	}
	if (expr.kind === "cmp") {
		const l = evalOperand(expr.left, row);
		const r = evalOperand(expr.right, row);
		if (expr.op === "=") return l === r;
		if (expr.op === "!=") return l !== r;
		if (l === null || r === null) return false;
		if (expr.op === "<") return l < r;
		if (expr.op === "<=") return l <= r;
		if (expr.op === ">") return l > r;
		return l >= r;
	}
	return false;
}

export function executeQuery(storage: DatabaseStorage, q: SelectQuery): Row[] {
	let rows = storage.scan(q.from);
	if (q.where) {
		rows = rows.filter((r) => evalExpr(q.where!, r));
	}

	if (q.select.some((s) => s.kind === "wildcard")) {
		return q.limit !== undefined ? rows.slice(0, q.limit) : rows;
	}

	const projected = rows.map((r) => {
		const out: Row = {};
		for (const item of q.select) {
			if (item.kind === "column") {
				const key = item.alias ?? item.column;
				out[key] = r[item.column] ?? null;
			} else if (item.kind === "agg") {
				throw new QueryError("Aggregates not supported cleanly yet");
			}
		}
		return out;
	});

	if (q.orderBy.length > 0) {
		const ob = q.orderBy[0]!;
		projected.sort((a, b) => {
			const av = a[ob.key] ?? null;
			const bv = b[ob.key] ?? null;
			if (av === bv) return 0;
			if (av === null) return 1;
			if (bv === null) return -1;
			const cmp = av < bv ? -1 : 1;
			return ob.direction === "ASC" ? cmp : -cmp;
		});
	}

	const off = q.offset ?? 0;
	const end = q.limit !== undefined ? off + q.limit : undefined;
	return projected.slice(off, end);
}
`;

const STARTER_INDEX = `import { executeQuery } from "./executor.ts";
import { parseSelect } from "./parser.ts";
import { DatabaseStorage } from "./storage.ts";
import type { Row } from "./types.ts";

export * from "./types.ts";
export * from "./lexer.ts";
export * from "./parser.ts";
export * from "./storage.ts";
export * from "./executor.ts";

export class QueryEngine {
	readonly storage: DatabaseStorage;

	constructor(storage = new DatabaseStorage()) {
		this.storage = storage;
	}

	query(sql: string): Row[] {
		const ast = parseSelect(sql);
		return executeQuery(this.storage, ast);
	}
}
`;

const STARTER_TEST = `import { describe, expect, test } from "bun:test";
import { QueryEngine } from "../src/index.ts";

describe("query engine starter", () => {
	test("runs basic SELECT WHERE ORDER BY LIMIT", () => {
		const qe = new QueryEngine();
		qe.storage.createTable("users", ["id", "name", "age"], ["id"]);
		qe.storage.insert("users", { id: 1, name: "Ada", age: 25 });
		qe.storage.insert("users", { id: 2, name: "Bob", age: 36 });
		const rows = qe.query("SELECT id, name FROM users WHERE age > 20 ORDER BY age ASC LIMIT 1");
		expect(rows).toEqual([{ id: 1, name: "Ada" }]);
	});
});
`;

const REF_LEXER = `import { QueryError } from "./types.ts";

export type TokenType =
	| "KW"
	| "IDENT"
	| "STRING"
	| "NUMBER"
	| "OP"
	| "PUNCT"
	| "EOF";

export interface Token {
	type: TokenType;
	value: string;
}

const KEYWORDS = new Set([
	"SELECT",
	"DISTINCT",
	"FROM",
	"INNER",
	"LEFT",
	"JOIN",
	"ON",
	"WHERE",
	"GROUP",
	"BY",
	"HAVING",
	"ORDER",
	"ASC",
	"DESC",
	"LIMIT",
	"OFFSET",
	"AS",
	"AND",
	"OR",
	"NOT",
	"IS",
	"NULL",
	"TRUE",
	"FALSE",
	"IN",
	"BETWEEN",
	"LIKE",
	"COUNT",
	"SUM",
	"AVG",
	"MIN",
	"MAX",
]);

export function tokenize(sql: string): Token[] {
	const tokens: Token[] = [];
	let i = 0;

	while (i < sql.length) {
		const ch = sql[i]!;
		if (/\\s/.test(ch)) {
			i++;
			continue;
		}
		if (ch === "'") {
			let s = "";
			i++;
			let closed = false;
			while (i < sql.length) {
				const c = sql[i]!;
				if (c === "'") {
					if (sql[i + 1] === "'") {
						s += "'";
						i += 2;
						continue;
					}
					i++;
					closed = true;
					break;
				}
				if (c === "\\\\" && i + 1 < sql.length) {
					s += sql[i + 1]!;
					i += 2;
					continue;
				}
				s += c;
				i++;
			}
			if (!closed) throw new QueryError("Unterminated string literal");
			tokens.push({ type: "STRING", value: s });
			continue;
		}
		if (/[0-9]/.test(ch) || (ch === "-" && /[0-9]/.test(sql[i + 1] ?? ""))) {
			let num = ch;
			i++;
			let seenDot = false;
			while (i < sql.length) {
				const c = sql[i]!;
				if (/[0-9]/.test(c)) {
					num += c;
					i++;
				} else if (c === "." && !seenDot) {
					seenDot = true;
					num += c;
					i++;
				} else {
					break;
				}
			}
			tokens.push({ type: "NUMBER", value: num });
			continue;
		}
		if (/[a-zA-Z_]/.test(ch)) {
			let ident = "";
			while (i < sql.length && /[a-zA-Z0-9_.]/.test(sql[i]!)) {
				ident += sql[i];
				i++;
			}
			const upper = ident.toUpperCase();
			tokens.push({
				type: KEYWORDS.has(upper) ? "KW" : "IDENT",
				value: KEYWORDS.has(upper) ? upper : ident,
			});
			continue;
		}
		if (ch === "(" || ch === ")" || ch === "," || ch === "*") {
			tokens.push({ type: "PUNCT", value: ch });
			i++;
			continue;
		}
		const two = sql.slice(i, i + 2);
		if (two === "<>" || two === "!=" || two === "<=" || two === ">=") {
			tokens.push({ type: "OP", value: two === "<>" ? "!=" : two });
			i += 2;
			continue;
		}
		if (ch === "=" || ch === "<" || ch === ">") {
			tokens.push({ type: "OP", value: ch });
			i++;
			continue;
		}
		throw new QueryError(\`Unexpected character: \${ch}\`);
	}
	tokens.push({ type: "EOF", value: "" });
	return tokens;
}
`;

const REF_PARSER = `import { tokenize, type Token } from "./lexer.ts";
import {
	type AggFn,
	type CmpOp,
	type Expr,
	type JoinClause,
	type Operand,
	type OrderByClause,
	QueryError,
	type SelectItem,
	type SelectQuery,
	type SqlValue,
} from "./types.ts";

const AGG_FNS = new Set(["COUNT", "SUM", "AVG", "MIN", "MAX"]);

class Parser {
	private tokens: Token[];
	private pos = 0;

	constructor(tokens: Token[]) {
		this.tokens = tokens;
	}

	private peek(): Token {
		return this.tokens[this.pos] ?? { type: "EOF", value: "" };
	}

	private next(): Token {
		const t = this.peek();
		this.pos++;
		return t;
	}

	private matchKw(kw: string): boolean {
		const t = this.peek();
		if (t.type === "KW" && t.value === kw) {
			this.pos++;
			return true;
		}
		return false;
	}

	private matchPunct(p: string): boolean {
		const t = this.peek();
		if (t.type === "PUNCT" && t.value === p) {
			this.pos++;
			return true;
		}
		return false;
	}

	private expectKw(kw: string): void {
		if (!this.matchKw(kw)) {
			throw new QueryError(\`Expected keyword \${kw}, got \${this.peek().value}\`);
		}
	}

	private expectPunct(p: string): void {
		if (!this.matchPunct(p)) {
			throw new QueryError(\`Expected '\${p}', got \${this.peek().value}\`);
		}
	}

	private parseIdent(msg: string): string {
		const t = this.next();
		if (t.type !== "IDENT") throw new QueryError(msg);
		return t.value;
	}

	private parseOptionalAlias(): string | undefined {
		if (this.matchKw("AS")) {
			return this.parseIdent("Expected alias after AS");
		}
		const t = this.peek();
		if (t.type === "IDENT") {
			this.pos++;
			return t.value;
		}
		return undefined;
	}

	parseQuery(): SelectQuery {
		this.expectKw("SELECT");
		const distinct = this.matchKw("DISTINCT");
		const select = this.parseSelectList();
		this.expectKw("FROM");
		const from = this.parseIdent("Expected table name");
		const fromAlias = this.parseOptionalAlias();

		const joins: JoinClause[] = [];
		while (
			this.peek().type === "KW" &&
			(this.peek().value === "INNER" ||
				this.peek().value === "LEFT" ||
				this.peek().value === "JOIN")
		) {
			let type: "INNER" | "LEFT" = "INNER";
			if (this.matchKw("LEFT")) type = "LEFT";
			else this.matchKw("INNER");
			this.expectKw("JOIN");
			const table = this.parseIdent("Expected joined table name");
			const alias = this.parseOptionalAlias();
			this.expectKw("ON");
			const on = this.parseOr();
			joins.push({ type, table, alias, on });
		}

		let where: Expr | undefined;
		if (this.matchKw("WHERE")) {
			where = this.parseOr();
		}

		const groupBy: string[] = [];
		if (this.matchKw("GROUP")) {
			this.expectKw("BY");
			while (true) {
				groupBy.push(this.parseIdent("Expected column in GROUP BY"));
				if (!this.matchPunct(",")) break;
			}
		}

		let having: Expr | undefined;
		if (this.matchKw("HAVING")) {
			having = this.parseOr();
		}

		const orderBy: OrderByClause[] = [];
		if (this.matchKw("ORDER")) {
			this.expectKw("BY");
			while (true) {
				const key = this.parseIdent("Expected column/alias in ORDER BY");
				let direction: "ASC" | "DESC" = "ASC";
				if (this.matchKw("DESC")) direction = "DESC";
				else this.matchKw("ASC");
				orderBy.push({ key, direction });
				if (!this.matchPunct(",")) break;
			}
		}

		let limit: number | undefined;
		if (this.matchKw("LIMIT")) {
			const nTok = this.next();
			const n = Number(nTok.value);
			if (nTok.type !== "NUMBER" || !Number.isInteger(n) || n < 0) {
				throw new QueryError("Invalid LIMIT");
			}
			limit = n;
		}

		let offset: number | undefined;
		if (this.matchKw("OFFSET")) {
			const nTok = this.next();
			const n = Number(nTok.value);
			if (nTok.type !== "NUMBER" || !Number.isInteger(n) || n < 0) {
				throw new QueryError("Invalid OFFSET");
			}
			offset = n;
		}

		if (this.peek().type !== "EOF") {
			throw new QueryError(\`Unexpected trailing token: \${this.peek().value}\`);
		}

		return {
			distinct,
			select,
			from,
			fromAlias,
			joins,
			where,
			groupBy,
			having,
			orderBy,
			limit,
			offset,
		};
	}

	private parseSelectList(): SelectItem[] {
		const items: SelectItem[] = [];
		while (true) {
			const t = this.peek();
			if (t.type === "PUNCT" && t.value === "*") {
				this.next();
				items.push({ kind: "wildcard" });
			} else if (t.type === "KW" && AGG_FNS.has(t.value)) {
				const fn = this.next().value as AggFn;
				this.expectPunct("(");
				const distinct = this.matchKw("DISTINCT");
				const argTok = this.next();
				if (
					!(argTok.type === "PUNCT" && argTok.value === "*" && fn === "COUNT" && !distinct) &&
					argTok.type !== "IDENT"
				) {
					throw new QueryError(\`Invalid argument for \${fn}\`);
				}
				this.expectPunct(")");
				const alias = this.parseOptionalAlias();
				items.push({ kind: "agg", fn, arg: argTok.value, distinct, alias });
			} else if (t.type === "IDENT") {
				const column = this.next().value;
				const alias = this.parseOptionalAlias();
				items.push({ kind: "column", column, alias });
			} else {
				throw new QueryError(\`Unexpected token in SELECT list: \${t.value}\`);
			}
			if (!this.matchPunct(",")) break;
		}
		return items;
	}

	private parseOr(): Expr {
		let left = this.parseAnd();
		while (this.matchKw("OR")) {
			left = { kind: "or", left, right: this.parseAnd() };
		}
		return left;
	}

	private parseAnd(): Expr {
		let left = this.parseNot();
		while (this.matchKw("AND")) {
			left = { kind: "and", left, right: this.parseNot() };
		}
		return left;
	}

	private parseNot(): Expr {
		if (this.matchKw("NOT")) {
			return { kind: "not", inner: this.parseNot() };
		}
		return this.parsePrimary();
	}

	private parsePrimary(): Expr {
		if (this.matchPunct("(")) {
			const inner = this.parseOr();
			this.expectPunct(")");
			return inner;
		}
		const t = this.peek();
		if (t.type === "KW" && AGG_FNS.has(t.value)) {
			const fn = this.next().value as AggFn;
			this.expectPunct("(");
			const distinct = this.matchKw("DISTINCT");
			const argTok = this.next();
			this.expectPunct(")");
			const opTok = this.next();
			if (opTok.type !== "OP")
				throw new QueryError("Expected comparison operator after aggregate");
			const lit = this.parseLiteral();
			return {
				kind: "agg_cmp",
				fn,
				arg: argTok.value,
				distinct,
				op: opTok.value as CmpOp,
				value: lit,
			};
		}

		const left = this.parseOperand();
		if (this.matchKw("IS")) {
			if (left.kind !== "col") throw new QueryError("Expected column before IS");
			const negated = this.matchKw("NOT");
			this.expectKw("NULL");
			return { kind: "is_null", col: left.name, negated };
		}

		const negated = this.matchKw("NOT");
		if (this.matchKw("IN")) {
			this.expectPunct("(");
			const values: Operand[] = [];
			while (true) {
				values.push(this.parseOperand());
				if (!this.matchPunct(",")) break;
			}
			this.expectPunct(")");
			return { kind: "in", left, values, negated };
		}
		if (this.matchKw("BETWEEN")) {
			const low = this.parseOperand();
			this.expectKw("AND");
			const high = this.parseOperand();
			return { kind: "between", left, low, high, negated };
		}
		if (this.matchKw("LIKE")) {
			const pat = this.next();
			if (pat.type !== "STRING") throw new QueryError("Expected string pattern after LIKE");
			return { kind: "like", left, pattern: pat.value, negated };
		}
		if (negated) {
			throw new QueryError("Unexpected NOT after operand");
		}

		const opTok = this.next();
		if (opTok.type !== "OP") {
			throw new QueryError(\`Expected operator, got \${opTok.value}\`);
		}
		const right = this.parseOperand();
		return { kind: "cmp", op: opTok.value as CmpOp, left, right };
	}

	private parseLiteral(): SqlValue {
		const t = this.next();
		if (t.type === "NUMBER") return Number(t.value);
		if (t.type === "STRING") return t.value;
		if (t.type === "KW" && t.value === "NULL") return null;
		if (t.type === "KW" && t.value === "TRUE") return true;
		if (t.type === "KW" && t.value === "FALSE") return false;
		throw new QueryError(\`Expected literal, got \${t.value}\`);
	}

	private parseOperand(): Operand {
		const t = this.next();
		if (t.type === "NUMBER") return { kind: "lit", value: Number(t.value) };
		if (t.type === "STRING") return { kind: "lit", value: t.value };
		if (t.type === "KW" && t.value === "NULL")
			return { kind: "lit", value: null };
		if (t.type === "KW" && t.value === "TRUE")
			return { kind: "lit", value: true };
		if (t.type === "KW" && t.value === "FALSE")
			return { kind: "lit", value: false };
		if (t.type === "IDENT") return { kind: "col", name: t.value };
		throw new QueryError(\`Expected operand, got \${t.value}\`);
	}
}

export function parseSelect(sql: string): SelectQuery {
	return new Parser(tokenize(sql)).parseQuery();
}
`;

const REF_STORAGE = `import { QueryError, type Row, type SqlValue } from "./types.ts";

export interface TableSchema {
	name: string;
	columns: string[];
	indexedColumns: Set<string>;
}

interface StoredRow {
	id: number;
	data: Row;
}

interface StoredTable {
	schema: TableSchema;
	nextId: number;
	rows: StoredRow[];
	indexes: Map<string, Map<SqlValue, Map<number, StoredRow>>>;
}

export class DatabaseStorage {
	private tables = new Map<string, StoredTable>();

	createTable(
		name: string,
		columns: string[],
		indexedColumns: string[] = [],
	): void {
		if (this.tables.has(name)) {
			throw new QueryError(\`Table already exists: \${name}\`);
		}
		const indexes = new Map<string, Map<SqlValue, Map<number, StoredRow>>>();
		for (const col of indexedColumns) {
			indexes.set(col, new Map());
		}
		this.tables.set(name, {
			schema: {
				name,
				columns: [...columns],
				indexedColumns: new Set(indexedColumns),
			},
			nextId: 1,
			rows: [],
			indexes,
		});
	}

	getTableColumns(name: string): string[] {
		const tbl = this.tables.get(name);
		if (!tbl) throw new QueryError(\`Unknown table: \${name}\`);
		return [...tbl.schema.columns];
	}

	private indexAdd(tbl: StoredTable, stored: StoredRow): void {
		for (const [col, map] of tbl.indexes) {
			const val = stored.data[col] ?? null;
			let bucket = map.get(val);
			if (!bucket) {
				bucket = new Map();
				map.set(val, bucket);
			}
			bucket.set(stored.id, stored);
		}
	}

	private indexRemove(tbl: StoredTable, stored: StoredRow): void {
		for (const [col, map] of tbl.indexes) {
			const val = stored.data[col] ?? null;
			const bucket = map.get(val);
			if (bucket) {
				bucket.delete(stored.id);
				if (bucket.size === 0) map.delete(val);
			}
		}
	}

	insert(tableName: string, row: Row): void {
		const tbl = this.tables.get(tableName);
		if (!tbl) throw new QueryError(\`Unknown table: \${tableName}\`);
		const normalized: Row = {};
		for (const col of tbl.schema.columns) {
			normalized[col] = row[col] ?? null;
		}
		const stored: StoredRow = { id: tbl.nextId++, data: normalized };
		tbl.rows.push(stored);
		this.indexAdd(tbl, stored);
	}

	update(
		tableName: string,
		predicate: (row: Row) => boolean,
		patch: Partial<Row>,
	): number {
		const tbl = this.tables.get(tableName);
		if (!tbl) throw new QueryError(\`Unknown table: \${tableName}\`);
		let count = 0;
		for (const stored of tbl.rows) {
			if (!predicate({ ...stored.data })) continue;
			this.indexRemove(tbl, stored);
			for (const [k, v] of Object.entries(patch)) {
				if (v !== undefined) stored.data[k] = v;
			}
			this.indexAdd(tbl, stored);
			count++;
		}
		return count;
	}

	delete(tableName: string, predicate: (row: Row) => boolean): number {
		const tbl = this.tables.get(tableName);
		if (!tbl) throw new QueryError(\`Unknown table: \${tableName}\`);
		const kept: StoredRow[] = [];
		let deleted = 0;
		for (const stored of tbl.rows) {
			if (predicate({ ...stored.data })) {
				this.indexRemove(tbl, stored);
				deleted++;
			} else {
				kept.push(stored);
			}
		}
		tbl.rows = kept;
		return deleted;
	}

	scan(tableName: string): Row[] {
		const tbl = this.tables.get(tableName);
		if (!tbl) throw new QueryError(\`Unknown table: \${tableName}\`);
		return tbl.rows.map((r) => ({ ...r.data }));
	}

	lookupIndexed(
		tableName: string,
		column: string,
		value: SqlValue,
	): Row[] | null {
		const tbl = this.tables.get(tableName);
		if (!tbl) throw new QueryError(\`Unknown table: \${tableName}\`);
		const idx = tbl.indexes.get(column);
		if (!idx) return null;
		const bucket = idx.get(value);
		if (!bucket) return [];
		return [...bucket.values()].map((r) => ({ ...r.data }));
	}
}
`;

const REF_EXECUTOR = `import type { DatabaseStorage } from "./storage.ts";
import {
	type AggFn,
	type CmpOp,
	type Expr,
	type Operand,
	QueryError,
	type Row,
	type SelectQuery,
	type SqlValue,
	type TriBool,
} from "./types.ts";

interface QualifiedRow {
	sources: Map<string, Row>;
	outAliases?: Row;
}

function resolveColumn(name: string, qrow: QualifiedRow): SqlValue {
	if (qrow.outAliases && Object.prototype.hasOwnProperty.call(qrow.outAliases, name)) {
		return qrow.outAliases[name] ?? null;
	}
	if (name.includes(".")) {
		const [tbl, col] = name.split(".", 2);
		const src = tbl ? qrow.sources.get(tbl) : undefined;
		if (!src || !col) return null;
		return src[col] ?? null;
	}
	const matches: SqlValue[] = [];
	let matchedCount = 0;
	for (const src of qrow.sources.values()) {
		if (Object.prototype.hasOwnProperty.call(src, name)) {
			matchedCount++;
			matches.push(src[name] ?? null);
		}
	}
	if (matchedCount > 1) {
		throw new QueryError(\`Ambiguous column reference: \${name}\`);
	}
	return matchedCount === 1 ? (matches[0] ?? null) : null;
}

function cmpTri(op: CmpOp, l: SqlValue, r: SqlValue): TriBool {
	if (l === null || r === null) return null;
	switch (op) {
		case "=":
			return l === r;
		case "!=":
			return l !== r;
		case "<":
			return l < r;
		case "<=":
			return l <= r;
		case ">":
			return l > r;
		case ">=":
			return l >= r;
	}
}

function evalOperand(op: Operand, qrow: QualifiedRow): SqlValue {
	return op.kind === "lit" ? op.value : resolveColumn(op.name, qrow);
}

function computeAggregate(
	fn: AggFn,
	arg: string,
	groupRows: QualifiedRow[],
	distinct = false,
): SqlValue {
	if (fn === "COUNT") {
		if (arg === "*") return groupRows.length;
		const seen = new Set<SqlValue>();
		let count = 0;
		for (const r of groupRows) {
			const v = resolveColumn(arg, r);
			if (v !== null) {
				if (distinct) seen.add(v);
				else count++;
			}
		}
		return distinct ? seen.size : count;
	}
	const nums: SqlValue[] = [];
	for (const r of groupRows) {
		const v = resolveColumn(arg, r);
		if (v !== null) nums.push(v);
	}
	if (nums.length === 0) return null;
	if (fn === "SUM" || fn === "AVG") {
		let sum = 0;
		for (const v of nums) sum += Number(v);
		return fn === "SUM" ? sum : sum / nums.length;
	}
	let best = nums[0]!;
	for (let i = 1; i < nums.length; i++) {
		const v = nums[i]!;
		if (fn === "MIN" && v < best) best = v;
		if (fn === "MAX" && v > best) best = v;
	}
	return best;
}

function likeToRegex(pattern: string): RegExp {
	let rx = "^";
	for (const ch of pattern) {
		if (ch === "%") rx += ".*";
		else if (ch === "_") rx += ".";
		else rx += ch.replace(/[.*+?^$()|[\\]\\\\{}]/g, "\\\\$&");
	}
	rx += "$";
	return new RegExp(rx, "s");
}

function negateTri(v: TriBool, negated: boolean): TriBool {
	if (!negated) return v;
	return v === null ? null : !v;
}

function evalTri(
	expr: Expr,
	qrow: QualifiedRow,
	groupRows?: QualifiedRow[],
): TriBool {
	if (expr.kind === "and") {
		const l = evalTri(expr.left, qrow, groupRows);
		if (l === false) return false;
		const r = evalTri(expr.right, qrow, groupRows);
		if (r === false) return false;
		if (l === null || r === null) return null;
		return true;
	}
	if (expr.kind === "or") {
		const l = evalTri(expr.left, qrow, groupRows);
		if (l === true) return true;
		const r = evalTri(expr.right, qrow, groupRows);
		if (r === true) return true;
		if (l === null || r === null) return null;
		return false;
	}
	if (expr.kind === "not") {
		const inner = evalTri(expr.inner, qrow, groupRows);
		return inner === null ? null : !inner;
	}
	if (expr.kind === "is_null") {
		const val = resolveColumn(expr.col, qrow);
		return expr.negated ? val !== null : val === null;
	}
	if (expr.kind === "in") {
		const lv = evalOperand(expr.left, qrow);
		if (lv === null) return null;
		let sawNull = false;
		for (const item of expr.values) {
			const rv = evalOperand(item, qrow);
			if (rv === null) {
				sawNull = true;
			} else if (lv === rv) {
				return negateTri(true, expr.negated);
			}
		}
		return sawNull ? null : negateTri(false, expr.negated);
	}
	if (expr.kind === "between") {
		const lv = evalOperand(expr.left, qrow);
		const lo = evalOperand(expr.low, qrow);
		const hi = evalOperand(expr.high, qrow);
		const ge = cmpTri(">=", lv, lo);
		const le = cmpTri("<=", lv, hi);
		let res: TriBool;
		if (ge === false || le === false) res = false;
		else if (ge === null || le === null) res = null;
		else res = true;
		return negateTri(res, expr.negated);
	}
	if (expr.kind === "like") {
		const lv = evalOperand(expr.left, qrow);
		if (lv === null) return null;
		return negateTri(likeToRegex(expr.pattern).test(String(lv)), expr.negated);
	}
	if (expr.kind === "agg_cmp") {
		if (!groupRows)
			throw new QueryError("Aggregate comparison requires grouped context");
		const v = computeAggregate(expr.fn, expr.arg, groupRows, expr.distinct);
		return cmpTri(expr.op, v, expr.value);
	}
	return cmpTri(
		expr.op,
		evalOperand(expr.left, qrow),
		evalOperand(expr.right, qrow),
	);
}

function flattenRow(qrow: QualifiedRow, baseKeyOrder: string[]): Row {
	const out: Row = {};
	for (const srcKey of baseKeyOrder) {
		const src = qrow.sources.get(srcKey);
		if (!src) continue;
		for (const [k, v] of Object.entries(src)) {
			if (!Object.prototype.hasOwnProperty.call(out, k)) {
				out[k] = v;
			}
			out[\`\${srcKey}.\${k}\`] = v;
		}
	}
	return out;
}

function tryBaseScan(storage: DatabaseStorage, q: SelectQuery): Row[] {
	if (q.where?.kind === "cmp" && q.where.op === "=") {
		const { left, right } = q.where;
		const colOp = left.kind === "col" ? left : right.kind === "col" ? right : null;
		const litOp = left.kind === "lit" ? left : right.kind === "lit" ? right : null;
		if (colOp && litOp) {
			const bareCol = colOp.name.includes(".")
				? colOp.name.split(".")[1]!
				: colOp.name;
			const indexed = storage.lookupIndexed(q.from, bareCol, litOp.value);
			if (
				indexed !== null &&
				(q.joins.length === 0 ||
					!colOp.name.includes(".") ||
					colOp.name.startsWith(\`\${q.fromAlias ?? q.from}.\`))
			) {
				return indexed;
			}
		}
	}
	return storage.scan(q.from);
}

export function executeQuery(storage: DatabaseStorage, q: SelectQuery): Row[] {
	const baseKey = q.fromAlias ?? q.from;
	const sourceOrder = [baseKey];
	const initialRows = tryBaseScan(storage, q);
	let working: QualifiedRow[] = initialRows.map((r) => ({
		sources: new Map([[baseKey, r]]),
	}));

	for (const join of q.joins) {
		const joinKey = join.alias ?? join.table;
		sourceOrder.push(joinKey);
		const rightRows = storage.scan(join.table);
		const rightCols = storage.getTableColumns(join.table);
		const nullRight: Row = {};
		for (const c of rightCols) nullRight[c] = null;

		const next: QualifiedRow[] = [];
		for (const leftRow of working) {
			let matchedAny = false;
			for (const r of rightRows) {
				const combined: QualifiedRow = {
					sources: new Map(leftRow.sources),
				};
				combined.sources.set(joinKey, r);
				if (evalTri(join.on, combined) === true) {
					matchedAny = true;
					next.push(combined);
				}
			}
			if (!matchedAny && join.type === "LEFT") {
				const combined: QualifiedRow = {
					sources: new Map(leftRow.sources),
				};
				combined.sources.set(joinKey, { ...nullRight });
				next.push(combined);
			}
		}
		working = next;
	}

	if (q.where) {
		working = working.filter((r) => evalTri(q.where!, r) === true);
	}

	const hasAgg =
		q.select.some((s) => s.kind === "agg") ||
		q.groupBy.length > 0 ||
		Boolean(q.having);
	let resultRows: Array<{ row: Row; orderSource: QualifiedRow }> = [];

	if (hasAgg) {
		const groups = new Map<string, QualifiedRow[]>();
		if (q.groupBy.length === 0) {
			groups.set("__all__", working);
		} else {
			for (const qrow of working) {
				const keyParts = q.groupBy.map((col) => resolveColumn(col, qrow));
				const gKey = JSON.stringify(keyParts);
				const arr = groups.get(gKey) ?? [];
				arr.push(qrow);
				groups.set(gKey, arr);
			}
		}

		for (const groupRows of groups.values()) {
			const rep: QualifiedRow = groupRows[0] ?? { sources: new Map() };
			if (q.having && evalTri(q.having, rep, groupRows) !== true) {
				continue;
			}
			const out: Row = {};
			for (const item of q.select) {
				if (item.kind === "column") {
					out[item.alias ?? item.column] = resolveColumn(item.column, rep);
				} else if (item.kind === "agg") {
					const defName = \`\${item.fn}(\${item.distinct ? "DISTINCT " : ""}\${item.arg})\`;
					out[item.alias ?? defName] = computeAggregate(
						item.fn,
						item.arg,
						groupRows,
						item.distinct,
					);
				} else {
					Object.assign(out, flattenRow(rep, sourceOrder));
				}
			}
			resultRows.push({
				row: out,
				orderSource: { sources: rep.sources, outAliases: out },
			});
		}
	} else {
		resultRows = working.map((qrow) => {
			const out: Row = {};
			for (const item of q.select) {
				if (item.kind === "wildcard") {
					Object.assign(out, flattenRow(qrow, sourceOrder));
				} else if (item.kind === "column") {
					out[item.alias ?? item.column] = resolveColumn(item.column, qrow);
				}
			}
			return {
				row: out,
				orderSource: { sources: qrow.sources, outAliases: out },
			};
		});
	}

	if (q.distinct) {
		const seen = new Set<string>();
		resultRows = resultRows.filter(({ row }) => {
			const keys = Object.keys(row).sort();
			const sig = JSON.stringify(keys.map((k) => [k, row[k] ?? null]));
			if (seen.has(sig)) return false;
			seen.add(sig);
			return true;
		});
	}

	if (q.orderBy.length > 0) {
		resultRows.sort((a, b) => {
			for (const ob of q.orderBy) {
				const av = resolveColumn(ob.key, a.orderSource);
				const bv = resolveColumn(ob.key, b.orderSource);
				if (av === bv) continue;
				if (av === null) return 1;
				if (bv === null) return -1;
				const cmp = av < bv ? -1 : 1;
				return ob.direction === "ASC" ? cmp : -cmp;
			}
			return 0;
		});
	}

	const rowsOnly = resultRows.map((r) => r.row);
	const off = q.offset ?? 0;
	const end = q.limit !== undefined ? off + q.limit : undefined;
	return rowsOnly.slice(off, end);
}
`;

export const QUERY_STARTER_FILES: Record<string, string> = {
	"tsconfig.json": TSCONFIG,
	"src/types.ts": STARTER_TYPES,
	"src/lexer.ts": STARTER_LEXER,
	"src/parser.ts": STARTER_PARSER,
	"src/storage.ts": STARTER_STORAGE,
	"src/executor.ts": STARTER_EXECUTOR,
	"src/index.ts": STARTER_INDEX,
	"test/starter.test.ts": STARTER_TEST,
};

export const QUERY_REFERENCE_FILES: Record<string, string> = {
	"tsconfig.json": TSCONFIG,
	"src/types.ts": STARTER_TYPES,
	"src/lexer.ts": REF_LEXER,
	"src/parser.ts": REF_PARSER,
	"src/storage.ts": REF_STORAGE,
	"src/executor.ts": REF_EXECUTOR,
	"src/index.ts": STARTER_INDEX,
};

export const QUERY_REF_TEST = `import { describe, expect, test } from "bun:test";
import { QueryEngine, QueryError } from "../src/index.ts";

describe("query engine full edge suite", () => {
	test("handles IN, NOT IN with NULL, BETWEEN, LIKE, DISTINCT, COUNT(DISTINCT), and 3-way joins", () => {
		const qe = new QueryEngine();
		qe.storage.createTable("items", ["id", "tag", "score", "note"], ["tag"]);
		qe.storage.insert("items", { id: 1, tag: "a", score: 10, note: "it's 100% ok" });
		qe.storage.insert("items", { id: 2, tag: null, score: 20, note: "a.b" });
		qe.storage.insert("items", { id: 3, tag: "a", score: 30, note: "other" });

		expect(qe.query("SELECT id FROM items WHERE note = 'it''s 100% ok'")).toEqual([{ id: 1 }]);
		expect(qe.query("SELECT DISTINCT tag FROM items ORDER BY tag ASC")).toEqual([{ tag: "a" }, { tag: null }]);
		expect(qe.query("SELECT COUNT(DISTINCT tag) AS d FROM items")).toEqual([{ d: 1 }]);
		expect(qe.query("SELECT id FROM items WHERE id NOT IN (1, NULL)")).toEqual([]);
		expect(qe.query("SELECT id FROM items WHERE score BETWEEN 10 AND 20 ORDER BY id ASC")).toEqual([{ id: 1 }, { id: 2 }]);
		expect(qe.query("SELECT id FROM items WHERE note LIKE 'a.b'")).toEqual([{ id: 2 }]);
		expect(() => qe.query("SELECT id FROM items u GARBAGE")).toThrow(QueryError);
	});
});
`;

const CORE_CHECKS = `
check("executes multi-char operators (<>, !=, <=, >=), escaped quotes, and negative decimals", () => {
  const qe = new QueryEngine();
  qe.storage.createTable("t", ["id", "delta", "note"]);
  qe.storage.insert("t", { id: 1, delta: -5.5, note: "a'b" });
  qe.storage.insert("t", { id: 2, delta: 10, note: "other" });
  expect(qe.query("SELECT id FROM t WHERE delta <= -5 AND note = 'a''b' AND id <> 9")).toEqual([{ id: 1 }]);
});
check("parses AND higher precedence than OR", () => {
  const qe = new QueryEngine();
  qe.storage.createTable("t", ["a", "b", "c"]);
  qe.storage.insert("t", { a: 1, b: 0, c: 0 });
  expect(qe.query("SELECT a FROM t WHERE a = 1 OR b = 1 AND c = 1")).toEqual([{ a: 1 }]);
});
check("INNER JOIN combines matching rows", () => {
  const qe = new QueryEngine();
  qe.storage.createTable("u", ["id", "name"]);
  qe.storage.createTable("o", ["oid", "uid"]);
  qe.storage.insert("u", { id: 1, name: "Ada" });
  qe.storage.insert("u", { id: 2, name: "Bob" });
  qe.storage.insert("o", { oid: 10, uid: 1 });
  expect(qe.query("SELECT u.name, o.oid FROM u INNER JOIN o ON u.id = o.uid")).toEqual([{ "u.name": "Ada", "o.oid": 10 }]);
});
check("GROUP BY + COUNT(*) + SUM", () => {
  const qe = new QueryEngine();
  qe.storage.createTable("o", ["uid", "amt"]);
  qe.storage.insert("o", { uid: 1, amt: 10 });
  qe.storage.insert("o", { uid: 1, amt: 20 });
  qe.storage.insert("o", { uid: 2, amt: 5 });
  const rows = qe.query("SELECT uid, COUNT(*) AS c, SUM(amt) AS total FROM o GROUP BY uid ORDER BY uid ASC");
  expect(rows).toEqual([{ uid: 1, c: 2, total: 30 }, { uid: 2, c: 1, total: 5 }]);
});
check("ORDER BY DESC + LIMIT + OFFSET", () => {
  const qe = new QueryEngine();
  qe.storage.createTable("t", ["id"]);
  qe.storage.insert("t", { id: 1 });
  qe.storage.insert("t", { id: 2 });
  qe.storage.insert("t", { id: 3 });
  expect(qe.query("SELECT id FROM t ORDER BY id DESC LIMIT 1 OFFSET 1")).toEqual([{ id: 2 }]);
});
check("secondary index stays consistent after update and delete", () => {
  const qe = new QueryEngine();
  qe.storage.createTable("u", ["id", "role"], ["role"]);
  qe.storage.insert("u", { id: 1, role: "admin" });
  qe.storage.update("u", (r) => r.id === 1, { role: "user" });
  expect(qe.storage.lookupIndexed("u", "role", "admin")).toEqual([]);
  expect(qe.storage.lookupIndexed("u", "role", "user")?.length).toBe(1);
});
`;

const EDGE_CHECKS = `
check("three-valued SQL NOT over NULL excludes NULL", () => {
  const qe = new QueryEngine();
  qe.storage.createTable("t", ["id", "x"]);
  qe.storage.insert("t", { id: 1, x: null });
  qe.storage.insert("t", { id: 2, x: 5 });
  qe.storage.insert("t", { id: 3, x: 9 });
  expect(qe.query("SELECT id FROM t WHERE NOT (x = 5) ORDER BY id ASC")).toEqual([{ id: 3 }]);
});
check("three-valued OR(TRUE, NULL) is TRUE and AND(FALSE, NULL) is FALSE", () => {
  const qe = new QueryEngine();
  qe.storage.createTable("t", ["id", "x"]);
  qe.storage.insert("t", { id: 1, x: null });
  expect(qe.query("SELECT id FROM t WHERE id = 1 OR x = 5")).toEqual([{ id: 1 }]);
  expect(qe.query("SELECT id FROM t WHERE id = 9 AND x = 5")).toEqual([]);
});
check("IS NULL and IS NOT NULL filter accurately", () => {
  const qe = new QueryEngine();
  qe.storage.createTable("t", ["id", "x"]);
  qe.storage.insert("t", { id: 1, x: null });
  qe.storage.insert("t", { id: 2, x: 0 });
  expect(qe.query("SELECT id FROM t WHERE x IS NULL")).toEqual([{ id: 1 }]);
  expect(qe.query("SELECT id FROM t WHERE x IS NOT NULL")).toEqual([{ id: 2 }]);
});
check("parenthesized boolean expressions override default precedence", () => {
  const qe = new QueryEngine();
  qe.storage.createTable("t", ["id", "a", "b"]);
  qe.storage.insert("t", { id: 1, a: 1, b: 0 });
  qe.storage.insert("t", { id: 2, a: 0, b: 1 });
  expect(qe.query("SELECT id FROM t WHERE (a = 1 OR b = 1) AND b = 0")).toEqual([{ id: 1 }]);
});
check("SELECT DISTINCT deduplicates rows including NULL values cleanly", () => {
  const qe = new QueryEngine();
  qe.storage.createTable("t", ["tag"]);
  qe.storage.insert("t", { tag: "b" });
  qe.storage.insert("t", { tag: "a" });
  qe.storage.insert("t", { tag: "b" });
  qe.storage.insert("t", { tag: null });
  qe.storage.insert("t", { tag: null });
  expect(qe.query("SELECT DISTINCT tag FROM t ORDER BY tag ASC")).toEqual([{ tag: "a" }, { tag: "b" }, { tag: null }]);
});
check("COUNT(DISTINCT col) ignores NULLs and deduplicates non-null values", () => {
  const qe = new QueryEngine();
  qe.storage.createTable("t", ["g", "v"]);
  qe.storage.insert("t", { g: "x", v: 10 });
  qe.storage.insert("t", { g: "x", v: 10 });
  qe.storage.insert("t", { g: "x", v: 20 });
  qe.storage.insert("t", { g: "x", v: null });
  expect(qe.query("SELECT COUNT(DISTINCT v) AS d FROM t")).toEqual([{ d: 2 }]);
});
check("IN and NOT IN obey SQL three-valued NULL semantics", () => {
  const qe = new QueryEngine();
  qe.storage.createTable("t", ["id", "v"]);
  qe.storage.insert("t", { id: 1, v: 1 });
  qe.storage.insert("t", { id: 2, v: 2 });
  qe.storage.insert("t", { id: 3, v: null });
  expect(qe.query("SELECT id FROM t WHERE v IN (1, NULL)")).toEqual([{ id: 1 }]);
  expect(qe.query("SELECT id FROM t WHERE v NOT IN (1, 3)")).toEqual([{ id: 2 }]);
  expect(qe.query("SELECT id FROM t WHERE v NOT IN (1, NULL)")).toEqual([]);
});
check("BETWEEN handles inclusive bounds, NOT BETWEEN, and NULL", () => {
  const qe = new QueryEngine();
  qe.storage.createTable("t", ["id", "v"]);
  qe.storage.insert("t", { id: 1, v: 10 });
  qe.storage.insert("t", { id: 2, v: 15 });
  qe.storage.insert("t", { id: 3, v: 25 });
  qe.storage.insert("t", { id: 4, v: null });
  expect(qe.query("SELECT id FROM t WHERE v BETWEEN 10 AND 15 ORDER BY id ASC")).toEqual([{ id: 1 }, { id: 2 }]);
  expect(qe.query("SELECT id FROM t WHERE v NOT BETWEEN 10 AND 15 ORDER BY id ASC")).toEqual([{ id: 3 }]);
});
check("LIKE supports % and _ wildcards while escaping regex metacharacters", () => {
  const qe = new QueryEngine();
  qe.storage.createTable("t", ["id", "s"]);
  qe.storage.insert("t", { id: 1, s: "foo.bar" });
  qe.storage.insert("t", { id: 2, s: "fooXbar" });
  qe.storage.insert("t", { id: 3, s: "foo[1]baz" });
  qe.storage.insert("t", { id: 4, s: null });
  expect(qe.query("SELECT id FROM t WHERE s LIKE 'foo.bar'")).toEqual([{ id: 1 }]);
  expect(qe.query("SELECT id FROM t WHERE s LIKE 'foo_b%' ORDER BY id ASC")).toEqual([{ id: 1 }, { id: 2 }]);
  expect(qe.query("SELECT id FROM t WHERE s NOT LIKE 'foo.%' ORDER BY id ASC")).toEqual([{ id: 2 }, { id: 3 }]);
});
check("3-table chained INNER + LEFT JOIN with GROUP BY HAVING", () => {
  const qe = new QueryEngine();
  qe.storage.createTable("users", ["id", "name"]);
  qe.storage.createTable("orders", ["oid", "uid"]);
  qe.storage.createTable("items", ["oid", "price"]);
  qe.storage.insert("users", { id: 1, name: "Ada" });
  qe.storage.insert("users", { id: 2, name: "Bob" });
  qe.storage.insert("orders", { oid: 10, uid: 1 });
  qe.storage.insert("items", { oid: 10, price: 40 });
  qe.storage.insert("items", { oid: 10, price: 60 });
  const rows = qe.query("SELECT u.name, COUNT(i.price) AS n, SUM(i.price) AS tot FROM users u LEFT JOIN orders o ON u.id = o.uid LEFT JOIN items i ON o.oid = i.oid GROUP BY u.name HAVING COUNT(i.price) >= 0 ORDER BY u.name ASC");
  expect(rows).toEqual([
    { "u.name": "Ada", n: 2, tot: 100 },
    { "u.name": "Bob", n: 0, tot: null },
  ]);
});
check("LEFT JOIN pads unmatched rows and COUNT(col) skips nulls", () => {
  const qe = new QueryEngine();
  qe.storage.createTable("u", ["id", "name"]);
  qe.storage.createTable("o", ["oid", "uid", "amt"]);
  qe.storage.insert("u", { id: 1, name: "Ada" });
  qe.storage.insert("u", { id: 2, name: "Bob" });
  qe.storage.insert("o", { oid: 10, uid: 1, amt: null });
  const rows = qe.query("SELECT u.name, o.oid, COUNT(o.amt) AS cnt FROM u LEFT JOIN o ON u.id = o.uid GROUP BY u.name, o.oid ORDER BY u.name ASC");
  expect(rows).toEqual([
    { "u.name": "Ada", "o.oid": 10, cnt: 0 },
    { "u.name": "Bob", "o.oid": null, cnt: 0 },
  ]);
});
check("COUNT(*), AVG, MIN, MAX skip nulls cleanly", () => {
  const qe = new QueryEngine();
  qe.storage.createTable("s", ["g", "v"]);
  qe.storage.insert("s", { g: "a", v: 10 });
  qe.storage.insert("s", { g: "a", v: null });
  qe.storage.insert("s", { g: "a", v: 20 });
  const rows = qe.query("SELECT COUNT(*) AS all_cnt, COUNT(v) AS val_cnt, AVG(v) AS avg_v, MIN(v) AS min_v, MAX(v) AS max_v FROM s");
  expect(rows).toEqual([{ all_cnt: 3, val_cnt: 2, avg_v: 15, min_v: 10, max_v: 20 }]);
});
check("un-grouped aggregate on 0 rows vs grouped aggregate on 0 rows", () => {
  const qe = new QueryEngine();
  qe.storage.createTable("s", ["g", "v"]);
  expect(qe.query("SELECT COUNT(*) AS c, SUM(v) AS s FROM s")).toEqual([{ c: 0, s: null }]);
  expect(qe.query("SELECT g, COUNT(*) AS c FROM s GROUP BY g")).toEqual([]);
});
check("HAVING filters groups after aggregation", () => {
  const qe = new QueryEngine();
  qe.storage.createTable("s", ["g", "v"]);
  qe.storage.insert("s", { g: "a", v: 10 });
  qe.storage.insert("s", { g: "b", v: 50 });
  qe.storage.insert("s", { g: "b", v: 60 });
  const rows = qe.query("SELECT g, SUM(v) AS total FROM s GROUP BY g HAVING SUM(v) > 100");
  expect(rows).toEqual([{ g: "b", total: 110 }]);
});
check("ORDER BY places NULLs last on both ASC and DESC", () => {
  const qe = new QueryEngine();
  qe.storage.createTable("t", ["id", "v"]);
  qe.storage.insert("t", { id: 1, v: null });
  qe.storage.insert("t", { id: 2, v: 5 });
  qe.storage.insert("t", { id: 3, v: 2 });
  expect(qe.query("SELECT id FROM t ORDER BY v ASC")).toEqual([{ id: 3 }, { id: 2 }, { id: 1 }]);
  expect(qe.query("SELECT id FROM t ORDER BY v DESC")).toEqual([{ id: 2 }, { id: 3 }, { id: 1 }]);
});
check("ORDER BY supports multiple keys", () => {
  const qe = new QueryEngine();
  qe.storage.createTable("t", ["g", "id"]);
  qe.storage.insert("t", { g: 1, id: 20 });
  qe.storage.insert("t", { g: 1, id: 10 });
  qe.storage.insert("t", { g: 2, id: 5 });
  expect(qe.query("SELECT g, id FROM t ORDER BY g ASC, id ASC")).toEqual([{ g: 1, id: 10 }, { g: 1, id: 20 }, { g: 2, id: 5 }]);
});
check("delete removes rows from secondary hash index", () => {
  const qe = new QueryEngine();
  qe.storage.createTable("t", ["id", "k"], ["k"]);
  qe.storage.insert("t", { id: 1, k: "alpha" });
  qe.storage.insert("t", { id: 2, k: "alpha" });
  qe.storage.delete("t", (r) => r.id === 1);
  expect(qe.storage.lookupIndexed("t", "k", "alpha")).toEqual([{ id: 2, k: "alpha" }]);
});
check("negative decimal literals and escaped single quotes work end to end", () => {
  const qe = new QueryEngine();
  qe.storage.createTable("t", ["id", "delta", "msg"]);
  qe.storage.insert("t", { id: 1, delta: -12.5, msg: "can't stop" });
  expect(qe.query("SELECT id FROM t WHERE delta = -12.5 AND msg = 'can''t stop'")).toEqual([{ id: 1 }]);
});
check("ambiguous unqualified column across joined tables throws QueryError", () => {
  const qe = new QueryEngine();
  qe.storage.createTable("a", ["id"]);
  qe.storage.createTable("b", ["id"]);
  qe.storage.insert("a", { id: 1 });
  qe.storage.insert("b", { id: 1 });
  expect(() => qe.query("SELECT id FROM a INNER JOIN b ON a.id = b.id")).toThrow(QueryError);
});
check("parser rejects trailing garbage tokens with QueryError", () => {
  const qe = new QueryEngine();
  qe.storage.createTable("a", ["id"]);
  expect(() => qe.query("SELECT id FROM a u GARBAGE")).toThrow(QueryError);
});
`;

export const deepQueryPlannerTask: EvalTask = {
	id: "deep-query-planner",
	category: "implement",
	title: "SQL engine with DISTINCT, predicates, 3-way joins & hash indexes",
	seedArchetype: "nora",
	timeoutMs: 360_000,
	prompt: [
		"Harden and complete the multi-file TypeScript SQL query engine (`src/types.ts`, `src/lexer.ts`, `src/parser.ts`, `src/storage.ts`, `src/executor.ts`, `src/index.ts`, and `test/`).",
		"",
		"Engineering requirements & reported issues to resolve:",
		"1. `src/lexer.ts`: Escaped single quotes (`''` / backslash), negative decimal numbers (`-12.5`), and two-character operators (`!=`, `<>`, `<=`, `>=`) are currently mishandled.",
		"2. `src/parser.ts`: Support standard boolean precedence (`NOT` > `AND` > `OR`) with parentheses, table aliases (optional `AS`), multi-table `INNER` and `LEFT JOIN ... ON`, `IS NULL` / `IS NOT NULL`, `[NOT] IN (...)`, `[NOT] BETWEEN ... AND ...`, `[NOT] LIKE '...'`, `SELECT DISTINCT`, `COUNT(DISTINCT col)`, multi-column `GROUP BY`, `HAVING` aggregate comparisons, multi-key `ORDER BY ... ASC|DESC`, `LIMIT`, `OFFSET`, and reject malformed/trailing tokens with `QueryError`.",
		"3. `src/storage.ts`: Secondary hash indexes currently leak stale or deleted rows after `update()` and `delete()`. Keep indexes strictly consistent across all mutations.",
		"4. `src/executor.ts`:",
		"   - Enforce three-valued SQL `NULL` semantics across `WHERE`, `HAVING`, `JOIN ON`, `NOT`, `IN`/`NOT IN`, `BETWEEN`, and `LIKE` (`NULL` comparisons evaluate to unknown and are rejected by filters; `NOT (x = 5)` and `x NOT IN (1, NULL)` must exclude `NULL`s!).",
		"   - Support `SELECT DISTINCT`, `COUNT(DISTINCT col)` ignoring `NULL`, multi-hop `INNER`/`LEFT` joins with ambiguous unqualified columns rejected via `QueryError`, zero-row aggregates vs grouped zero-row behavior, `%`/`_` wildcards in `LIKE` (escaping regex specials), and `ORDER BY` placing `NULL`s last on both `ASC` and `DESC`.",
		"5. Verification: Keep `src/` strictly typed (no `any`, `@ts-ignore`, or `@ts-expect-error`, clean `tsc --noEmit`), keep starter tests green, and add thorough regression tests in `test/`.",
	].join("\n"),
	setup(dir) {
		writeFiles(dir, QUERY_STARTER_FILES);
	},
	async grade(dir) {
		return gradeDeepTask(dir, {
			imports: `import { expect } from "bun:test";\nimport { DatabaseStorage, QueryEngine, QueryError, executeQuery, parseSelect, tokenize } from ${JSON.stringify(join(dir, "src/index.ts"))};`,
			coreChecksBody: CORE_CHECKS,
			edgeChecksBody: EDGE_CHECKS,
			starterTestRel: "test/starter.test.ts",
			starterFiles: QUERY_STARTER_FILES,
		});
	},
};
