import type { EvalTask } from "../types.ts";
import {
	deepLedgerEngineTask,
	LEDGER_REF_TEST,
	LEDGER_REFERENCE_FILES,
	LEDGER_STARTER_FILES,
} from "./ledger-engine.ts";
import {
	deepQueryPlannerTask,
	QUERY_REF_TEST,
	QUERY_REFERENCE_FILES,
	QUERY_STARTER_FILES,
} from "./query-planner.ts";
import {
	CRDT_REF_TEST,
	CRDT_REFERENCE_FILES,
	CRDT_STARTER_FILES,
	deepSyncCrdtTask,
} from "./sync-crdt.ts";
import {
	deepTaskOrchestratorTask,
	ORCH_REF_TEST,
	ORCH_REFERENCE_FILES,
	ORCH_STARTER_FILES,
} from "./task-orchestrator.ts";

export const DEEP_DEV_TASKS: EvalTask[] = [
	deepLedgerEngineTask,
	deepTaskOrchestratorTask,
	deepQueryPlannerTask,
	deepSyncCrdtTask,
];

export const DEEP_DEV_REFERENCES: Record<
	string,
	{
		files: Record<string, string>;
		refTest: string;
		starterFiles: Record<string, string>;
	}
> = {
	"deep-ledger-engine": {
		files: LEDGER_REFERENCE_FILES,
		refTest: LEDGER_REF_TEST,
		starterFiles: LEDGER_STARTER_FILES,
	},
	"deep-task-orchestrator": {
		files: ORCH_REFERENCE_FILES,
		refTest: ORCH_REF_TEST,
		starterFiles: ORCH_STARTER_FILES,
	},
	"deep-query-planner": {
		files: QUERY_REFERENCE_FILES,
		refTest: QUERY_REF_TEST,
		starterFiles: QUERY_STARTER_FILES,
	},
	"deep-sync-crdt": {
		files: CRDT_REFERENCE_FILES,
		refTest: CRDT_REF_TEST,
		starterFiles: CRDT_STARTER_FILES,
	},
};
