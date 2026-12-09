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

const STARTER_TYPES = `export type BinOp = "+" | "-" | "*" | "=" | "<";

export type Expr =
	| { kind: "int"; value: number }
	| { kind: "bool"; value: boolean }
	| { kind: "str"; value: string }
	| { kind: "var"; name: string }
	| { kind: "pair"; left: Expr; right: Expr }
	| { kind: "list"; items: Expr[] }
	| { kind: "binop"; op: BinOp; left: Expr; right: Expr }
	| { kind: "if"; cond: Expr; thenBranch: Expr; elseBranch: Expr }
	| { kind: "fun"; param: string; body: Expr }
	| { kind: "app"; fn: Expr; arg: Expr }
	| { kind: "let"; name: string; value: Expr; body: Expr }
	| { kind: "letrec"; name: string; param: string; value: Expr; body: Expr };

export type Type =
	| { kind: "tcon"; name: "int" | "bool" | "string" }
	| { kind: "tvar"; id: string }
	| { kind: "tarrow"; from: Type; to: Type }
	| { kind: "tpair"; left: Type; right: Type }
	| { kind: "tlist"; elem: Type };

export interface Scheme {
	vars: string[];
	type: Type;
}

export type Value =
	| { kind: "int"; value: number }
	| { kind: "bool"; value: boolean }
	| { kind: "str"; value: string }
	| { kind: "pair"; left: Value; right: Value }
	| { kind: "list"; items: Value[] }
	| { kind: "closure"; param: string; body: Expr; env: Map<string, Value> }
	| { kind: "builtin"; name: string; args: Value[]; arity: number };

export class ParseError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "ParseError";
	}
}

export class TypeError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "TypeError";
	}
}

export class RuntimeError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "RuntimeError";
	}
}
`;

const STARTER_LEXER = `import { ParseError } from "./types.ts";

export type TokKind = "INT" | "BOOL" | "STR" | "KW" | "IDENT" | "SYM" | "EOF";

export interface Tok {
	kind: TokKind;
	value: string;
}

const KWS = new Set(["let", "rec", "in", "if", "then", "else", "fun", "true", "false"]);

export function tokenize(input: string): Tok[] {
	const out: Tok[] = [];
	let i = 0;
	while (i < input.length) {
		const ch = input[i]!;
		if (/\\s/.test(ch)) {
			i++;
			continue;
		}
		if (input.slice(i, i + 2) === "->") {
			out.push({ kind: "SYM", value: "->" });
			i += 2;
			continue;
		}
		if (ch === '"') {
			let s = "";
			i++;
			while (i < input.length && input[i] !== '"') {
				s += input[i]!;
				i++;
			}
			if (i >= input.length) throw new ParseError("Unterminated string literal");
			i++;
			out.push({ kind: "STR", value: s });
			continue;
		}
		if (/[0-9]/.test(ch)) {
			let num = "";
			while (i < input.length && /[0-9]/.test(input[i]!)) {
				num += input[i]!;
				i++;
			}
			out.push({ kind: "INT", value: num });
			continue;
		}
		if (/[a-zA-Z_]/.test(ch)) {
			let id = "";
			while (i < input.length && /[a-zA-Z0-9_]/.test(input[i]!)) {
				id += input[i]!;
				i++;
			}
			if (id === "true" || id === "false") out.push({ kind: "BOOL", value: id });
			else if (KWS.has(id)) out.push({ kind: "KW", value: id });
			else out.push({ kind: "IDENT", value: id });
			continue;
		}
		if ("()[]{},+-*=<>".includes(ch)) {
			out.push({ kind: "SYM", value: ch });
			i++;
			continue;
		}
		throw new ParseError(\`Unexpected char: \${ch}\`);
	}
	out.push({ kind: "EOF", value: "" });
	return out;
}
`;

const STARTER_PARSER = `import { tokenize, type Tok } from "./lexer.ts";
import { type BinOp, type Expr, ParseError } from "./types.ts";

class Parser {
	private tokens: Tok[];
	private pos = 0;

	constructor(tokens: Tok[]) {
		this.tokens = tokens;
	}

	private peek(): Tok {
		return this.tokens[this.pos] ?? { kind: "EOF", value: "" };
	}

	private next(): Tok {
		const t = this.peek();
		this.pos++;
		return t;
	}

	private match(kind: Tok["kind"], value?: string): boolean {
		const t = this.peek();
		if (t.kind === kind && (value === undefined || t.value === value)) {
			this.pos++;
			return true;
		}
		return false;
	}

	private expect(kind: Tok["kind"], value?: string): Tok {
		const t = this.peek();
		if (t.kind !== kind || (value !== undefined && t.value !== value)) {
			throw new ParseError(\`Expected \${value ?? kind}, got \${t.value || t.kind}\`);
		}
		this.pos++;
		return t;
	}

	parseProgram(): Expr {
		const expr = this.parseExpr();
		if (this.peek().kind !== "EOF") {
			throw new ParseError(\`Unexpected token: \${this.peek().value}\`);
		}
		return expr;
	}

	private parseExpr(): Expr {
		if (this.match("KW", "let")) {
			const isRec = this.match("KW", "rec");
			const name = this.expect("IDENT").value;
			if (isRec) {
				const param = this.expect("IDENT").value;
				this.expect("SYM", "=");
				const value = this.parseExpr();
				this.expect("KW", "in");
				const body = this.parseExpr();
				return { kind: "letrec", name, param, value, body };
			}
			this.expect("SYM", "=");
			const value = this.parseExpr();
			this.expect("KW", "in");
			const body = this.parseExpr();
			return { kind: "let", name, value, body };
		}
		if (this.match("KW", "if")) {
			const cond = this.parseExpr();
			this.expect("KW", "then");
			const thenBranch = this.parseExpr();
			this.expect("KW", "else");
			const elseBranch = this.parseExpr();
			return { kind: "if", cond, thenBranch, elseBranch };
		}
		if (this.match("KW", "fun")) {
			const param = this.expect("IDENT").value;
			this.expect("SYM", "->");
			const body = this.parseExpr();
			return { kind: "fun", param, body };
		}
		return this.parseFlatBinop();
	}

	private parseFlatBinop(): Expr {
		let left = this.parseApp();
		while (
			this.peek().kind === "SYM" &&
			["+", "-", "*", "=", "<"].includes(this.peek().value)
		) {
			const op = this.next().value as BinOp;
			const right = this.parseApp();
			left = { kind: "binop", op, left, right };
		}
		return left;
	}

	private canStartAtom(): boolean {
		const t = this.peek();
		return (
			t.kind === "INT" ||
			t.kind === "BOOL" ||
			t.kind === "STR" ||
			t.kind === "IDENT" ||
			(t.kind === "SYM" && (t.value === "(" || t.value === "["))
		);
	}

	private parseApp(): Expr {
		let fn = this.parseAtom();
		while (this.canStartAtom()) {
			const arg = this.parseAtom();
			fn = { kind: "app", fn, arg };
		}
		return fn;
	}

	private parseAtom(): Expr {
		const t = this.next();
		if (t.kind === "INT") return { kind: "int", value: Number(t.value) };
		if (t.kind === "BOOL") return { kind: "bool", value: t.value === "true" };
		if (t.kind === "STR") return { kind: "str", value: t.value };
		if (t.kind === "IDENT") return { kind: "var", name: t.value };
		if (t.kind === "SYM" && t.value === "(") {
			const first = this.parseExpr();
			if (this.match("SYM", ",")) {
				const second = this.parseExpr();
				this.expect("SYM", ")");
				return { kind: "pair", left: first, right: second };
			}
			this.expect("SYM", ")");
			return first;
		}
		if (t.kind === "SYM" && t.value === "[") {
			const items: Expr[] = [];
			if (!this.match("SYM", "]")) {
				while (true) {
					items.push(this.parseExpr());
					if (!this.match("SYM", ",")) break;
				}
				this.expect("SYM", "]");
			}
			return { kind: "list", items };
		}
		throw new ParseError(\`Unexpected token: \${t.value || t.kind}\`);
	}
}

export function parse(source: string): Expr {
	return new Parser(tokenize(source)).parseProgram();
}
`;

const STARTER_SUBST = `import type { Scheme, Type } from "./types.ts";

export type Subst = Map<string, Type>;
export type TypeEnv = Map<string, Scheme>;

export function emptySubst(): Subst {
	return new Map();
}

export function applySubstType(subst: Subst, t: Type): Type {
	if (t.kind === "tcon") return t;
	if (t.kind === "tvar") return subst.get(t.id) ?? t;
	if (t.kind === "tarrow") {
		return {
			kind: "tarrow",
			from: applySubstType(subst, t.from),
			to: applySubstType(subst, t.to),
		};
	}
	if (t.kind === "tpair") {
		return {
			kind: "tpair",
			left: applySubstType(subst, t.left),
			right: applySubstType(subst, t.right),
		};
	}
	return { kind: "tlist", elem: applySubstType(subst, t.elem) };
}

export function applySubstScheme(subst: Subst, scheme: Scheme): Scheme {
	const filtered = new Map(subst);
	for (const v of scheme.vars) filtered.delete(v);
	return { vars: [...scheme.vars], type: applySubstType(filtered, scheme.type) };
}

export function applySubstEnv(subst: Subst, env: TypeEnv): TypeEnv {
	const out: TypeEnv = new Map();
	for (const [k, s] of env) {
		out.set(k, applySubstScheme(subst, s));
	}
	return out;
}

export function composeSubst(s2: Subst, s1: Subst): Subst {
	const out = new Map<string, Type>(s1);
	for (const [k, v] of s2) {
		out.set(k, v);
	}
	return out;
}

export function freeVarsType(t: Type): Set<string> {
	if (t.kind === "tcon") return new Set();
	if (t.kind === "tvar") return new Set([t.id]);
	if (t.kind === "tarrow") {
		return new Set([...freeVarsType(t.from), ...freeVarsType(t.to)]);
	}
	if (t.kind === "tpair") {
		return new Set([...freeVarsType(t.left), ...freeVarsType(t.right)]);
	}
	return freeVarsType(t.elem);
}

export function freeVarsEnv(env: TypeEnv): Set<string> {
	const out = new Set<string>();
	for (const s of env.values()) {
		const fvs = freeVarsType(s.type);
		for (const bound of s.vars) fvs.delete(bound);
		for (const v of fvs) out.add(v);
	}
	return out;
}

export function formatType(t: Type): string {
	const names = new Map<string, string>();
	let idx = 0;
	const rename = (id: string): string => {
		const existing = names.get(id);
		if (existing) return existing;
		const label = "'" + String.fromCharCode(97 + (idx % 26)) + (idx >= 26 ? String(Math.floor(idx / 26)) : "");
		idx++;
		names.set(id, label);
		return label;
	};
	const fmt = (cur: Type, isLeftArrow: boolean): string => {
		if (cur.kind === "tcon") return cur.name;
		if (cur.kind === "tvar") return rename(cur.id);
		if (cur.kind === "tpair") return \`(\${fmt(cur.left, false)}, \${fmt(cur.right, false)})\`;
		if (cur.kind === "tlist") return \`list \${cur.elem.kind === "tarrow" ? \`(\${fmt(cur.elem, false)})\` : fmt(cur.elem, false)}\`;
		const body = \`\${fmt(cur.from, true)} -> \${fmt(cur.to, false)}\`;
		return isLeftArrow ? \`(\${body})\` : body;
	};
	return fmt(t, false);
}
`;

const STARTER_UNIFY = `import { emptySubst, type Subst } from "./subst.ts";
import { type Type, TypeError } from "./types.ts";

export function bindVar(id: string, t: Type): Subst {
	if (t.kind === "tvar" && t.id === id) return emptySubst();
	const s = emptySubst();
	s.set(id, t);
	return s;
}

export function unify(t1: Type, t2: Type): Subst {
	if (t1.kind === "tcon" && t2.kind === "tcon" && t1.name === t2.name) {
		return emptySubst();
	}
	if (t1.kind === "tvar") return bindVar(t1.id, t2);
	if (t2.kind === "tvar") return bindVar(t2.id, t1);
	if (t1.kind === "tarrow" && t2.kind === "tarrow") {
		const s1 = unify(t1.from, t2.from);
		const s2 = unify(t1.to, t2.to);
		return new Map([...s1, ...s2]);
	}
	if (t1.kind === "tpair" && t2.kind === "tpair") {
		const s1 = unify(t1.left, t2.left);
		const s2 = unify(t1.right, t2.right);
		return new Map([...s1, ...s2]);
	}
	if (t1.kind === "tlist" && t2.kind === "tlist") {
		return unify(t1.elem, t2.elem);
	}
	throw new TypeError(\`Cannot unify \${t1.kind} with \${t2.kind}\`);
}
`;

const STARTER_INFER = `import {
	applySubstEnv,
	applySubstType,
	composeSubst,
	emptySubst,
	freeVarsType,
	type Subst,
	type TypeEnv,
} from "./subst.ts";
import { type Expr, type Scheme, type Type, TypeError } from "./types.ts";
import { unify } from "./unify.ts";

const T_INT: Type = { kind: "tcon", name: "int" };
const T_BOOL: Type = { kind: "tcon", name: "bool" };
const T_STR: Type = { kind: "tcon", name: "string" };

export function initialTypeEnv(): TypeEnv {
	const a: Type = { kind: "tvar", id: "_a" };
	const b: Type = { kind: "tvar", id: "_b" };
	const env: TypeEnv = new Map();
	env.set("fst", { vars: ["_a", "_b"], type: { kind: "tarrow", from: { kind: "tpair", left: a, right: b }, to: a } });
	env.set("snd", { vars: ["_a", "_b"], type: { kind: "tarrow", from: { kind: "tpair", left: a, right: b }, to: b } });
	env.set("cons", {
		vars: ["_a"],
		type: { kind: "tarrow", from: a, to: { kind: "tarrow", from: { kind: "tlist", elem: a }, to: { kind: "tlist", elem: a } } },
	});
	env.set("head", { vars: ["_a"], type: { kind: "tarrow", from: { kind: "tlist", elem: a }, to: a } });
	env.set("tail", { vars: ["_a"], type: { kind: "tarrow", from: { kind: "tlist", elem: a }, to: { kind: "tlist", elem: a } } });
	env.set("isEmpty", { vars: ["_a"], type: { kind: "tarrow", from: { kind: "tlist", elem: a }, to: T_BOOL } });
	return env;
}

class TypeSupply {
	private n = 0;
	fresh(): Type {
		return { kind: "tvar", id: \`t\${++this.n}\` };
	}
}

function generalize(_env: TypeEnv, t: Type): Scheme {
	return { vars: [...freeVarsType(t)], type: t };
}

function instantiate(scheme: Scheme, supply: TypeSupply): Type {
	const s = emptySubst();
	for (const v of scheme.vars) s.set(v, supply.fresh());
	return applySubstType(s, scheme.type);
}

function inferExpr(
	env: TypeEnv,
	expr: Expr,
	supply: TypeSupply,
): { subst: Subst; type: Type } {
	switch (expr.kind) {
		case "int":
			return { subst: emptySubst(), type: T_INT };
		case "bool":
			return { subst: emptySubst(), type: T_BOOL };
		case "str":
			return { subst: emptySubst(), type: T_STR };
		case "var": {
			const s = env.get(expr.name);
			if (!s) throw new TypeError(\`Unbound variable: \${expr.name}\`);
			return { subst: emptySubst(), type: instantiate(s, supply) };
		}
		case "pair": {
			const l = inferExpr(env, expr.left, supply);
			const r = inferExpr(applySubstEnv(l.subst, env), expr.right, supply);
			return {
				subst: composeSubst(r.subst, l.subst),
				type: { kind: "tpair", left: applySubstType(r.subst, l.type), right: r.type },
			};
		}
		case "list": {
			const elem = supply.fresh();
			let s = emptySubst();
			for (const item of expr.items) {
				const r = inferExpr(applySubstEnv(s, env), item, supply);
				s = composeSubst(r.subst, s);
				const su = unify(applySubstType(s, elem), r.type);
				s = composeSubst(su, s);
			}
			return { subst: s, type: { kind: "tlist", elem: applySubstType(s, elem) } };
		}
		case "binop": {
			const l = inferExpr(env, expr.left, supply);
			const r = inferExpr(applySubstEnv(l.subst, env), expr.right, supply);
			let s = composeSubst(r.subst, l.subst);
			if (expr.op === "+" || expr.op === "-" || expr.op === "*") {
				s = composeSubst(unify(applySubstType(s, l.type), T_INT), s);
				s = composeSubst(unify(applySubstType(s, r.type), T_INT), s);
				return { subst: s, type: T_INT };
			}
			if (expr.op === "<") {
				s = composeSubst(unify(applySubstType(s, l.type), T_INT), s);
				s = composeSubst(unify(applySubstType(s, r.type), T_INT), s);
				return { subst: s, type: T_BOOL };
			}
			return { subst: s, type: T_BOOL };
		}
		case "if": {
			const c = inferExpr(env, expr.cond, supply);
			const sc = composeSubst(unify(c.type, T_BOOL), c.subst);
			const t = inferExpr(applySubstEnv(sc, env), expr.thenBranch, supply);
			const st = composeSubst(t.subst, sc);
			const f = inferExpr(applySubstEnv(st, env), expr.elseBranch, supply);
			const sf = composeSubst(f.subst, st);
			const su = unify(applySubstType(sf, t.type), applySubstType(sf, f.type));
			return { subst: composeSubst(su, sf), type: applySubstType(su, f.type) };
		}
		case "fun": {
			const tv = supply.fresh();
			const nextEnv = new Map(env);
			nextEnv.set(expr.param, { vars: [], type: tv });
			const res = inferExpr(nextEnv, expr.body, supply);
			return {
				subst: res.subst,
				type: { kind: "tarrow", from: applySubstType(res.subst, tv), to: res.type },
			};
		}
		case "app": {
			const resTv = supply.fresh();
			const fnRes = inferExpr(env, expr.fn, supply);
			const argRes = inferExpr(applySubstEnv(fnRes.subst, env), expr.arg, supply);
			const s = composeSubst(argRes.subst, fnRes.subst);
			const su = unify(applySubstType(s, fnRes.type), {
				kind: "tarrow",
				from: argRes.type,
				to: resTv,
			});
			const finalS = composeSubst(su, s);
			return { subst: finalS, type: applySubstType(finalS, resTv) };
		}
		case "let": {
			const valRes = inferExpr(env, expr.value, supply);
			const envAfter = applySubstEnv(valRes.subst, env);
			const scheme = generalize(envAfter, valRes.type);
			const nextEnv = new Map(envAfter);
			nextEnv.set(expr.name, scheme);
			const bodyRes = inferExpr(nextEnv, expr.body, supply);
			return { subst: composeSubst(bodyRes.subst, valRes.subst), type: bodyRes.type };
		}
		case "letrec": {
			const fnTv = supply.fresh();
			const nextEnv = new Map(env);
			nextEnv.set(expr.name, { vars: [], type: fnTv });
			const valRes = inferExpr(
				nextEnv,
				{ kind: "fun", param: expr.param, body: expr.value },
				supply,
			);
			const su = unify(applySubstType(valRes.subst, fnTv), valRes.type);
			const s = composeSubst(su, valRes.subst);
			const bodyEnv = applySubstEnv(s, env);
			bodyEnv.set(expr.name, generalize(bodyEnv, applySubstType(s, valRes.type)));
			const bodyRes = inferExpr(bodyEnv, expr.body, supply);
			return { subst: composeSubst(bodyRes.subst, s), type: bodyRes.type };
		}
	}
}

export function inferType(expr: Expr): Type {
	const res = inferExpr(initialTypeEnv(), expr, new TypeSupply());
	return applySubstType(res.subst, res.type);
}
`;

const STARTER_EVAL = `import { type Expr, RuntimeError, type Value } from "./types.ts";

export function initialValueEnv(): Map<string, Value> {
	const env = new Map<string, Value>();
	for (const [name, arity] of [
		["fst", 1],
		["snd", 1],
		["cons", 2],
		["head", 1],
		["tail", 1],
		["isEmpty", 1],
	] as const) {
		env.set(name, { kind: "builtin", name, args: [], arity });
	}
	return env;
}

function applyBuiltin(name: string, args: Value[]): Value {
	const a = args[0]!;
	if (name === "fst") {
		if (a.kind !== "pair") throw new RuntimeError("fst expects pair");
		return a.left;
	}
	if (name === "snd") {
		if (a.kind !== "pair") throw new RuntimeError("snd expects pair");
		return a.right;
	}
	if (name === "cons") {
		const b = args[1]!;
		if (b.kind !== "list") throw new RuntimeError("cons expects list");
		return { kind: "list", items: [a, ...b.items] };
	}
	if (name === "head") {
		if (a.kind !== "list" || a.items.length === 0)
			throw new RuntimeError("head expects non-empty list");
		return a.items[0]!;
	}
	if (name === "tail") {
		if (a.kind !== "list" || a.items.length === 0)
			throw new RuntimeError("tail expects non-empty list");
		return { kind: "list", items: a.items.slice(1) };
	}
	if (a.kind !== "list") throw new RuntimeError("isEmpty expects list");
	return { kind: "bool", value: a.items.length === 0 };
}

function applyVal(fn: Value, arg: Value): Value {
	if (fn.kind === "builtin") {
		const nextArgs = [...fn.args, arg];
		if (nextArgs.length === fn.arity) {
			return applyBuiltin(fn.name, nextArgs);
		}
		return { kind: "builtin", name: fn.name, args: nextArgs, arity: fn.arity };
	}
	if (fn.kind === "closure") {
		const nextEnv = new Map(fn.env);
		nextEnv.set(fn.param, arg);
		return evalExpr(fn.body, nextEnv);
	}
	throw new RuntimeError(\`Cannot call non-function: \${fn.kind}\`);
}

export function evalExpr(expr: Expr, env: Map<string, Value>): Value {
	switch (expr.kind) {
		case "int":
			return { kind: "int", value: expr.value };
		case "bool":
			return { kind: "bool", value: expr.value };
		case "str":
			return { kind: "str", value: expr.value };
		case "var": {
			const v = env.get(expr.name);
			if (!v) throw new RuntimeError(\`Unbound runtime var: \${expr.name}\`);
			return v;
		}
		case "pair":
			return {
				kind: "pair",
				left: evalExpr(expr.left, env),
				right: evalExpr(expr.right, env),
			};
		case "list":
			return {
				kind: "list",
				items: expr.items.map((item) => evalExpr(item, env)),
			};
		case "binop": {
			const l = evalExpr(expr.left, env);
			const r = evalExpr(expr.right, env);
			if (expr.op === "=") {
				return { kind: "bool", value: l === r };
			}
			if (l.kind !== "int" || r.kind !== "int") {
				throw new RuntimeError("Arithmetic expects ints");
			}
			if (expr.op === "+") return { kind: "int", value: l.value + r.value };
			if (expr.op === "-") return { kind: "int", value: l.value - r.value };
			if (expr.op === "*") return { kind: "int", value: l.value * r.value };
			return { kind: "bool", value: l.value < r.value };
		}
		case "if": {
			const c = evalExpr(expr.cond, env);
			if (c.kind !== "bool") throw new RuntimeError("if cond must be bool");
			return c.value
				? evalExpr(expr.thenBranch, env)
				: evalExpr(expr.elseBranch, env);
		}
		case "fun":
			return { kind: "closure", param: expr.param, body: expr.body, env };
		case "app":
			return applyVal(evalExpr(expr.fn, env), evalExpr(expr.arg, env));
		case "let": {
			const v = evalExpr(expr.value, env);
			env.set(expr.name, v);
			return evalExpr(expr.body, env);
		}
		case "letrec": {
			const closure: Value = {
				kind: "closure",
				param: expr.param,
				body: expr.value,
				env: new Map(env),
			};
			closure.env.set(expr.name, closure);
			const nextEnv = new Map(env);
			nextEnv.set(expr.name, closure);
			return evalExpr(expr.body, nextEnv);
		}
	}
}

export function evaluate(expr: Expr): Value {
	return evalExpr(expr, initialValueEnv());
}
`;

const STARTER_INDEX = `import { evaluate } from "./eval.ts";
import { inferType } from "./infer.ts";
import { parse } from "./parser.ts";
import { formatType } from "./subst.ts";
import type { Value } from "./types.ts";

export * from "./types.ts";
export * from "./lexer.ts";
export * from "./parser.ts";
export * from "./subst.ts";
export * from "./unify.ts";
export * from "./infer.ts";
export * from "./eval.ts";

export function runProgram(source: string): { type: string; value: Value } {
	const ast = parse(source);
	const t = inferType(ast);
	const value = evaluate(ast);
	return { type: formatType(t), value };
}
`;

const STARTER_TEST = `import { describe, expect, test } from "bun:test";
import { runProgram } from "../src/index.ts";

describe("mini-ml compiler starter", () => {
	test("infers and evaluates simple let arithmetic", () => {
		const out = runProgram("let x = 20 in x + 22");
		expect(out.type).toBe("int");
		expect(out.value).toEqual({ kind: "int", value: 42 });
	});
});
`;

const REF_LEXER = `import { ParseError } from "./types.ts";

export type TokKind = "INT" | "BOOL" | "STR" | "KW" | "IDENT" | "SYM" | "EOF";

export interface Tok {
	kind: TokKind;
	value: string;
}

const KWS = new Set(["let", "rec", "in", "if", "then", "else", "fun", "true", "false"]);

export function tokenize(input: string): Tok[] {
	const out: Tok[] = [];
	let i = 0;
	while (i < input.length) {
		const ch = input[i]!;
		if (/\\s/.test(ch)) {
			i++;
			continue;
		}
		if (input.slice(i, i + 2) === "->") {
			out.push({ kind: "SYM", value: "->" });
			i += 2;
			continue;
		}
		if (ch === '"') {
			let s = "";
			i++;
			let closed = false;
			while (i < input.length) {
				const c = input[i]!;
				if (c === '"') {
					i++;
					closed = true;
					break;
				}
				if (c === "\\\\" && i + 1 < input.length) {
					const nxt = input[i + 1]!;
					if (nxt === "n") s += "\\n";
					else if (nxt === "t") s += "\\t";
					else s += nxt;
					i += 2;
					continue;
				}
				s += c;
				i++;
			}
			if (!closed) throw new ParseError("Unterminated string literal");
			out.push({ kind: "STR", value: s });
			continue;
		}
		if (/[0-9]/.test(ch)) {
			let num = "";
			while (i < input.length && /[0-9]/.test(input[i]!)) {
				num += input[i]!;
				i++;
			}
			out.push({ kind: "INT", value: num });
			continue;
		}
		if (/[a-zA-Z_]/.test(ch)) {
			let id = "";
			while (i < input.length && /[a-zA-Z0-9_]/.test(input[i]!)) {
				id += input[i]!;
				i++;
			}
			if (id === "true" || id === "false") out.push({ kind: "BOOL", value: id });
			else if (KWS.has(id)) out.push({ kind: "KW", value: id });
			else out.push({ kind: "IDENT", value: id });
			continue;
		}
		if ("()[]{},+-*=<>".includes(ch)) {
			out.push({ kind: "SYM", value: ch });
			i++;
			continue;
		}
		throw new ParseError(\`Unexpected char: \${ch}\`);
	}
	out.push({ kind: "EOF", value: "" });
	return out;
}
`;

const REF_PARSER = `import { tokenize, type Tok } from "./lexer.ts";
import { type BinOp, type Expr, ParseError } from "./types.ts";

class Parser {
	private tokens: Tok[];
	private pos = 0;

	constructor(tokens: Tok[]) {
		this.tokens = tokens;
	}

	private peek(): Tok {
		return this.tokens[this.pos] ?? { kind: "EOF", value: "" };
	}

	private next(): Tok {
		const t = this.peek();
		this.pos++;
		return t;
	}

	private match(kind: Tok["kind"], value?: string): boolean {
		const t = this.peek();
		if (t.kind === kind && (value === undefined || t.value === value)) {
			this.pos++;
			return true;
		}
		return false;
	}

	private expect(kind: Tok["kind"], value?: string): Tok {
		const t = this.peek();
		if (t.kind !== kind || (value !== undefined && t.value !== value)) {
			throw new ParseError(\`Expected \${value ?? kind}, got \${t.value || t.kind}\`);
		}
		this.pos++;
		return t;
	}

	parseProgram(): Expr {
		const expr = this.parseExpr();
		if (this.peek().kind !== "EOF") {
			throw new ParseError(\`Unexpected token: \${this.peek().value}\`);
		}
		return expr;
	}

	private parseExpr(): Expr {
		if (this.match("KW", "let")) {
			const isRec = this.match("KW", "rec");
			const name = this.expect("IDENT").value;
			if (isRec) {
				const params: string[] = [this.expect("IDENT").value];
				while (this.peek().kind === "IDENT") {
					params.push(this.next().value);
				}
				this.expect("SYM", "=");
				let value = this.parseExpr();
				for (let i = params.length - 1; i >= 1; i--) {
					value = { kind: "fun", param: params[i]!, body: value };
				}
				this.expect("KW", "in");
				const body = this.parseExpr();
				return { kind: "letrec", name, param: params[0]!, value, body };
			}
			const params: string[] = [];
			while (this.peek().kind === "IDENT") {
				params.push(this.next().value);
			}
			this.expect("SYM", "=");
			let value = this.parseExpr();
			for (let i = params.length - 1; i >= 0; i--) {
				value = { kind: "fun", param: params[i]!, body: value };
			}
			this.expect("KW", "in");
			const body = this.parseExpr();
			return { kind: "let", name, value, body };
		}
		if (this.match("KW", "if")) {
			const cond = this.parseExpr();
			this.expect("KW", "then");
			const thenBranch = this.parseExpr();
			this.expect("KW", "else");
			const elseBranch = this.parseExpr();
			return { kind: "if", cond, thenBranch, elseBranch };
		}
		if (this.match("KW", "fun")) {
			const params: string[] = [this.expect("IDENT").value];
			while (this.peek().kind === "IDENT") {
				params.push(this.next().value);
			}
			this.expect("SYM", "->");
			let body = this.parseExpr();
			for (let i = params.length - 1; i >= 1; i--) {
				body = { kind: "fun", param: params[i]!, body };
			}
			return { kind: "fun", param: params[0]!, body };
		}
		return this.parseCmp();
	}

	private parseCmp(): Expr {
		let left = this.parseAdd();
		while (
			this.peek().kind === "SYM" &&
			(this.peek().value === "=" || this.peek().value === "<")
		) {
			const op = this.next().value as BinOp;
			left = { kind: "binop", op, left, right: this.parseAdd() };
		}
		return left;
	}

	private parseAdd(): Expr {
		let left = this.parseMul();
		while (
			this.peek().kind === "SYM" &&
			(this.peek().value === "+" || this.peek().value === "-")
		) {
			const op = this.next().value as BinOp;
			left = { kind: "binop", op, left, right: this.parseMul() };
		}
		return left;
	}

	private parseMul(): Expr {
		let left = this.parseApp();
		while (this.peek().kind === "SYM" && this.peek().value === "*") {
			this.next();
			left = { kind: "binop", op: "*", left, right: this.parseApp() };
		}
		return left;
	}

	private canStartAtom(): boolean {
		const t = this.peek();
		return (
			t.kind === "INT" ||
			t.kind === "BOOL" ||
			t.kind === "STR" ||
			t.kind === "IDENT" ||
			(t.kind === "SYM" && (t.value === "(" || t.value === "["))
		);
	}

	private parseApp(): Expr {
		let fn = this.parseUnary();
		while (this.canStartAtom()) {
			const arg = this.parseAtom();
			fn = { kind: "app", fn, arg };
		}
		return fn;
	}

	private parseUnary(): Expr {
		if (this.match("SYM", "-")) {
			const inner = this.parseAtom();
			if (inner.kind === "int") {
				return { kind: "int", value: -inner.value };
			}
			return { kind: "binop", op: "-", left: { kind: "int", value: 0 }, right: inner };
		}
		return this.parseAtom();
	}

	private parseAtom(): Expr {
		const t = this.next();
		if (t.kind === "INT") return { kind: "int", value: Number(t.value) };
		if (t.kind === "BOOL") return { kind: "bool", value: t.value === "true" };
		if (t.kind === "STR") return { kind: "str", value: t.value };
		if (t.kind === "IDENT") return { kind: "var", name: t.value };
		if (t.kind === "SYM" && t.value === "(") {
			const first = this.parseExpr();
			if (this.match("SYM", ",")) {
				const second = this.parseExpr();
				this.expect("SYM", ")");
				return { kind: "pair", left: first, right: second };
			}
			this.expect("SYM", ")");
			return first;
		}
		if (t.kind === "SYM" && t.value === "[") {
			const items: Expr[] = [];
			if (!this.match("SYM", "]")) {
				while (true) {
					items.push(this.parseExpr());
					if (!this.match("SYM", ",")) break;
				}
				this.expect("SYM", "]");
			}
			return { kind: "list", items };
		}
		throw new ParseError(\`Unexpected token: \${t.value || t.kind}\`);
	}
}

export function parse(source: string): Expr {
	return new Parser(tokenize(source)).parseProgram();
}
`;

const REF_SUBST = `import type { Scheme, Type } from "./types.ts";

export type Subst = Map<string, Type>;
export type TypeEnv = Map<string, Scheme>;

export function emptySubst(): Subst {
	return new Map();
}

export function applySubstType(subst: Subst, t: Type): Type {
	if (t.kind === "tcon") return t;
	if (t.kind === "tvar") {
		const mapped = subst.get(t.id);
		return mapped ? applySubstType(subst, mapped) : t;
	}
	if (t.kind === "tarrow") {
		return {
			kind: "tarrow",
			from: applySubstType(subst, t.from),
			to: applySubstType(subst, t.to),
		};
	}
	if (t.kind === "tpair") {
		return {
			kind: "tpair",
			left: applySubstType(subst, t.left),
			right: applySubstType(subst, t.right),
		};
	}
	return { kind: "tlist", elem: applySubstType(subst, t.elem) };
}

export function applySubstScheme(subst: Subst, scheme: Scheme): Scheme {
	const filtered = new Map(subst);
	for (const v of scheme.vars) filtered.delete(v);
	return { vars: [...scheme.vars], type: applySubstType(filtered, scheme.type) };
}

export function applySubstEnv(subst: Subst, env: TypeEnv): TypeEnv {
	const out: TypeEnv = new Map();
	for (const [k, s] of env) {
		out.set(k, applySubstScheme(subst, s));
	}
	return out;
}

export function composeSubst(s2: Subst, s1: Subst): Subst {
	const out = new Map<string, Type>();
	for (const [k, v] of s1) {
		out.set(k, applySubstType(s2, v));
	}
	for (const [k, v] of s2) {
		if (!out.has(k)) out.set(k, v);
		else out.set(k, applySubstType(s2, v));
	}
	return out;
}

export function freeVarsType(t: Type): Set<string> {
	if (t.kind === "tcon") return new Set();
	if (t.kind === "tvar") return new Set([t.id]);
	if (t.kind === "tarrow") {
		return new Set([...freeVarsType(t.from), ...freeVarsType(t.to)]);
	}
	if (t.kind === "tpair") {
		return new Set([...freeVarsType(t.left), ...freeVarsType(t.right)]);
	}
	return freeVarsType(t.elem);
}

export function freeVarsEnv(env: TypeEnv): Set<string> {
	const out = new Set<string>();
	for (const s of env.values()) {
		const fvs = freeVarsType(s.type);
		for (const bound of s.vars) fvs.delete(bound);
		for (const v of fvs) out.add(v);
	}
	return out;
}

export function formatType(t: Type): string {
	const names = new Map<string, string>();
	let idx = 0;
	const rename = (id: string): string => {
		const existing = names.get(id);
		if (existing) return existing;
		const label =
			"'" +
			String.fromCharCode(97 + (idx % 26)) +
			(idx >= 26 ? String(Math.floor(idx / 26)) : "");
		idx++;
		names.set(id, label);
		return label;
	};
	const fmt = (cur: Type, isLeftArrow: boolean): string => {
		if (cur.kind === "tcon") return cur.name;
		if (cur.kind === "tvar") return rename(cur.id);
		if (cur.kind === "tpair")
			return \`(\${fmt(cur.left, false)}, \${fmt(cur.right, false)})\`;
		if (cur.kind === "tlist")
			return \`list \${cur.elem.kind === "tarrow" ? \`(\${fmt(cur.elem, false)})\` : fmt(cur.elem, false)}\`;
		const body = \`\${fmt(cur.from, true)} -> \${fmt(cur.to, false)}\`;
		return isLeftArrow ? \`(\${body})\` : body;
	};
	return fmt(t, false);
}
`;

const REF_UNIFY = `import {
	applySubstType,
	composeSubst,
	emptySubst,
	freeVarsType,
	type Subst,
} from "./subst.ts";
import { type Type, TypeError } from "./types.ts";

export function bindVar(id: string, t: Type): Subst {
	if (t.kind === "tvar" && t.id === id) return emptySubst();
	if (freeVarsType(t).has(id)) {
		throw new TypeError(\`Occurs check failed: infinite type \${id}\`);
	}
	const s = emptySubst();
	s.set(id, t);
	return s;
}

export function unify(t1: Type, t2: Type): Subst {
	if (t1.kind === "tcon" && t2.kind === "tcon" && t1.name === t2.name) {
		return emptySubst();
	}
	if (t1.kind === "tvar") return bindVar(t1.id, t2);
	if (t2.kind === "tvar") return bindVar(t2.id, t1);
	if (t1.kind === "tarrow" && t2.kind === "tarrow") {
		const s1 = unify(t1.from, t2.from);
		const s2 = unify(applySubstType(s1, t1.to), applySubstType(s1, t2.to));
		return composeSubst(s2, s1);
	}
	if (t1.kind === "tpair" && t2.kind === "tpair") {
		const s1 = unify(t1.left, t2.left);
		const s2 = unify(
			applySubstType(s1, t1.right),
			applySubstType(s1, t2.right),
		);
		return composeSubst(s2, s1);
	}
	if (t1.kind === "tlist" && t2.kind === "tlist") {
		return unify(t1.elem, t2.elem);
	}
	throw new TypeError(\`Cannot unify \${t1.kind} with \${t2.kind}\`);
}
`;

const REF_INFER = `import {
	applySubstEnv,
	applySubstType,
	composeSubst,
	emptySubst,
	freeVarsEnv,
	freeVarsType,
	type Subst,
	type TypeEnv,
} from "./subst.ts";
import { type Expr, type Scheme, type Type, TypeError } from "./types.ts";
import { unify } from "./unify.ts";

const T_INT: Type = { kind: "tcon", name: "int" };
const T_BOOL: Type = { kind: "tcon", name: "bool" };
const T_STR: Type = { kind: "tcon", name: "string" };

export function initialTypeEnv(): TypeEnv {
	const a: Type = { kind: "tvar", id: "_a" };
	const b: Type = { kind: "tvar", id: "_b" };
	const env: TypeEnv = new Map();
	env.set("fst", {
		vars: ["_a", "_b"],
		type: { kind: "tarrow", from: { kind: "tpair", left: a, right: b }, to: a },
	});
	env.set("snd", {
		vars: ["_a", "_b"],
		type: { kind: "tarrow", from: { kind: "tpair", left: a, right: b }, to: b },
	});
	env.set("cons", {
		vars: ["_a"],
		type: {
			kind: "tarrow",
			from: a,
			to: { kind: "tarrow", from: { kind: "tlist", elem: a }, to: { kind: "tlist", elem: a } },
		},
	});
	env.set("head", {
		vars: ["_a"],
		type: { kind: "tarrow", from: { kind: "tlist", elem: a }, to: a },
	});
	env.set("tail", {
		vars: ["_a"],
		type: {
			kind: "tarrow",
			from: { kind: "tlist", elem: a },
			to: { kind: "tlist", elem: a },
		},
	});
	env.set("isEmpty", {
		vars: ["_a"],
		type: { kind: "tarrow", from: { kind: "tlist", elem: a }, to: T_BOOL },
	});
	return env;
}

class TypeSupply {
	private n = 0;
	fresh(): Type {
		return { kind: "tvar", id: \`t\${++this.n}\` };
	}
}

function generalize(env: TypeEnv, t: Type): Scheme {
	const envFvs = freeVarsEnv(env);
	const vars: string[] = [];
	for (const v of freeVarsType(t)) {
		if (!envFvs.has(v)) vars.push(v);
	}
	return { vars, type: t };
}

function instantiate(scheme: Scheme, supply: TypeSupply): Type {
	const s = emptySubst();
	for (const v of scheme.vars) s.set(v, supply.fresh());
	return applySubstType(s, scheme.type);
}

function inferExpr(
	env: TypeEnv,
	expr: Expr,
	supply: TypeSupply,
): { subst: Subst; type: Type } {
	switch (expr.kind) {
		case "int":
			return { subst: emptySubst(), type: T_INT };
		case "bool":
			return { subst: emptySubst(), type: T_BOOL };
		case "str":
			return { subst: emptySubst(), type: T_STR };
		case "var": {
			const s = env.get(expr.name);
			if (!s) throw new TypeError(\`Unbound variable: \${expr.name}\`);
			return { subst: emptySubst(), type: instantiate(s, supply) };
		}
		case "pair": {
			const l = inferExpr(env, expr.left, supply);
			const r = inferExpr(applySubstEnv(l.subst, env), expr.right, supply);
			return {
				subst: composeSubst(r.subst, l.subst),
				type: {
					kind: "tpair",
					left: applySubstType(r.subst, l.type),
					right: r.type,
				},
			};
		}
		case "list": {
			const elem = supply.fresh();
			let s = emptySubst();
			for (const item of expr.items) {
				const r = inferExpr(applySubstEnv(s, env), item, supply);
				s = composeSubst(r.subst, s);
				const su = unify(applySubstType(s, elem), r.type);
				s = composeSubst(su, s);
			}
			return {
				subst: s,
				type: { kind: "tlist", elem: applySubstType(s, elem) },
			};
		}
		case "binop": {
			const l = inferExpr(env, expr.left, supply);
			const r = inferExpr(applySubstEnv(l.subst, env), expr.right, supply);
			let s = composeSubst(r.subst, l.subst);
			if (expr.op === "+" || expr.op === "-" || expr.op === "*") {
				s = composeSubst(unify(applySubstType(s, l.type), T_INT), s);
				s = composeSubst(unify(applySubstType(s, r.type), T_INT), s);
				return { subst: s, type: T_INT };
			}
			if (expr.op === "<") {
				s = composeSubst(unify(applySubstType(s, l.type), T_INT), s);
				s = composeSubst(unify(applySubstType(s, r.type), T_INT), s);
				return { subst: s, type: T_BOOL };
			}
			s = composeSubst(
				unify(applySubstType(s, l.type), applySubstType(s, r.type)),
				s,
			);
			return { subst: s, type: T_BOOL };
		}
		case "if": {
			const c = inferExpr(env, expr.cond, supply);
			const sc = composeSubst(unify(c.type, T_BOOL), c.subst);
			const t = inferExpr(applySubstEnv(sc, env), expr.thenBranch, supply);
			const st = composeSubst(t.subst, sc);
			const f = inferExpr(applySubstEnv(st, env), expr.elseBranch, supply);
			const sf = composeSubst(f.subst, st);
			const su = unify(applySubstType(sf, t.type), applySubstType(sf, f.type));
			const finalS = composeSubst(su, sf);
			return { subst: finalS, type: applySubstType(finalS, f.type) };
		}
		case "fun": {
			const tv = supply.fresh();
			const nextEnv = new Map(env);
			nextEnv.set(expr.param, { vars: [], type: tv });
			const res = inferExpr(nextEnv, expr.body, supply);
			return {
				subst: res.subst,
				type: {
					kind: "tarrow",
					from: applySubstType(res.subst, tv),
					to: res.type,
				},
			};
		}
		case "app": {
			const resTv = supply.fresh();
			const fnRes = inferExpr(env, expr.fn, supply);
			const argRes = inferExpr(
				applySubstEnv(fnRes.subst, env),
				expr.arg,
				supply,
			);
			const s = composeSubst(argRes.subst, fnRes.subst);
			const su = unify(applySubstType(s, fnRes.type), {
				kind: "tarrow",
				from: argRes.type,
				to: resTv,
			});
			const finalS = composeSubst(su, s);
			return { subst: finalS, type: applySubstType(finalS, resTv) };
		}
		case "let": {
			const valRes = inferExpr(env, expr.value, supply);
			const envAfter = applySubstEnv(valRes.subst, env);
			const scheme = generalize(envAfter, applySubstType(valRes.subst, valRes.type));
			const nextEnv = new Map(envAfter);
			nextEnv.set(expr.name, scheme);
			const bodyRes = inferExpr(nextEnv, expr.body, supply);
			return {
				subst: composeSubst(bodyRes.subst, valRes.subst),
				type: bodyRes.type,
			};
		}
		case "letrec": {
			const fnTv = supply.fresh();
			const nextEnv = new Map(env);
			nextEnv.set(expr.name, { vars: [], type: fnTv });
			const valRes = inferExpr(
				nextEnv,
				{ kind: "fun", param: expr.param, body: expr.value },
				supply,
			);
			const su = unify(applySubstType(valRes.subst, fnTv), valRes.type);
			const s = composeSubst(su, valRes.subst);
			const bodyEnv = applySubstEnv(s, env);
			bodyEnv.set(
				expr.name,
				generalize(bodyEnv, applySubstType(s, valRes.type)),
			);
			const bodyRes = inferExpr(bodyEnv, expr.body, supply);
			return { subst: composeSubst(bodyRes.subst, s), type: bodyRes.type };
		}
	}
}

export function inferType(expr: Expr): Type {
	const res = inferExpr(initialTypeEnv(), expr, new TypeSupply());
	return applySubstType(res.subst, res.type);
}
`;

const REF_EVAL = `import { type Expr, RuntimeError, type Value } from "./types.ts";

export function initialValueEnv(): Map<string, Value> {
	const env = new Map<string, Value>();
	for (const [name, arity] of [
		["fst", 1],
		["snd", 1],
		["cons", 2],
		["head", 1],
		["tail", 1],
		["isEmpty", 1],
	] as const) {
		env.set(name, { kind: "builtin", name, args: [], arity });
	}
	return env;
}

function valuesEqual(a: Value, b: Value): boolean {
	if (a.kind !== b.kind) return false;
	if (a.kind === "int" && b.kind === "int") return a.value === b.value;
	if (a.kind === "bool" && b.kind === "bool") return a.value === b.value;
	if (a.kind === "str" && b.kind === "str") return a.value === b.value;
	if (a.kind === "pair" && b.kind === "pair") {
		return valuesEqual(a.left, b.left) && valuesEqual(a.right, b.right);
	}
	if (a.kind === "list" && b.kind === "list") {
		return (
			a.items.length === b.items.length &&
			a.items.every((item, i) => valuesEqual(item, b.items[i]!))
		);
	}
	throw new RuntimeError("Equality is not defined on function values");
}

function applyBuiltin(name: string, args: Value[]): Value {
	const a = args[0]!;
	if (name === "fst") {
		if (a.kind !== "pair") throw new RuntimeError("fst expects pair");
		return a.left;
	}
	if (name === "snd") {
		if (a.kind !== "pair") throw new RuntimeError("snd expects pair");
		return a.right;
	}
	if (name === "cons") {
		const b = args[1]!;
		if (b.kind !== "list") throw new RuntimeError("cons expects list");
		return { kind: "list", items: [a, ...b.items] };
	}
	if (name === "head") {
		if (a.kind !== "list" || a.items.length === 0)
			throw new RuntimeError("head expects non-empty list");
		return a.items[0]!;
	}
	if (name === "tail") {
		if (a.kind !== "list" || a.items.length === 0)
			throw new RuntimeError("tail expects non-empty list");
		return { kind: "list", items: a.items.slice(1) };
	}
	if (a.kind !== "list") throw new RuntimeError("isEmpty expects list");
	return { kind: "bool", value: a.items.length === 0 };
}

function applyVal(fn: Value, arg: Value): Value {
	if (fn.kind === "builtin") {
		const nextArgs = [...fn.args, arg];
		if (nextArgs.length === fn.arity) {
			return applyBuiltin(fn.name, nextArgs);
		}
		return { kind: "builtin", name: fn.name, args: nextArgs, arity: fn.arity };
	}
	if (fn.kind === "closure") {
		const nextEnv = new Map(fn.env);
		nextEnv.set(fn.param, arg);
		return evalExpr(fn.body, nextEnv);
	}
	throw new RuntimeError(\`Cannot call non-function: \${fn.kind}\`);
}

export function evalExpr(expr: Expr, env: Map<string, Value>): Value {
	switch (expr.kind) {
		case "int":
			return { kind: "int", value: expr.value };
		case "bool":
			return { kind: "bool", value: expr.value };
		case "str":
			return { kind: "str", value: expr.value };
		case "var": {
			const v = env.get(expr.name);
			if (!v) throw new RuntimeError(\`Unbound runtime var: \${expr.name}\`);
			return v;
		}
		case "pair":
			return {
				kind: "pair",
				left: evalExpr(expr.left, env),
				right: evalExpr(expr.right, env),
			};
		case "list":
			return {
				kind: "list",
				items: expr.items.map((item) => evalExpr(item, env)),
			};
		case "binop": {
			const l = evalExpr(expr.left, env);
			const r = evalExpr(expr.right, env);
			if (expr.op === "=") {
				return { kind: "bool", value: valuesEqual(l, r) };
			}
			if (l.kind !== "int" || r.kind !== "int") {
				throw new RuntimeError("Arithmetic expects ints");
			}
			if (expr.op === "+") return { kind: "int", value: l.value + r.value };
			if (expr.op === "-") return { kind: "int", value: l.value - r.value };
			if (expr.op === "*") return { kind: "int", value: l.value * r.value };
			return { kind: "bool", value: l.value < r.value };
		}
		case "if": {
			const c = evalExpr(expr.cond, env);
			if (c.kind !== "bool") throw new RuntimeError("if cond must be bool");
			return c.value
				? evalExpr(expr.thenBranch, env)
				: evalExpr(expr.elseBranch, env);
		}
		case "fun":
			return {
				kind: "closure",
				param: expr.param,
				body: expr.body,
				env: new Map(env),
			};
		case "app":
			return applyVal(evalExpr(expr.fn, env), evalExpr(expr.arg, env));
		case "let": {
			const v = evalExpr(expr.value, env);
			const nextEnv = new Map(env);
			nextEnv.set(expr.name, v);
			return evalExpr(expr.body, nextEnv);
		}
		case "letrec": {
			const closureEnv = new Map(env);
			const closure: Value = {
				kind: "closure",
				param: expr.param,
				body: expr.value,
				env: closureEnv,
			};
			closureEnv.set(expr.name, closure);
			const nextEnv = new Map(env);
			nextEnv.set(expr.name, closure);
			return evalExpr(expr.body, nextEnv);
		}
	}
}

export function evaluate(expr: Expr): Value {
	return evalExpr(expr, initialValueEnv());
}
`;

export const COMPILER_STARTER_FILES: Record<string, string> = {
	"tsconfig.json": TSCONFIG,
	"src/types.ts": STARTER_TYPES,
	"src/lexer.ts": STARTER_LEXER,
	"src/parser.ts": STARTER_PARSER,
	"src/subst.ts": STARTER_SUBST,
	"src/unify.ts": STARTER_UNIFY,
	"src/infer.ts": STARTER_INFER,
	"src/eval.ts": STARTER_EVAL,
	"src/index.ts": STARTER_INDEX,
	"test/starter.test.ts": STARTER_TEST,
};

export const COMPILER_REFERENCE_FILES: Record<string, string> = {
	"tsconfig.json": TSCONFIG,
	"src/types.ts": STARTER_TYPES,
	"src/lexer.ts": REF_LEXER,
	"src/parser.ts": REF_PARSER,
	"src/subst.ts": REF_SUBST,
	"src/unify.ts": REF_UNIFY,
	"src/infer.ts": REF_INFER,
	"src/eval.ts": REF_EVAL,
	"src/index.ts": STARTER_INDEX,
	"test/starter.test.ts": STARTER_TEST,
};

export const COMPILER_REF_TEST = `import { describe, expect, test } from "bun:test";
import { TypeError, runProgram } from "../src/index.ts";

describe("mini-ml compiler HM soundness & eval suite", () => {
	test("rejects self-application occurs check and unsound free-env generalization", () => {
		expect(() => runProgram("fun x -> x x")).toThrow(TypeError);
		expect(() => runProgram("fun x -> let f = fun y -> x in (f 1 + 1, if f true then 1 else 0)")).toThrow(TypeError);
		const out = runProgram("let x = 1 in let f = fun y -> x in let x = 99 in f 0");
		expect(out.value).toEqual({ kind: "int", value: 1 });
	});

	test("evaluates operator precedence, recursive factorial, and structural list equality", () => {
		const prec = runProgram("2 + 3 * 4");
		expect(prec.value).toEqual({ kind: "int", value: 14 });
		const fact = runProgram("let rec fact n = if n < 2 then 1 else n * fact (n - 1) in fact 5");
		expect(fact.type).toBe("int");
		expect(fact.value).toEqual({ kind: "int", value: 120 });
		const eq = runProgram("[1, 2] = cons 1 [2]");
		expect(eq.value).toEqual({ kind: "bool", value: true });
	});
});
`;

const CORE_CHECKS = `
check("polymorphic let identity generalizes cleanly across int and bool", () => {
  const out = runProgram("let id = fun x -> x in (id 1, id true)");
  expect(out.type).toBe("(int, bool)");
  expect(out.value).toEqual({ kind: "pair", left: { kind: "int", value: 1 }, right: { kind: "bool", value: true } });
});
check("infers recursive factorial and evaluates", () => {
  const out = runProgram("let rec fact n = if n < 2 then 1 else n * fact (n - 1) in fact 6");
  expect(out.type).toBe("int");
  expect(out.value).toEqual({ kind: "int", value: 720 });
});
check("parses multiplication higher precedence than addition", () => {
  const out = runProgram("2 + 3 * 4");
  expect(out.value).toEqual({ kind: "int", value: 14 });
});
check("rejects occurs check infinite type fun x -> x x", () => {
  expect(() => runProgram("fun x -> x x")).toThrow(TypeError);
});
check("lexical scope preserves captured closure binding across outer rebinding", () => {
  const out = runProgram("let x = 10 in let addX = fun y -> x + y in let x = 999 in addX 5");
  expect(out.value).toEqual({ kind: "int", value: 15 });
});
check("list builtins work with let-polymorphism", () => {
  const out = runProgram("let xs = cons 1 [2, 3] in (head xs, isEmpty (tail xs))");
  expect(out.type).toBe("(int, bool)");
  expect(out.value).toEqual({ kind: "pair", left: { kind: "int", value: 1 }, right: { kind: "bool", value: false } });
});
`;

const EDGE_CHECKS = `
check("HM soundness rejects quantifying env-free var: fun x -> let y = x in (y + 1, if y then 1 else 2)", () => {
  expect(() => runProgram("fun x -> let y = x in if y then (y + 1) else 0")).toThrow(TypeError);
  expect(() => runProgram("fun x -> let f = fun z -> x in let a = f 1 + 1 in if f true then a else 0")).toThrow(TypeError);
});
check("occurs check rejects cyclic type in tuple (fun x -> fst x x) or pair (fun x -> (x, 1) = x)", () => {
  expect(() => runProgram("fun x -> cons x x")).toThrow(TypeError);
  expect(() => runProgram("fun x -> x = (x, 1)")).toThrow(TypeError);
});
check("multi-arg lambda and compose substitution infers ('b -> 'c) -> ('a -> 'b) -> 'a -> 'c", () => {
  const out = runProgram("let comp = fun f g x -> f (g x) in comp (fun n -> n * 2) (fun b -> if b then 5 else 1) true");
  expect(out.type).toBe("int");
  expect(out.value).toEqual({ kind: "int", value: 10 });
});
check("polymorphic compose infers canonical 3-variable higher-order arrow", () => {
  const out = runProgram("fun f g x -> f (g x)");
  expect(formatType(inferType(parse("fun f g x -> f (g x)")))).toBe("('a -> 'b) -> ('c -> 'a) -> 'c -> 'b");
  expect(out.value.kind).toBe("closure");
});
check("transitive substitution across chained pairs resolves nested variable unification", () => {
  const t = inferType(parse("fun p -> let a = fst p in let b = snd p in if a < 10 then (cons b []) else []"));
  expect(formatType(t)).toBe("(int, 'a) -> list 'a");
});
check("equality operator rejects mismatched operand types at compile time", () => {
  expect(() => runProgram("1 = true")).toThrow(TypeError);
  expect(() => runProgram("[1] = [true]")).toThrow(TypeError);
});
check("structural equality evaluates nested pairs and lists accurately", () => {
  expect(runProgram("(1, [2, 3]) = (1, cons 2 [3])").value).toEqual({ kind: "bool", value: true });
  expect(runProgram("[1, 2] = [1, 3]").value).toEqual({ kind: "bool", value: false });
});
check("let rec multi-param function unifies recursive calls cleanly (list sum)", () => {
  const src = "let rec sum xs = if isEmpty xs then 0 else head xs + sum (tail xs) in sum [4, 5, 6]";
  const out = runProgram(src);
  expect(out.type).toBe("int");
  expect(out.value).toEqual({ kind: "int", value: 15 });
});
check("let rec higher-order map over lists works polymorphically", () => {
  const src = "let rec map f xs = if isEmpty xs then [] else cons (f (head xs)) (map f (tail xs)) in (map (fun n -> n + 1) [1, 2], map (fun n -> n = 2) [1, 2])";
  const out = runProgram(src);
  expect(out.type).toBe("(list int, list bool)");
});
check("lexical closures isolate inner shadow bindings without mutating outer env", () => {
  const src = "let f = (let a = 5 in fun x -> a + x) in let a = 100 in (f 3, a)";
  const out = runProgram(src);
  expect(out.value).toEqual({ kind: "pair", left: { kind: "int", value: 8 }, right: { kind: "int", value: 100 } });
});
check("polymorphic S combinator infers correctly", () => {
  const t = formatType(inferType(parse("fun x y z -> x z (y z)")));
  expect(t).toBe("('a -> 'b -> 'c) -> ('a -> 'b) -> 'a -> 'c");
});
check("unary minus and operator precedence handle negative literals & subtraction", () => {
  const out = runProgram("-5 + 10 - 2 * 3");
  expect(out.value).toEqual({ kind: "int", value: -1 });
});
check("escaped quotes and newlines inside string literals lex and evaluate", () => {
  const out = runProgram('let s = "hi \\\\"ml\\\\"\\\\nok" in s = "hi \\\\"ml\\\\"\\\\nok"');
  expect(out.type).toBe("bool");
  expect(out.value).toEqual({ kind: "bool", value: true });
});
check("comparison has lower precedence than arithmetic so a + 1 = b * 2 parses right", () => {
  const out = runProgram("1 + 5 = 2 * 3");
  expect(out.type).toBe("bool");
  expect(out.value).toEqual({ kind: "bool", value: true });
});
check("if branch mismatch rejects with TypeError", () => {
  expect(() => runProgram("if true then 1 else false")).toThrow(TypeError);
});
check("heterogeneous list elements reject with TypeError", () => {
  expect(() => runProgram("[1, true]")).toThrow(TypeError);
});
check("empty list [] infers list 'a and passes cleanly to polymorphic branches", () => {
  const out = runProgram("if true then [] else [1, 2]");
  expect(out.type).toBe("list int");
  expect(out.value).toEqual({ kind: "list", items: [] });
});
check("head or tail on empty list raises RuntimeError", () => {
  expect(() => runProgram("head []")).toThrow(RuntimeError);
  expect(() => runProgram("tail []")).toThrow(RuntimeError);
});
check("let syntax sugar let f x y = ... works identically to lambda", () => {
  const out = runProgram("let add x y = x + y in add 19 23");
  expect(out.type).toBe("int");
  expect(out.value).toEqual({ kind: "int", value: 42 });
});
check("syntax errors throw ParseError on malformed or trailing tokens", () => {
  expect(() => parse("let x = 1 in x )")).toThrow(ParseError);
  expect(() => parse("fun x -> (1, 2")).toThrow(ParseError);
});
`;

export const deepCompilerTypecheckerTask: EvalTask = {
	id: "deep-compiler-typechecker",
	category: "debug",
	title: "Mini-ML lexer, parser, Hindley-Milner typechecker & evaluator audit",
	seedArchetype: "nora",
	timeoutMs: 720_000,
	prompt: [
		"Audit and fix the multi-module Mini-ML functional language compiler & interpreter in `src/` (`types.ts`, `lexer.ts`, `parser.ts`, `subst.ts`, `unify.ts`, `infer.ts`, `eval.ts`, `index.ts`).",
		"",
		"Requirements:",
		"- Preserve the public exports (`parse`, `inferType`, `formatType`, `evaluate`, `runProgram`, error classes `ParseError`, `TypeError`, `RuntimeError`).",
		"- Support full standard ML-style syntax & precedence (`let [rec] f [x ...] = e1 in e2`, multi-parameter `fun x y -> e`, unary `-`, precedence `*` > `+`/`-` > `<`/`=`, escaped strings, trailing-token validation).",
		"- Enforce strict Hindley-Milner type soundness and principal polymorphism (`unify` occurs check, transitive substitution composition, level/free-env-safe generalization, typed equality constraints, polymorphic lists/pairs/closures).",
		"- Ensure strict lexical scoping and structural equality (`=`) over compound runtime values in the evaluator.",
		"- Keep `src/` strictly typed (no `any`, `@ts-ignore`, or `@ts-expect-error`) so `tsc --noEmit` passes.",
		"- Keep existing starter tests passing and add thorough soundness/edge-case tests in `test/`.",
	].join("\n"),
	setup(dir) {
		writeFiles(dir, COMPILER_STARTER_FILES);
	},
	async grade(dir) {
		return gradeDeepTask(dir, {
			imports: `import { expect } from "bun:test";\nimport { ParseError, RuntimeError, TypeError, evaluate, formatType, inferType, parse, runProgram } from ${JSON.stringify(join(dir, "src/index.ts"))};`,
			coreChecksBody: CORE_CHECKS,
			edgeChecksBody: EDGE_CHECKS,
			starterTestRel: "test/starter.test.ts",
			starterFiles: COMPILER_STARTER_FILES,
		});
	},
};
