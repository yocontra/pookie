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

const PKG = `{
  "name": "horizon-medium-reactive-sheet",
  "version": "1.0.0",
  "private": true,
  "type": "module"
}
`;

const STARTER_TYPES = `export type CellErrorCode = "#REF!" | "#CYCLE!" | "#DIV/0!" | "#VALUE!" | "#TYPE!";

export interface CellError {
	error: CellErrorCode;
}

export type CellValue = number | string | boolean | null | CellError;

export function isCellError(val: CellValue): val is CellError {
	return typeof val === "object" && val !== null && "error" in val;
}

export interface CellRef {
	col: number;
	row: number;
	pinCol: boolean;
	pinRow: boolean;
}

export type BuiltinFn = "SUM" | "AVG" | "MIN" | "MAX" | "COUNT" | "IF" | "COALESCE";

export type BinaryOp =
	| "+"
	| "-"
	| "*"
	| "/"
	| "&"
	| "=="
	| "!="
	| "<"
	| "<="
	| ">"
	| ">=";

export type AstNode =
	| { kind: "number"; value: number }
	| { kind: "string"; value: string }
	| { kind: "boolean"; value: boolean }
	| { kind: "invalid_ref" }
	| { kind: "ref"; ref: CellRef }
	| { kind: "range"; start: CellRef; end: CellRef }
	| { kind: "unary"; op: "-" | "!"; arg: AstNode }
	| { kind: "binary"; op: BinaryOp; left: AstNode; right: AstNode }
	| { kind: "call"; name: BuiltinFn; args: AstNode[] };

export interface SheetOptions {
	onEval?: (addr: string) => void;
}
`;

const STARTER_FORMULA = `import type { AstNode, CellRef } from "./types.ts";

export function parseAddress(addr: string): CellRef {
	const m = /^(\\$?)([A-Za-z]+)(\\$?)([1-9]\\d*)$/.exec(addr.trim());
	if (!m) throw new Error(\`Invalid address: \${addr}\`);
	const letters = m[2]!.toUpperCase();
	let col = 0;
	for (let i = 0; i < letters.length; i++) {
		col = col * 26 + (letters.charCodeAt(i) - 64);
	}
	return {
		col: col - 1,
		row: Number(m[4]),
		pinCol: m[1] === "$",
		pinRow: m[3] === "$",
	};
}

export function formatAddress(
	col: number,
	row: number,
	opts?: { pinCol?: boolean; pinRow?: boolean },
): string {
	if (col < 0 || row < 1) throw new Error(\`Out of bounds: col=\${col}, row=\${row}\`);
	let n = col + 1;
	let letters = "";
	while (n > 0) {
		const rem = (n - 1) % 26;
		letters = String.fromCharCode(65 + rem) + letters;
		n = Math.floor((n - 1) / 26);
	}
	return \`\${opts?.pinCol ? "$" : ""}\${letters}\${opts?.pinRow ? "$" : ""}\${row}\`;
}

export function parseFormula(_src: string): AstNode {
	throw new Error("parseFormula not implemented");
}
`;

const STARTER_GRAPH = `export class DependencyGraph {
	markDirty(_addr: string): Set<string> {
		throw new Error("DependencyGraph not implemented");
	}
}
`;

const STARTER_TRANSACTIONS = `export type RawSnapshot = Map<string, string | number | boolean | null>;

export class TransactionManager {
	begin(_snapshot: RawSnapshot): void {
		throw new Error("Transactions not implemented");
	}
}
`;

const STARTER_SHEET = `import { parseAddress, formatAddress } from "./formula.ts";
import type { CellValue, SheetOptions } from "./types.ts";

export class Sheet {
	private raw = new Map<string, string | number | boolean | null>();

	constructor(_opts?: SheetOptions) {}

	private norm(addr: string): string {
		const r = parseAddress(addr);
		return formatAddress(r.col, r.row);
	}

	setCell(addr: string, value: string | number | boolean | null): void {
		const key = this.norm(addr);
		if (value === null) {
			this.raw.delete(key);
		} else {
			this.raw.set(key, value);
		}
	}

	clearCell(addr: string): void {
		this.raw.delete(this.norm(addr));
	}

	copyCell(_fromAddr: string, _toAddr: string): void {
		throw new Error("copyCell not implemented");
	}

	getRaw(addr: string): string | number | boolean | null {
		return this.raw.get(this.norm(addr)) ?? null;
	}

	getValue(addr: string): CellValue {
		const raw = this.getRaw(addr);
		if (typeof raw === "string" && raw.startsWith("=")) {
			throw new Error("Formulas not implemented");
		}
		return raw;
	}

	insertRow(_atRow: number): void {
		throw new Error("insertRow not implemented");
	}

	deleteRow(_atRow: number): void {
		throw new Error("deleteRow not implemented");
	}

	insertCol(_atCol: number): void {
		throw new Error("insertCol not implemented");
	}

	deleteCol(_atCol: number): void {
		throw new Error("deleteCol not implemented");
	}

	begin(): void {
		throw new Error("begin not implemented");
	}

	commit(): void {
		throw new Error("commit not implemented");
	}

	rollback(): void {
		throw new Error("rollback not implemented");
	}

	undo(): boolean {
		throw new Error("undo not implemented");
	}

	redo(): boolean {
		throw new Error("redo not implemented");
	}
}
`;

const STARTER_INDEX = `export { parseAddress, formatAddress, parseFormula } from "./formula.ts";
export { Sheet } from "./sheet.ts";
export { isCellError } from "./types.ts";
export type {
	AstNode,
	BinaryOp,
	BuiltinFn,
	CellError,
	CellErrorCode,
	CellRef,
	CellValue,
	SheetOptions,
} from "./types.ts";
`;

const STARTER_TEST = `import { describe, expect, test } from "bun:test";
import { Sheet, parseAddress, formatAddress } from "../src/index.ts";

describe("reactive sheet starter", () => {
	test("parses and formats addresses including multi-letter columns", () => {
		expect(parseAddress("A1")).toEqual({ col: 0, row: 1, pinCol: false, pinRow: false });
		expect(parseAddress("$AB$12")).toEqual({ col: 27, row: 12, pinCol: true, pinRow: true });
		expect(formatAddress(27, 12, { pinCol: true, pinRow: true })).toBe("$AB$12");
	});

	test("stores and reads literals", () => {
		const s = new Sheet();
		s.setCell("b2", 42);
		expect(s.getRaw("B2")).toBe(42);
		expect(s.getValue("B2")).toBe(42);
	});
});
`;

const README_MD = `# Reactive Spreadsheet Engine

Implement a strictly typed reactive spreadsheet engine in \`src/\` with lazy dependency-graph evaluation, formula parsing, structural row/column mutations with \`$\` pin preservation, and nested transactions + undo/redo.

## Public API (\`src/index.ts\`)

Preserve and implement all exports in \`src/index.ts\` across \`src/types.ts\`, \`src/formula.ts\`, \`src/graph.ts\`, \`src/transactions.ts\`, \`src/sheet.ts\`, and \`src/index.ts\`.

## Specification

### 1. Addresses & Values
- Columns are 0-based (\`A=0\`, \`Z=25\`, \`AA=26\`, \`AB=27\`, ...); rows are 1-based (\`>= 1\`).
- Addresses normalize to uppercase unpinned form (e.g. \`"b2"\` -> \`"B2"\`).
- Empty cells have raw \`null\` and value \`null\`.
- Passing a string starting with \`=\` to \`setCell\` stores it as a formula; any other value (number, boolean, \`null\`, or non-\`=\` string) is stored as a literal. Invalid formula syntax throws synchronously on \`setCell\`.

### 2. Formula Grammar & Evaluation
Support \`parseFormula(src: string): AstNode\` (accepting expressions with or without leading \`=\`):
- **Literals:** numbers (including decimals like \`3.5\`), double-quoted strings with \`\\"\` and \`\\\\\` escapes, booleans \`TRUE\`/\`FALSE\` (case-insensitive), \`#REF!\`.
- **References:** \`$?COL$?ROW\` and ranges \`REF:REF\` (e.g. \`A1:B3\`, \`$A$1:B$4\`). Invalid ref literal \`#REF!\` evaluates to \`{ error: "#REF!" }\`.
- **Operators (highest to lowest precedence):**
  - Unary: \`-\`, \`!\`
  - Multiplicative: \`*\`, \`/\`
  - Additive: \`+\`, \`-\`
  - String concatenation: \`&\`
  - Comparisons: \`==\`, \`!=\`, \`<\`, \`<=\`, \`>\`, \`>=\`
- **Functions (case-insensitive names):**
  - \`SUM(...)\`, \`AVG(...)\`, \`MIN(...)\`, \`MAX(...)\`, \`COUNT(...)\`: accept single expressions or \`A1:B3\` range arguments.
  - \`IF(cond, thenExpr, elseExpr)\` (lazy branch evaluation)
  - \`COALESCE(arg1, arg2, ...)\`
- **Coercion & Error Semantics:**
  - Any error propagates immediately except where noted (\`IF\` unselected branch is never evaluated; \`COALESCE\` skips \`null\` and errors).
  - Arithmetic (\`+\`, \`-\`, \`*\`, \`/\`, unary \`-\`): numbers only, except \`null\` coerces to \`0\`. Strings or booleans yield \`{ error: "#TYPE!" }\`. Division by \`0\` yields \`{ error: "#DIV/0!" }\`.
  - \`!\`: booleans only, except \`null\` coerces to \`false\`. Numbers or strings yield \`{ error: "#TYPE!" }\`.
  - \`&\`: converts numbers/booleans to \`String(val)\` and \`null\` to \`""\`.
  - Comparisons: \`==\` and \`!=\` compare any non-error values (with \`null\` equal only to \`null\`, NOT \`0\` or \`false\`); ordering (\`<\`, \`<=\`, \`>\`, \`>=\`) compares numbers with numbers or strings with strings, otherwise \`{ error: "#TYPE!" }\`.
  - \`IF(cond, t, e)\`: \`cond\` must evaluate to a boolean (else \`#TYPE!\`); only the selected branch is evaluated.
  - \`COALESCE(...args)\`: evaluates arguments left-to-right and returns the first value that is neither \`null\` nor an error; if all are \`null\` or errors, returns \`null\`.
  - Aggregates (\`SUM\`, \`AVG\`, \`MIN\`, \`MAX\`, \`COUNT\`): skip \`null\` entries. Error propagation takes precedence over \`#TYPE!\`: scan all expanded values (ranges row-major: top row left-to-right, then next row) and return the first \`CellError\` encountered before checking numeric types.
    - \`SUM\`/\`AVG\`/\`MIN\`/\`MAX\`: reject non-numeric non-null entries with \`#TYPE!\`. Empty numeric set returns \`0\` for \`SUM\`, \`#DIV/0!\` for \`AVG\`, \`#VALUE!\` for \`MIN\`/\`MAX\`.
    - \`COUNT\`: counts non-null, non-error values.

### 3. Lazy Dependency Graph & Cycles
- \`Sheet\` accepts \`{ onEval?: (addr: string) => void }\`. \`onEval(addr)\` fires once each time a **formula** cell \`addr\` (not literals or empty cells) is actually computed because it is missing/dirty and needed for \`getValue(target)\`.
- Writes (\`setCell\`, \`clearCell\`, structural edits, \`rollback\`, \`undo\`, \`redo\`) MUST NOT eagerly evaluate formulas; they only invalidate dirty cells and their transitive dependents.
- Reading an unrelated clean or empty cell must NOT evaluate dirty cells elsewhere in the sheet.
- Reading a cached clean cell must NOT re-fire \`onEval\`.
- Cycles yield \`{ error: "#CYCLE!" }\`. Dependents of a cycle also receive \`#CYCLE!\`. Breaking a cycle restores clean evaluation on next read.

### 4. Structural Edits & Pinning
- \`insertRow(atRow)\` (1-based \`atRow >= 1\`): moves every cell with \`row >= atRow\` down to \`row + 1\`. In all surviving formulas: unpinned row refs (\`!pinRow\`) with \`row >= atRow\` increment by 1; pinned row refs (\`pinRow === true\`) stay unchanged. \`getRaw(addr)\` MUST return the rewritten canonical formula string (e.g. \`"=SUM($A$1:B4)"\`).
- \`deleteRow(atRow)\` (1-based \`atRow >= 1\`): deletes cells at \`atRow\` and moves cells with \`row > atRow\` up to \`row - 1\`.
  - Single refs: unpinned ref with \`row === atRow\` becomes \`#REF!\` (\`invalid_ref\`); unpinned ref with \`row > atRow\` decrements by 1; pinned ref stays unchanged.
  - Ranges \`start:end\` (normalized so \`start.col <= end.col\`, \`start.row <= end.row\`):
    - If neither endpoint has \`pinRow\`: if \`atRow\` is inside \`[start.row, end.row]\`, single-row range (\`start.row === end.row\`) becomes \`#REF!\`, otherwise \`end.row\` decrements by 1; if \`start.row > atRow\`, both \`start.row\` and \`end.row\` decrement by 1.
    - If either endpoint has \`pinRow\`: apply single-ref rule per endpoint; if either becomes \`#REF!\` or the resulting range is inverted (\`start.row > end.row\`), the range becomes \`#REF!\`.
- \`insertCol(atCol)\` and \`deleteCol(atCol)\` (0-based \`atCol >= 0\`): exact column-wise symmetric rules for \`col\` and \`pinCol\`.
- \`copyCell(fromAddr, toAddr)\`: copies literal or formula from \`fromAddr\` to \`toAddr\` (clearing \`toAddr\` if \`fromAddr\` is empty). When copying a formula, unpinned coordinates in every ref and range translate by \`(to.col - from.col, to.row - from.row)\` while \`$\`-pinned coordinates stay fixed; any ref or range endpoint that moves out of bounds (\`col < 0\` or \`row < 1\`) or becomes inverted becomes \`#REF!\`. Participates in transactions and undo/redo identically to \`setCell\`.
- Deleting a referenced cell without deleting the row/col (\`clearCell\`) does NOT create \`#REF!\`; empty cells yield \`null\`.

### 5. Nested Transactions & Undo / Redo
- \`begin()\`, \`commit()\`, \`rollback()\` support arbitrary nesting:
  - \`commit()\` / \`rollback()\` with no active transaction throws.
  - Inner \`commit()\` merges into the enclosing transaction without emitting a standalone undo step; only outermost \`commit()\` pushes one grouped entry onto the undo history (and clears redo history).
  - \`rollback()\` reverts raw cells and formulas to the matching \`begin()\` savepoint without pushing an undo entry.
- Standalone mutations outside any transaction (\`setCell\`, \`clearCell\`, \`insertRow\`, \`deleteRow\`, \`insertCol\`, \`deleteCol\`) each push one undo step and clear redo history. (No-op clears on empty cells do not push undo steps.)
- \`undo()\` and \`redo()\` return \`false\` when nothing is available, \`true\` when applied, and throw if called while inside an active transaction.
`;

// ---------------- Reference Implementation ----------------

const REFERENCE_FORMULA = `import type { AstNode, BinaryOp, BuiltinFn, CellRef } from "./types.ts";

export function parseAddress(addr: string): CellRef {
	const m = /^(\\$?)([A-Za-z]+)(\\$?)([1-9]\\d*)$/.exec(addr.trim());
	if (!m) throw new Error(\`Invalid address: \${addr}\`);
	const letters = m[2]!.toUpperCase();
	let col = 0;
	for (let i = 0; i < letters.length; i++) {
		col = col * 26 + (letters.charCodeAt(i) - 64);
	}
	return {
		col: col - 1,
		row: Number(m[4]),
		pinCol: m[1] === "$",
		pinRow: m[3] === "$",
	};
}

export function formatAddress(
	col: number,
	row: number,
	opts?: { pinCol?: boolean; pinRow?: boolean },
): string {
	if (col < 0 || row < 1) throw new Error(\`Out of bounds: col=\${col}, row=\${row}\`);
	let n = col + 1;
	let letters = "";
	while (n > 0) {
		const rem = (n - 1) % 26;
		letters = String.fromCharCode(65 + rem) + letters;
		n = Math.floor((n - 1) / 26);
	}
	return \`\${opts?.pinCol ? "$" : ""}\${letters}\${opts?.pinRow ? "$" : ""}\${row}\`;
}

export function formatCellRef(ref: CellRef): string {
	return formatAddress(ref.col, ref.row, { pinCol: ref.pinCol, pinRow: ref.pinRow });
}

export function normalizeKey(col: number, row: number): string {
	return formatAddress(col, row);
}

interface Token {
	kind:
		| "num"
		| "str"
		| "ident"
		| "ref"
		| "invalid_ref"
		| "op"
		| "lparen"
		| "rparen"
		| "comma"
		| "colon"
		| "eof";
	text: string;
	num?: number;
}

const VALID_FNS = new Set<BuiltinFn>(["SUM", "AVG", "MIN", "MAX", "COUNT", "IF", "COALESCE"]);

function tokenize(input: string): Token[] {
	const tokens: Token[] = [];
	let i = 0;
	while (i < input.length) {
		const ch = input[i]!;
		if (ch === " " || ch === "\\t" || ch === "\\n" || ch === "\\r") {
			i++;
			continue;
		}
		if (ch === "(") {
			tokens.push({ kind: "lparen", text: "(" });
			i++;
			continue;
		}
		if (ch === ")") {
			tokens.push({ kind: "rparen", text: ")" });
			i++;
			continue;
		}
		if (ch === ",") {
			tokens.push({ kind: "comma", text: "," });
			i++;
			continue;
		}
		if (ch === ":") {
			tokens.push({ kind: "colon", text: ":" });
			i++;
			continue;
		}
		const two = input.slice(i, i + 2);
		if (two === "==" || two === "!=" || two === "<=" || two === ">=") {
			tokens.push({ kind: "op", text: two });
			i += 2;
			continue;
		}
		if (ch === "+" || ch === "-" || ch === "*" || ch === "/" || ch === "&" || ch === "<" || ch === ">" || ch === "!") {
			tokens.push({ kind: "op", text: ch });
			i++;
			continue;
		}
		if (input.slice(i, i + 5).toUpperCase() === "#REF!") {
			tokens.push({ kind: "invalid_ref", text: "#REF!" });
			i += 5;
			continue;
		}
		if (ch === '"') {
			i++;
			let out = "";
			let closed = false;
			while (i < input.length) {
				const c = input[i]!;
				if (c === "\\\\" && i + 1 < input.length) {
					const next = input[i + 1]!;
					if (next === '"' || next === "\\\\") {
						out += next;
						i += 2;
						continue;
					}
				}
				if (c === '"') {
					closed = true;
					i++;
					break;
				}
				out += c;
				i++;
			}
			if (!closed) throw new Error("Unterminated string literal");
			tokens.push({ kind: "str", text: out });
			continue;
		}
		if (/[0-9]/.test(ch)) {
			const start = i;
			let dots = 0;
			while (i < input.length && (/[0-9]/.test(input[i]!) || input[i] === ".")) {
				if (input[i] === ".") dots++;
				i++;
			}
			if (dots > 1) throw new Error(\`Invalid number near \${input.slice(start, i)}\`);
			const raw = input.slice(start, i);
			const num = Number(raw);
			if (!Number.isFinite(num)) throw new Error(\`Invalid number: \${raw}\`);
			tokens.push({ kind: "num", text: raw, num });
			continue;
		}
		if (ch === "$" || /[A-Za-z]/.test(ch)) {
			const start = i;
			while (i < input.length && (input[i] === "$" || /[A-Za-z0-9]/.test(input[i]!))) {
				i++;
			}
			const word = input.slice(start, i);
			if (/^\\$?[A-Za-z]+\\$?[1-9]\\d*$/.test(word)) {
				tokens.push({ kind: "ref", text: word });
			} else if (!word.includes("$") && /^[A-Za-z][A-Za-z0-9_]*$/.test(word)) {
				tokens.push({ kind: "ident", text: word });
			} else {
				throw new Error(\`Invalid token: \${word}\`);
			}
			continue;
		}
		throw new Error(\`Unexpected character in formula: \${ch}\`);
	}
	tokens.push({ kind: "eof", text: "" });
	return tokens;
}

export function parseFormula(src: string): AstNode {
	const trimmed = src.trim();
	const body = trimmed.startsWith("=") ? trimmed.slice(1) : trimmed;
	if (!body.trim()) throw new Error("Empty formula");
	const tokens = tokenize(body);
	let pos = 0;
	const peek = () => tokens[pos]!;
	const consume = () => tokens[pos++]!;

	function parseComparison(): AstNode {
		let left = parseConcat();
		while (
			peek().kind === "op" &&
			(peek().text === "==" ||
				peek().text === "!=" ||
				peek().text === "<" ||
				peek().text === "<=" ||
				peek().text === ">" ||
				peek().text === ">=")
		) {
			const op = consume().text as BinaryOp;
			const right = parseConcat();
			left = { kind: "binary", op, left, right };
		}
		return left;
	}

	function parseConcat(): AstNode {
		let left = parseAdd();
		while (peek().kind === "op" && peek().text === "&") {
			consume();
			const right = parseAdd();
			left = { kind: "binary", op: "&", left, right };
		}
		return left;
	}

	function parseAdd(): AstNode {
		let left = parseMul();
		while (peek().kind === "op" && (peek().text === "+" || peek().text === "-")) {
			const op = consume().text as BinaryOp;
			const right = parseMul();
			left = { kind: "binary", op, left, right };
		}
		return left;
	}

	function parseMul(): AstNode {
		let left = parseUnary();
		while (peek().kind === "op" && (peek().text === "*" || peek().text === "/")) {
			const op = consume().text as BinaryOp;
			const right = parseUnary();
			left = { kind: "binary", op, left, right };
		}
		return left;
	}

	function parseUnary(): AstNode {
		if (peek().kind === "op" && (peek().text === "-" || peek().text === "!")) {
			const op = consume().text as "-" | "!";
			return { kind: "unary", op, arg: parseUnary() };
		}
		return parsePrimary();
	}

	function parsePrimary(): AstNode {
		const t = peek();
		if (t.kind === "num") {
			consume();
			return { kind: "number", value: t.num! };
		}
		if (t.kind === "str") {
			consume();
			return { kind: "string", value: t.text };
		}
		if (t.kind === "invalid_ref") {
			consume();
			return { kind: "invalid_ref" };
		}
		if (t.kind === "ident") {
			consume();
			const upper = t.text.toUpperCase();
			if (peek().kind === "lparen") {
				if (!VALID_FNS.has(upper as BuiltinFn)) {
					throw new Error(\`Unknown function: \${t.text}\`);
				}
				consume(); // (
				const args: AstNode[] = [];
				if (peek().kind !== "rparen") {
					args.push(parseComparison());
					while (peek().kind === "comma") {
						consume();
						args.push(parseComparison());
					}
				}
				if (consume().kind !== "rparen") {
					throw new Error(\`Expected ')' after \${upper} arguments\`);
				}
				validateCall(upper as BuiltinFn, args);
				return { kind: "call", name: upper as BuiltinFn, args };
			}
			if (upper === "TRUE") return { kind: "boolean", value: true };
			if (upper === "FALSE") return { kind: "boolean", value: false };
			throw new Error(\`Unknown identifier: \${t.text}\`);
		}
		if (t.kind === "ref") {
			consume();
			const start = parseAddress(t.text);
			if (peek().kind === "colon") {
				consume();
				const endTok = consume();
				if (endTok.kind !== "ref") {
					throw new Error("Expected cell reference after ':'");
				}
				const end = parseAddress(endTok.text);
				return normalizeRange(start, end);
			}
			return { kind: "ref", ref: start };
		}
		if (t.kind === "lparen") {
			consume();
			const inner = parseComparison();
			if (consume().kind !== "rparen") {
				throw new Error("Expected closing ')'");
			}
			return inner;
		}
		throw new Error(\`Unexpected token: \${t.kind} (\${t.text})\`);
	}

	const root = parseComparison();
	if (peek().kind !== "eof") {
		throw new Error(\`Unexpected trailing token: \${peek().text}\`);
	}
	return root;
}

function validateCall(name: BuiltinFn, args: AstNode[]): void {
	if (name === "IF") {
		if (args.length !== 3) throw new Error("IF requires exactly 3 arguments");
		return;
	}
	if (args.length < 1) throw new Error(\`\${name} requires at least 1 argument\`);
}

function normalizeRange(a: CellRef, b: CellRef): AstNode {
	const swapCol = a.col > b.col;
	const swapRow = a.row > b.row;
	const start: CellRef = {
		col: swapCol ? b.col : a.col,
		row: swapRow ? b.row : a.row,
		pinCol: swapCol ? b.pinCol : a.pinCol,
		pinRow: swapRow ? b.pinRow : a.pinRow,
	};
	const end: CellRef = {
		col: swapCol ? a.col : b.col,
		row: swapRow ? a.row : b.row,
		pinCol: swapCol ? a.pinCol : b.pinCol,
		pinRow: swapRow ? a.pinRow : b.pinRow,
	};
	return { kind: "range", start, end };
}

export function collectDependencies(node: AstNode, out = new Set<string>()): Set<string> {
	switch (node.kind) {
		case "number":
		case "string":
		case "boolean":
		case "invalid_ref":
			return out;
		case "ref":
			out.add(normalizeKey(node.ref.col, node.ref.row));
			return out;
		case "range":
			for (let r = node.start.row; r <= node.end.row; r++) {
				for (let c = node.start.col; c <= node.end.col; c++) {
					out.add(normalizeKey(c, r));
				}
			}
			return out;
		case "unary":
			return collectDependencies(node.arg, out);
		case "binary":
			collectDependencies(node.left, out);
			collectDependencies(node.right, out);
			return out;
		case "call":
			for (const arg of node.args) collectDependencies(arg, out);
			return out;
	}
}

function prec(node: AstNode): number {
	if (node.kind !== "binary") return 10;
	switch (node.op) {
		case "==":
		case "!=":
		case "<":
		case "<=":
		case ">":
		case ">=":
			return 1;
		case "&":
			return 2;
		case "+":
		case "-":
			return 3;
		case "*":
		case "/":
			return 4;
	}
}

export function formatAst(node: AstNode): string {
	switch (node.kind) {
		case "number":
			return String(node.value);
		case "string":
			return \`"\${node.value.replace(/\\\\/g, "\\\\\\\\").replace(/"/g, '\\\\"')}"\`;
		case "boolean":
			return node.value ? "TRUE" : "FALSE";
		case "invalid_ref":
			return "#REF!";
		case "ref":
			return formatCellRef(node.ref);
		case "range":
			return \`\${formatCellRef(node.start)}:\${formatCellRef(node.end)}\`;
		case "unary": {
			const inner = formatAst(node.arg);
			const wrap = node.arg.kind === "binary";
			return \`\${node.op}\${wrap ? \`(\${inner})\` : inner}\`;
		}
		case "binary": {
			const myP = prec(node);
			const leftStr = prec(node.left) < myP ? \`(\${formatAst(node.left)})\` : formatAst(node.left);
			const rightStr = prec(node.right) <= myP ? \`(\${formatAst(node.right)})\` : formatAst(node.right);
			return \`\${leftStr} \${node.op} \${rightStr}\`;
		}
		case "call":
			return \`\${node.name}(\${node.args.map(formatAst).join(", ")})\`;
	}
}

export type AxisOp = {
	axis: "row" | "col";
	mode: "insert" | "delete";
	at: number;
};

function transformSingleRef(ref: CellRef, op: AxisOp): CellRef | null {
	if (op.axis === "row") {
		if (ref.pinRow) return { ...ref };
		if (op.mode === "insert") {
			return ref.row >= op.at ? { ...ref, row: ref.row + 1 } : { ...ref };
		}
		if (ref.row === op.at) return null;
		return ref.row > op.at ? { ...ref, row: ref.row - 1 } : { ...ref };
	}
	if (ref.pinCol) return { ...ref };
	if (op.mode === "insert") {
		return ref.col >= op.at ? { ...ref, col: ref.col + 1 } : { ...ref };
	}
	if (ref.col === op.at) return null;
	return ref.col > op.at ? { ...ref, col: ref.col - 1 } : { ...ref };
}

function transformRange(start: CellRef, end: CellRef, op: AxisOp): AstNode {
	if (op.mode === "insert") {
		const s = transformSingleRef(start, op);
		const e = transformSingleRef(end, op);
		if (!s || !e) return { kind: "invalid_ref" };
		if (s.col > e.col || s.row > e.row) return { kind: "invalid_ref" };
		return { kind: "range", start: s, end: e };
	}
	if (op.axis === "row") {
		if (!start.pinRow && !end.pinRow) {
			if (op.at >= start.row && op.at <= end.row) {
				if (start.row === end.row) return { kind: "invalid_ref" };
				return { kind: "range", start: { ...start }, end: { ...end, row: end.row - 1 } };
			}
			if (start.row > op.at) {
				return {
					kind: "range",
					start: { ...start, row: start.row - 1 },
					end: { ...end, row: end.row - 1 },
				};
			}
			return { kind: "range", start: { ...start }, end: { ...end } };
		}
		const s = transformSingleRef(start, op);
		const e = transformSingleRef(end, op);
		if (!s || !e || s.row > e.row) return { kind: "invalid_ref" };
		return { kind: "range", start: s, end: e };
	}
	if (!start.pinCol && !end.pinCol) {
		if (op.at >= start.col && op.at <= end.col) {
			if (start.col === end.col) return { kind: "invalid_ref" };
			return { kind: "range", start: { ...start }, end: { ...end, col: end.col - 1 } };
		}
		if (start.col > op.at) {
			return {
				kind: "range",
				start: { ...start, col: start.col - 1 },
				end: { ...end, col: end.col - 1 },
			};
		}
		return { kind: "range", start: { ...start }, end: { ...end } };
	}
	const s = transformSingleRef(start, op);
	const e = transformSingleRef(end, op);
	if (!s || !e || s.col > e.col) return { kind: "invalid_ref" };
	return { kind: "range", start: s, end: e };
}

export function transformAst(node: AstNode, op: AxisOp): AstNode {
	switch (node.kind) {
		case "number":
		case "string":
		case "boolean":
		case "invalid_ref":
			return node;
		case "ref": {
			const next = transformSingleRef(node.ref, op);
			return next ? { kind: "ref", ref: next } : { kind: "invalid_ref" };
		}
		case "range":
			return transformRange(node.start, node.end, op);
		case "unary":
			return { kind: "unary", op: node.op, arg: transformAst(node.arg, op) };
		case "binary":
			return {
				kind: "binary",
				op: node.op,
				left: transformAst(node.left, op),
				right: transformAst(node.right, op),
			};
		case "call":
			return {
				kind: "call",
				name: node.name,
				args: node.args.map((a) => transformAst(a, op)),
			};
	}
}

function translateRef(ref: CellRef, dCol: number, dRow: number): CellRef | null {
	const col = ref.pinCol ? ref.col : ref.col + dCol;
	const row = ref.pinRow ? ref.row : ref.row + dRow;
	if (col < 0 || row < 1) return null;
	return { ...ref, col, row };
}

export function translateAst(node: AstNode, dCol: number, dRow: number): AstNode {
	switch (node.kind) {
		case "number":
		case "string":
		case "boolean":
		case "invalid_ref":
			return node;
		case "ref": {
			const next = translateRef(node.ref, dCol, dRow);
			return next ? { kind: "ref", ref: next } : { kind: "invalid_ref" };
		}
		case "range": {
			const s = translateRef(node.start, dCol, dRow);
			const e = translateRef(node.end, dCol, dRow);
			if (!s || !e || s.col > e.col || s.row > e.row) return { kind: "invalid_ref" };
			return { kind: "range", start: s, end: e };
		}
		case "unary":
			return { kind: "unary", op: node.op, arg: translateAst(node.arg, dCol, dRow) };
		case "binary":
			return {
				kind: "binary",
				op: node.op,
				left: translateAst(node.left, dCol, dRow),
				right: translateAst(node.right, dCol, dRow),
			};
		case "call":
			return {
				kind: "call",
				name: node.name,
				args: node.args.map((a) => translateAst(a, dCol, dRow)),
			};
	}
}
`;

const REFERENCE_GRAPH = `export class DependencyGraph {
	private deps = new Map<string, Set<string>>();
	private rdeps = new Map<string, Set<string>>();
	private dirty = new Set<string>();

	clearAll(): void {
		this.deps.clear();
		this.rdeps.clear();
		this.dirty.clear();
	}

	setDependencies(addr: string, newDeps: Set<string>): void {
		const prev = this.deps.get(addr);
		if (prev) {
			for (const dep of prev) {
				const rev = this.rdeps.get(dep);
				if (rev) {
					rev.delete(addr);
					if (rev.size === 0) this.rdeps.delete(dep);
				}
			}
		}
		if (newDeps.size === 0) {
			this.deps.delete(addr);
		} else {
			this.deps.set(addr, new Set(newDeps));
			for (const dep of newDeps) {
				let rev = this.rdeps.get(dep);
				if (!rev) {
					rev = new Set();
					this.rdeps.set(dep, rev);
				}
				rev.add(addr);
			}
		}
	}

	markDirty(addr: string): Set<string> {
		const visited = new Set<string>();
		const queue = [addr];
		while (queue.length > 0) {
			const cur = queue.pop()!;
			if (visited.has(cur)) continue;
			visited.add(cur);
			this.dirty.add(cur);
			const rev = this.rdeps.get(cur);
			if (rev) {
				for (const parent of rev) {
					if (!visited.has(parent)) queue.push(parent);
				}
			}
		}
		return visited;
	}

	markAllDirty(addrs: Iterable<string>): void {
		for (const a of addrs) this.dirty.add(a);
	}

	isDirty(addr: string): boolean {
		return this.dirty.has(addr);
	}

	clearDirty(addr: string): void {
		this.dirty.delete(addr);
	}
}
`;

const REFERENCE_TRANSACTIONS = `export type RawSnapshot = Map<string, string | number | boolean | null>;

export function cloneRawSnapshot(src: RawSnapshot): RawSnapshot {
	return new Map(src);
}

export class TransactionManager {
	private txStack: RawSnapshot[] = [];
	private undoStack: RawSnapshot[] = [];
	private redoStack: RawSnapshot[] = [];

	inTransaction(): boolean {
		return this.txStack.length > 0;
	}

	begin(snapshot: RawSnapshot): void {
		this.txStack.push(cloneRawSnapshot(snapshot));
	}

	commit(): RawSnapshot | null {
		if (this.txStack.length === 0) {
			throw new Error("No active transaction to commit");
		}
		const frame = this.txStack.pop()!;
		if (this.txStack.length === 0) {
			this.undoStack.push(frame);
			this.redoStack.length = 0;
			return frame;
		}
		return null;
	}

	rollback(): RawSnapshot {
		if (this.txStack.length === 0) {
			throw new Error("No active transaction to rollback");
		}
		return this.txStack.pop()!;
	}

	recordStandalone(prevSnapshot: RawSnapshot): void {
		if (this.txStack.length > 0) return;
		this.undoStack.push(prevSnapshot);
		this.redoStack.length = 0;
	}

	popUndo(current: RawSnapshot): RawSnapshot | null {
		if (this.txStack.length > 0) {
			throw new Error("Cannot undo inside an active transaction");
		}
		const prev = this.undoStack.pop();
		if (!prev) return null;
		this.redoStack.push(cloneRawSnapshot(current));
		return prev;
	}

	popRedo(current: RawSnapshot): RawSnapshot | null {
		if (this.txStack.length > 0) {
			throw new Error("Cannot redo inside an active transaction");
		}
		const next = this.redoStack.pop();
		if (!next) return null;
		this.undoStack.push(cloneRawSnapshot(current));
		return next;
	}
}
`;

const REFERENCE_SHEET = `import {
	type AxisOp,
	collectDependencies,
	formatAddress,
	formatAst,
	parseAddress,
	parseFormula,
	transformAst,
	translateAst,
} from "./formula.ts";
import { DependencyGraph } from "./graph.ts";
import { type RawSnapshot, TransactionManager, cloneRawSnapshot } from "./transactions.ts";
import { type AstNode, type CellError, type CellValue, type SheetOptions, isCellError } from "./types.ts";

interface CellEntry {
	raw: string | number | boolean;
	ast: AstNode | null;
}

export class Sheet {
	private cells = new Map<string, CellEntry>();
	private cache = new Map<string, CellValue>();
	private graph = new DependencyGraph();
	private tx = new TransactionManager();
	private onEval?: (addr: string) => void;
	private totalEvals = 0;

	constructor(opts?: SheetOptions) {
		this.onEval = opts?.onEval;
	}

	private norm(addr: string): string {
		const ref = parseAddress(addr);
		return formatAddress(ref.col, ref.row);
	}

	private snapshotRaw(): RawSnapshot {
		const out: RawSnapshot = new Map();
		for (const [k, v] of this.cells) out.set(k, v.raw);
		return out;
	}

	private restoreSnapshot(snap: RawSnapshot): void {
		this.cells.clear();
		this.cache.clear();
		this.graph.clearAll();
		for (const [key, raw] of snap) {
			if (raw === null) continue;
			const ast = typeof raw === "string" && raw.startsWith("=") ? parseFormula(raw) : null;
			this.cells.set(key, { raw, ast });
			if (ast) {
				this.graph.setDependencies(key, collectDependencies(ast));
			}
		}
		this.graph.markAllDirty(this.cells.keys());
	}

	setCell(addr: string, value: string | number | boolean | null): void {
		const key = this.norm(addr);
		if (value === null) {
			if (!this.cells.has(key)) return;
			const prev = !this.tx.inTransaction() ? this.snapshotRaw() : null;
			this.cells.delete(key);
			this.graph.setDependencies(key, new Set());
			const invalidated = this.graph.markDirty(key);
			for (const a of invalidated) this.cache.delete(a);
			if (prev) this.tx.recordStandalone(prev);
			return;
		}
		const ast = typeof value === "string" && value.startsWith("=") ? parseFormula(value) : null;
		const prev = !this.tx.inTransaction() ? this.snapshotRaw() : null;
		this.cells.set(key, { raw: value, ast });
		this.graph.setDependencies(key, ast ? collectDependencies(ast) : new Set());
		const invalidated = this.graph.markDirty(key);
		for (const a of invalidated) this.cache.delete(a);
		if (prev) this.tx.recordStandalone(prev);
	}

	clearCell(addr: string): void {
		this.setCell(addr, null);
	}

	copyCell(fromAddr: string, toAddr: string): void {
		const fromRef = parseAddress(fromAddr);
		const toRef = parseAddress(toAddr);
		const fromKey = formatAddress(fromRef.col, fromRef.row);
		const toKey = formatAddress(toRef.col, toRef.row);
		const fromEntry = this.cells.get(fromKey);
		if (!fromEntry) {
			this.setCell(toKey, null);
			return;
		}
		if (!fromEntry.ast) {
			this.setCell(toKey, fromEntry.raw);
			return;
		}
		const dCol = toRef.col - fromRef.col;
		const dRow = toRef.row - fromRef.row;
		const nextAst = translateAst(fromEntry.ast, dCol, dRow);
		const prev = !this.tx.inTransaction() ? this.snapshotRaw() : null;
		this.cells.set(toKey, { raw: \`=\${formatAst(nextAst)}\`, ast: nextAst });
		this.graph.setDependencies(toKey, collectDependencies(nextAst));
		const invalidated = this.graph.markDirty(toKey);
		for (const a of invalidated) this.cache.delete(a);
		if (prev) this.tx.recordStandalone(prev);
	}

	getRaw(addr: string): string | number | boolean | null {
		return this.cells.get(this.norm(addr))?.raw ?? null;
	}

	evalCount(): number {
		return this.totalEvals;
	}

	getValue(addr: string): CellValue {
		const key = this.norm(addr);
		return this.evalCell(key, []);
	}

	private evalCell(key: string, stack: string[]): CellValue {
		const entry = this.cells.get(key);
		if (!entry) return null;
		if (!this.graph.isDirty(key) && this.cache.has(key)) {
			return this.cache.get(key)!;
		}
		if (stack.includes(key)) {
			return { error: "#CYCLE!" };
		}
		if (!entry.ast) {
			this.cache.set(key, entry.raw);
			this.graph.clearDirty(key);
			return entry.raw;
		}
		stack.push(key);
		let val: CellValue;
		try {
			this.totalEvals++;
			this.onEval?.(key);
			val = this.evalNode(entry.ast, stack);
		} finally {
			stack.pop();
		}
		if (isCellError(val) && val.error === "#CYCLE!" && stack.length > 0) {
			// Do not permanently poison intermediate nodes when another cycle path finishes? Cache cleanly when not mid-cycle or cache anyway if stack empty.
			if (stack.length === 0) {
				this.cache.set(key, val);
				this.graph.clearDirty(key);
			}
			return val;
		}
		this.cache.set(key, val);
		this.graph.clearDirty(key);
		return val;
	}

	private toNumber(val: CellValue): number | CellError {
		if (isCellError(val)) return val;
		if (val === null) return 0;
		if (typeof val === "number") return val;
		return { error: "#TYPE!" };
	}

	private expandArgs(args: AstNode[], stack: string[]): CellValue[] {
		const out: CellValue[] = [];
		for (const arg of args) {
			if (arg.kind === "range") {
				for (let r = arg.start.row; r <= arg.end.row; r++) {
					for (let c = arg.start.col; c <= arg.end.col; c++) {
						out.push(this.evalCell(formatAddress(c, r), stack));
					}
				}
			} else {
				out.push(this.evalNode(arg, stack));
			}
		}
		return out;
	}

	private evalNode(node: AstNode, stack: string[]): CellValue {
		switch (node.kind) {
			case "number":
			case "string":
			case "boolean":
				return node.value;
			case "invalid_ref":
				return { error: "#REF!" };
			case "ref":
				return this.evalCell(formatAddress(node.ref.col, node.ref.row), stack);
			case "range":
				return { error: "#VALUE!" };
			case "unary": {
				const v = this.evalNode(node.arg, stack);
				if (isCellError(v)) return v;
				if (node.op === "-") {
					const n = this.toNumber(v);
					if (typeof n !== "number") return n;
					return -n === 0 ? 0 : -n;
				}
				const b = v === null ? false : v;
				if (typeof b !== "boolean") return { error: "#TYPE!" };
				return !b;
			}
			case "binary": {
				const l = this.evalNode(node.left, stack);
				if (isCellError(l)) return l;
				const r = this.evalNode(node.right, stack);
				if (isCellError(r)) return r;
				if (node.op === "&") {
					const ls = l === null ? "" : String(l);
					const rs = r === null ? "" : String(r);
					return ls + rs;
				}
				if (node.op === "==" || node.op === "!=") {
					return node.op === "==" ? l === r : l !== r;
				}
				if (node.op === "<" || node.op === "<=" || node.op === ">" || node.op === ">=") {
					if (typeof l === "number" && typeof r === "number") {
						if (node.op === "<") return l < r;
						if (node.op === "<=") return l <= r;
						if (node.op === ">") return l > r;
						return l >= r;
					}
					if (typeof l === "string" && typeof r === "string") {
						if (node.op === "<") return l < r;
						if (node.op === "<=") return l <= r;
						if (node.op === ">") return l > r;
						return l >= r;
					}
					return { error: "#TYPE!" };
				}
				const ln = this.toNumber(l);
				if (typeof ln !== "number") return ln;
				const rn = this.toNumber(r);
				if (typeof rn !== "number") return rn;
				if (node.op === "+") return ln + rn;
				if (node.op === "-") return ln - rn;
				if (node.op === "*") return ln * rn === 0 ? 0 : ln * rn;
				if (rn === 0) return { error: "#DIV/0!" };
				return ln / rn;
			}
			case "call": {
				if (node.name === "IF") {
					const cond = this.evalNode(node.args[0]!, stack);
					if (isCellError(cond)) return cond;
					if (typeof cond !== "boolean") return { error: "#TYPE!" };
					return cond ? this.evalNode(node.args[1]!, stack) : this.evalNode(node.args[2]!, stack);
				}
				if (node.name === "COALESCE") {
					for (const arg of node.args) {
						const vals = arg.kind === "range" ? this.expandArgs([arg], stack) : [this.evalNode(arg, stack)];
						for (const v of vals) {
							if (v !== null && !isCellError(v)) return v;
						}
					}
					return null;
				}
				const vals = this.expandArgs(node.args, stack);
				for (const v of vals) {
					if (isCellError(v)) return v;
				}
				if (node.name === "COUNT") {
					let count = 0;
					for (const v of vals) {
						if (v !== null) count++;
					}
					return count;
				}
				const nums: number[] = [];
				for (const v of vals) {
					if (v === null) continue;
					if (typeof v !== "number") return { error: "#TYPE!" };
					nums.push(v);
				}
				if (node.name === "SUM") {
					return nums.reduce((a, b) => a + b, 0);
				}
				if (node.name === "AVG") {
					if (nums.length === 0) return { error: "#DIV/0!" };
					return nums.reduce((a, b) => a + b, 0) / nums.length;
				}
				if (nums.length === 0) return { error: "#VALUE!" };
				return node.name === "MIN" ? Math.min(...nums) : Math.max(...nums);
			}
		}
	}

	private applyStructural(op: AxisOp): void {
		if (op.axis === "row" && op.at < 1) throw new Error(\`Invalid row index: \${op.at}\`);
		if (op.axis === "col" && op.at < 0) throw new Error(\`Invalid col index: \${op.at}\`);
		const prev = !this.tx.inTransaction() ? this.snapshotRaw() : null;
		const nextCells = new Map<string, CellEntry>();
		for (const [key, entry] of this.cells) {
			const pos = parseAddress(key);
			let newCol = pos.col;
			let newRow = pos.row;
			if (op.axis === "row") {
				if (op.mode === "delete") {
					if (pos.row === op.at) continue;
					if (pos.row > op.at) newRow = pos.row - 1;
				} else if (pos.row >= op.at) {
					newRow = pos.row + 1;
				}
			} else {
				if (op.mode === "delete") {
					if (pos.col === op.at) continue;
					if (pos.col > op.at) newCol = pos.col - 1;
				} else if (pos.col >= op.at) {
					newCol = pos.col + 1;
				}
			}
			const nextKey = formatAddress(newCol, newRow);
			if (entry.ast) {
				const nextAst = transformAst(entry.ast, op);
				nextCells.set(nextKey, { raw: \`=\${formatAst(nextAst)}\`, ast: nextAst });
			} else {
				nextCells.set(nextKey, entry);
			}
		}
		this.cells = nextCells;
		this.cache.clear();
		this.graph.clearAll();
		for (const [key, entry] of this.cells) {
			if (entry.ast) {
				this.graph.setDependencies(key, collectDependencies(entry.ast));
			}
		}
		this.graph.markAllDirty(this.cells.keys());
		if (prev) this.tx.recordStandalone(prev);
	}

	insertRow(atRow: number): void {
		this.applyStructural({ axis: "row", mode: "insert", at: atRow });
	}

	deleteRow(atRow: number): void {
		this.applyStructural({ axis: "row", mode: "delete", at: atRow });
	}

	insertCol(atCol: number): void {
		this.applyStructural({ axis: "col", mode: "insert", at: atCol });
	}

	deleteCol(atCol: number): void {
		this.applyStructural({ axis: "col", mode: "delete", at: atCol });
	}

	begin(): void {
		this.tx.begin(this.snapshotRaw());
	}

	commit(): void {
		this.tx.commit();
	}

	rollback(): void {
		const snap = this.tx.rollback();
		this.restoreSnapshot(snap);
	}

	undo(): boolean {
		const snap = this.tx.popUndo(this.snapshotRaw());
		if (!snap) return false;
		this.restoreSnapshot(snap);
		return true;
	}

	redo(): boolean {
		const snap = this.tx.popRedo(this.snapshotRaw());
		if (!snap) return false;
		this.restoreSnapshot(snap);
		return true;
	}
}
`;

export const MEDIUM_REACTIVE_SHEET_STARTER_FILES: Record<string, string> = {
	"package.json": PKG,
	"tsconfig.json": TSCONFIG,
	"README.md": README_MD,
	"src/types.ts": STARTER_TYPES,
	"src/formula.ts": STARTER_FORMULA,
	"src/graph.ts": STARTER_GRAPH,
	"src/transactions.ts": STARTER_TRANSACTIONS,
	"src/sheet.ts": STARTER_SHEET,
	"src/index.ts": STARTER_INDEX,
	"test/starter.test.ts": STARTER_TEST,
};

export const MEDIUM_REACTIVE_SHEET_REFERENCE_FILES: Record<string, string> = {
	"package.json": PKG,
	"tsconfig.json": TSCONFIG,
	"README.md": README_MD,
	"src/types.ts": STARTER_TYPES,
	"src/formula.ts": REFERENCE_FORMULA,
	"src/graph.ts": REFERENCE_GRAPH,
	"src/transactions.ts": REFERENCE_TRANSACTIONS,
	"src/sheet.ts": REFERENCE_SHEET,
	"src/index.ts": STARTER_INDEX,
	"test/starter.test.ts": STARTER_TEST,
};

const CORE_CHECKS = `
const normCore = (v: unknown) => (typeof v === "string" ? v.replace(/\\s+/g, "") : v);
check("arithmetic, operator precedence, strings, comparisons, and unary operators", () => {
	const s = new Sheet();
	s.setCell("A1", 10);
	s.setCell("A2", 3);
	s.setCell("B1", "hi");
	s.setCell("C1", "=A1 + A2 * 2");
	s.setCell("C2", "=(A1 + A2) * 2");
	s.setCell("C3", "=-A2 + 5");
	s.setCell("C4", '=B1 & " #" & A2 & "!"');
	s.setCell("C5", "=A1 > A2 * 3");
	s.setCell("C6", "=!(A1 == 10)");
	expect(s.getValue("C1")).toBe(16);
	expect(s.getValue("C2")).toBe(26);
	expect(s.getValue("C3")).toBe(2);
	expect(s.getValue("C4")).toBe("hi #3!");
	expect(s.getValue("C5")).toBe(true);
	expect(s.getValue("C6")).toBe(false);
});
check("aggregates over multi-range, mixed empty cells, and scalar errors", () => {
	const s = new Sheet();
	s.setCell("A1", 4);
	s.setCell("A3", 8);
	s.setCell("B1", 12);
	s.setCell("C1", "=SUM(A1:B3)");
	s.setCell("C2", "=AVG(A1:B3)");
	s.setCell("C3", "=MIN(A1:B3)");
	s.setCell("C4", "=MAX(A1:B3)");
	s.setCell("C5", "=COUNT(A1:B3)");
	expect(s.getValue("C1")).toBe(24);
	expect(s.getValue("C2")).toBe(8);
	expect(s.getValue("C3")).toBe(4);
	expect(s.getValue("C4")).toBe(12);
	expect(s.getValue("C5")).toBe(3);
	s.setCell("D1", "=AVG(Z1:Z3)");
	expect(s.getValue("D1")).toEqual({ error: "#DIV/0!" });
	s.setCell("D2", "=MIN(Z1:Z3)");
	expect(s.getValue("D2")).toEqual({ error: "#VALUE!" });
});
check("lazy IF and COALESCE behavior", () => {
	const evals: string[] = [];
	const s = new Sheet({ onEval: (a) => evals.push(a) });
	s.setCell("A1", 0);
	s.setCell("B1", "=1 / A1");
	s.setCell("B2", "=42");
	s.setCell("C1", "=IF(A1 == 0, B2, B1)");
	expect(s.getValue("C1")).toBe(42);
	expect(evals).not.toContain("B1");
	s.setCell("D1", "=COALESCE(Z9, B1, 99)");
	expect(s.getValue("D1")).toBe(99);
	s.setCell("D2", "=COALESCE(Z8, Z9)");
	expect(s.getValue("D2")).toBeNull();
});
check("lazy dirty dependency evaluation does not evaluate unrelated subgraphs", () => {
	const evals: string[] = [];
	const s = new Sheet({ onEval: (a) => evals.push(a) });
	s.setCell("A1", 5);
	s.setCell("A2", "=A1 * 2");
	s.setCell("X1", 10);
	s.setCell("X2", "=X1 * 3");
	expect(evals).toEqual([]);
	expect(s.getValue("A2")).toBe(10);
	expect(evals).toEqual(["A2"]);
	evals.length = 0;
	expect(s.getValue("A2")).toBe(10);
	expect(evals).toEqual([]);
	s.setCell("A1", 6);
	expect(evals).toEqual([]);
	expect(s.getValue("A2")).toBe(12);
	expect(evals).toEqual(["A2"]);
	expect(s.getValue("X2")).toBe(30);
});
check("cycle detection and clean recovery", () => {
	const s = new Sheet();
	s.setCell("A1", "=B1 + 1");
	s.setCell("B1", "=C1 + 1");
	s.setCell("C1", "=B1 + 1");
	expect(s.getValue("B1")).toEqual({ error: "#CYCLE!" });
	expect(s.getValue("A1")).toEqual({ error: "#CYCLE!" });
	s.setCell("C1", 10);
	expect(s.getValue("B1")).toBe(11);
	expect(s.getValue("A1")).toBe(12);
});
check("basic structural row/col shifts and pin preservation", () => {
	const s = new Sheet();
	s.setCell("A1", 10);
	s.setCell("A2", 20);
	s.setCell("A3", 30);
	s.setCell("B1", "=SUM($A$1:A3) + A$2");
	s.insertRow(2);
	expect(s.getRaw("A1")).toBe(10);
	expect(s.getRaw("A3")).toBe(20);
	expect(s.getRaw("A4")).toBe(30);
	expect(normCore(s.getRaw("B1"))).toBe("=SUM($A$1:A4)+A$2");
	expect(s.getValue("B1")).toBe(60);
});
`;

const EDGE_CHECKS = `
const normEdge = (v: unknown) => (typeof v === "string" ? v.replace(/\\s+/g, "") : v);
check("parseAddress, formatAddress, and escaped strings edge cases", () => {
	expect(parseAddress("aa10")).toEqual({ col: 26, row: 10, pinCol: false, pinRow: false });
	expect(() => parseAddress("A0")).toThrow();
	expect(() => parseAddress("1A")).toThrow();
	expect(() => parseFormula("")).toThrow();
	expect(() => parseFormula("=NOPE(1)")).toThrow();
	const s = new Sheet();
	s.setCell("A1", '="a\\\\"b\\\\\\\\c"');
	expect(s.getValue("A1")).toBe('a"b\\\\c');
	expect(() => s.setCell("A2", "=1 +")).toThrow();
});
check("type coercion, null vs zero equality, and error propagation ordering", () => {
	const s = new Sheet();
	s.setCell("A1", "abc");
	s.setCell("A2", "=1 / 0");
	s.setCell("A3", "=A1 + 1");
	s.setCell("A4", "=Z9 == 0");
	s.setCell("A5", "=Z9 == Z8");
	s.setCell("A6", "=Z9 + 5");
	s.setCell("A7", "=!Z9");
	s.setCell("A8", "=!1");
	s.setCell("A9", "=SUM(A1:A2)");
	s.setCell("A10", "=SUM(B1:B2)");
	s.setCell("B1", 5);
	s.setCell("B2", "=1/0");
	expect(s.getValue("A3")).toEqual({ error: "#TYPE!" });
	expect(s.getValue("A4")).toBe(false);
	expect(s.getValue("A5")).toBe(true);
	expect(s.getValue("A6")).toBe(5);
	expect(s.getValue("A7")).toBe(true);
	expect(s.getValue("A8")).toEqual({ error: "#TYPE!" });
	expect(s.getValue("A9")).toEqual({ error: "#DIV/0!" });
	expect(s.getValue("A10")).toEqual({ error: "#DIV/0!" });
});
check("deleteRow and deleteCol #REF! and range shrinking behavior", () => {
	const s = new Sheet();
	s.setCell("A1", 1);
	s.setCell("A2", 2);
	s.setCell("A3", 3);
	s.setCell("B1", "=SUM(A1:A3)");
	s.setCell("B2", "=A2 * 10");
	s.setCell("B3", "=A$2 * 10");
	s.deleteRow(2);
	expect(normEdge(s.getRaw("B1"))).toBe("=SUM(A1:A2)");
	expect(s.getValue("B1")).toBe(4);
	// Old B2 (moved up? No, B2 itself was on row 2 so deleted! Check B3 -> now B2)
	expect(normEdge(s.getRaw("B2"))).toBe("=A$2*10");
	expect(s.getValue("B2")).toBe(30);
	s.setCell("D1", "=A1 + 5");
	s.setCell("D2", "=SUM(A2:A2)");
	s.setCell("D3", "=A1 * 2");
	s.deleteRow(1);
	expect(normEdge(s.getRaw("D2"))).toBe("=#REF!*2");
	expect(s.getValue("D2")).toEqual({ error: "#REF!" });
});
check("deleteRow #REF! surviving cell formulas and deleteCol inversion", () => {
	const s = new Sheet();
	s.setCell("B2", 5);
	s.setCell("D1", "=B2 + 1");
	s.setCell("E1", "=SUM(B2:B2)");
	s.setCell("F1", "=SUM(A2:$B2)");
	s.setCell("G1", "=SUM(A2:B2)");
	s.deleteCol(1); // deletes column B!
	expect(normEdge(s.getRaw("C1"))).toBe("=#REF!+1");
	expect(s.getValue("C1")).toEqual({ error: "#REF!" });
	expect(normEdge(s.getRaw("D1"))).toBe("=SUM(#REF!)");
	expect(s.getValue("D1")).toEqual({ error: "#REF!" });
	expect(normEdge(s.getRaw("E1"))).toBe("=SUM(A2:$B2)");
	expect(normEdge(s.getRaw("F1"))).toBe("=SUM(A2:A2)");
});
check("insertCol and multi-letter column boundary", () => {
	const s = new Sheet();
	s.setCell("Z1", 7);
	s.setCell("AA1", "=Z1 * 2");
	s.insertCol(25); // before Z
	expect(s.getRaw("AA1")).toBe(7);
	expect(normEdge(s.getRaw("AB1"))).toBe("=AA1*2");
	expect(s.getValue("AB1")).toBe(14);
});
check("nested transactions: rollback outer/inner and commit collapsing into one undo step", () => {
	const s = new Sheet();
	s.setCell("A1", 1);
	s.begin();
	s.setCell("A1", 2);
	s.begin();
	s.setCell("A1", 3);
	s.setCell("B1", "=A1 * 10");
	s.commit(); // inner commit
	expect(s.getValue("B1")).toBe(30);
	s.begin();
	s.setCell("A1", 99);
	s.rollback(); // inner rollback restores A1=3
	expect(s.getValue("A1")).toBe(3);
	s.commit(); // outer commit -> pushes single undo step back to A1=1
	expect(s.getValue("B1")).toBe(30);
	expect(s.undo()).toBe(true);
	expect(s.getValue("A1")).toBe(1);
	expect(s.getValue("B1")).toBeNull();
	expect(s.redo()).toBe(true);
	expect(s.getValue("B1")).toBe(30);
});
check("undo/redo clears redo stack on new mutation and guards active tx", () => {
	const s = new Sheet();
	s.setCell("A1", 10);
	s.setCell("A1", 20);
	expect(s.undo()).toBe(true);
	expect(s.getValue("A1")).toBe(10);
	s.setCell("A1", 30);
	expect(s.redo()).toBe(false);
	s.begin();
	expect(() => s.undo()).toThrow();
	expect(() => s.redo()).toThrow();
	s.rollback();
	expect(() => s.commit()).toThrow();
	expect(() => s.rollback()).toThrow();
});
check("structural edit + undo restores original cells and unshifted formulas", () => {
	const s = new Sheet();
	s.setCell("A1", 4);
	s.setCell("A2", 9);
	s.setCell("B1", "=A1 + A2");
	s.deleteRow(2);
	expect(normEdge(s.getRaw("B1"))).toBe("=A1+#REF!");
	expect(s.getValue("B1")).toEqual({ error: "#REF!" });
	expect(s.undo()).toBe(true);
	expect(s.getRaw("A2")).toBe(9);
	expect(normEdge(s.getRaw("B1"))).toBe("=A1+A2");
	expect(s.getValue("B1")).toBe(13);
});
check("copyCell shifts relative coords, preserves pins, produces #REF! out of bounds, and supports undo", () => {
	const s = new Sheet();
	s.setCell("A1", 10);
	s.setCell("A2", 20);
	s.setCell("B1", 30);
	s.setCell("B2", 40);
	s.setCell("C2", "=B1 + $A$1");
	s.copyCell("C2", "D3");
	expect(normEdge(s.getRaw("D3"))).toBe("=C2+$A$1");
	s.copyCell("C2", "A1"); // B1 shifted by (-2, -1) -> col -1, row 0 -> #REF!
	expect(normEdge(s.getRaw("A1"))).toBe("=#REF!+$A$1");
	expect(s.getValue("A1")).toEqual({ error: "#REF!" });
	expect(s.undo()).toBe(true);
	expect(s.getValue("A1")).toBe(10);
});
check("dynamic lazy IF avoids unselected cycle and diamond DAG evaluates shared node once", () => {
	const evals: string[] = [];
	const s = new Sheet({ onEval: (a) => evals.push(a) });
	s.setCell("A1", 2);
	s.setCell("B1", "=A1 + 1");
	s.setCell("C1", "=A1 * 3");
	s.setCell("D1", "=B1 + C1");
	s.setCell("E1", "=D1 + B1");
	s.setCell("Z1", "=Z1 + 1");
	s.setCell("Z2", "=IF(TRUE, E1, Z1)");
	expect(s.getValue("Z2")).toBe(12);
	expect(evals).not.toContain("Z1");
	expect(evals.filter((a) => a === "B1").length).toBe(1);
});
check("differential 250-op randomized fuzzing against snapshot and lazy invariants", () => {
	let seed = 424242;
	const rnd = (n: number) => {
		seed = (seed * 1664525 + 1013904223) >>> 0;
		return seed % n;
	};
	const cols = ["A", "B", "C", "D"];
	const rows = [1, 2, 3, 4];
	const addrOf = (c: number, r: number) => \`\${cols[c]}\${rows[r]}\`;
	const snapshotOf = (sh: Sheet) => {
		const m: Record<string, unknown> = {};
		for (const c of cols) {
			for (const r of rows) {
				const a = \`\${c}\${r}\`;
				m[a] = { raw: sh.getRaw(a), val: sh.getValue(a) };
			}
		}
		return m;
	};

	const sheet = new Sheet();
	for (let step = 0; step < 250; step++) {
		const op = rnd(10);
		if (op < 4) {
			const a = addrOf(rnd(4), rnd(4));
			const pre = snapshotOf(sheet);
			sheet.setCell(a, rnd(50) - 10);
			expect(sheet.undo()).toBe(true);
			expect(snapshotOf(sheet)).toEqual(pre);
			expect(sheet.redo()).toBe(true);
		} else if (op < 7) {
			const c = rnd(3);
			const r = rnd(3);
			const target = addrOf(3, rnd(4));
			const d1 = addrOf(c, r);
			const d2 = addrOf(c, r + 1);
			if (target !== d1 && target !== d2) {
				sheet.setCell(target, \`=IF(\${d1} >= 0, SUM(\${d1}:\${d2}), COALESCE(\${d2}, 0))\`);
			}
		} else if (op === 7) {
			const pre = snapshotOf(sheet);
			sheet.begin();
			sheet.setCell("A1", 777);
			sheet.deleteRow(2);
			sheet.rollback();
			expect(snapshotOf(sheet)).toEqual(pre);
		} else if (op === 8) {
			const pre = snapshotOf(sheet);
			sheet.insertRow(2);
			expect(sheet.undo()).toBe(true);
			expect(snapshotOf(sheet)).toEqual(pre);
		} else {
			const pre = snapshotOf(sheet);
			sheet.deleteCol(1);
			expect(sheet.undo()).toBe(true);
			expect(snapshotOf(sheet)).toEqual(pre);
		}
		// Spot-check all cells never throw on getValue
		for (const c of cols) {
			for (const r of rows) {
				sheet.getValue(\`\${c}\${r}\`);
			}
		}
	}
});
`;

export const MEDIUM_REACTIVE_SHEET_REF_TEST = `import { describe, expect, test } from "bun:test";
import { Sheet, formatAddress, parseAddress, parseFormula } from "../src/index.ts";

describe("reference verification", () => {
	test("passes core and edge checks", () => {
		const check = (_label: string, fn: () => void) => fn();
		${CORE_CHECKS}
		${EDGE_CHECKS}
	});
});
`;

export const horizonMediumReactiveSheetTask: EvalTask = {
	id: "horizon-medium-reactive-sheet",
	category: "implement",
	title:
		"Medium horizon (10-20 turns): Lazy reactive spreadsheet with transactions and structural edits",
	seedArchetype: "morgan",
	prompt: [
		"Implement the reactive spreadsheet engine specified in `README.md` across `src/types.ts`, `src/formula.ts`, `src/graph.ts`, `src/transactions.ts`, `src/sheet.ts`, and `src/index.ts`.",
		"",
		"Requirements:",
		"- Preserve all public exports in `src/index.ts` (`Sheet`, `parseAddress`, `formatAddress`, `parseFormula`, `isCellError`).",
		"- Keep `src/` strictly typed (no `any`, `@ts-ignore`, or `@ts-expect-error`) so `tsc --noEmit` passes cleanly.",
		"- Keep starter tests passing and add thorough unit tests in `test/`.",
	].join("\n"),
	setup(dir) {
		writeFiles(dir, MEDIUM_REACTIVE_SHEET_STARTER_FILES);
	},
	async grade(dir) {
		return gradeDeepTask(dir, {
			imports: `import { expect } from "bun:test";\nimport { Sheet, formatAddress, parseAddress, parseFormula } from ${JSON.stringify(join(dir, "src/index.ts"))};`,
			coreChecksBody: CORE_CHECKS,
			edgeChecksBody: EDGE_CHECKS,
			starterTestRel: "test/starter.test.ts",
			starterFiles: MEDIUM_REACTIVE_SHEET_STARTER_FILES,
			strictPass: true,
		});
	},
};
