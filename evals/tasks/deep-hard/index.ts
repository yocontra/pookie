import type { EvalTask } from "../types.ts";
import {
	COMPILER_REF_TEST,
	COMPILER_REFERENCE_FILES,
	COMPILER_STARTER_FILES,
	deepCompilerTypecheckerTask,
} from "./compiler-typechecker.ts";
import {
	deepHttpProxyCacheTask,
	HTTP_PROXY_REF_TEST,
	HTTP_PROXY_REFERENCE_FILES,
	HTTP_PROXY_STARTER_FILES,
} from "./http-proxy-cache.ts";
import {
	deepRaftConsensusTask,
	RAFT_REF_TEST,
	RAFT_REFERENCE_FILES,
	RAFT_STARTER_FILES,
} from "./raft-consensus.ts";
import {
	deepSecAuditFixTask,
	SEC_REF_TEST,
	SEC_REFERENCE_FILES,
	SEC_STARTER_FILES,
} from "./sec-audit-fix.ts";

export interface DeepTaskReferenceBundle {
	starter: Record<string, string>;
	reference: Record<string, string>;
	refTest: string;
}

export const DEEP_HARD_TASKS: EvalTask[] = [
	deepHttpProxyCacheTask,
	deepRaftConsensusTask,
	deepCompilerTypecheckerTask,
	deepSecAuditFixTask,
];

export const DEEP_HARD_REFERENCES: Record<string, DeepTaskReferenceBundle> = {
	[deepHttpProxyCacheTask.id]: {
		starter: HTTP_PROXY_STARTER_FILES,
		reference: HTTP_PROXY_REFERENCE_FILES,
		refTest: HTTP_PROXY_REF_TEST,
	},
	[deepRaftConsensusTask.id]: {
		starter: RAFT_STARTER_FILES,
		reference: RAFT_REFERENCE_FILES,
		refTest: RAFT_REF_TEST,
	},
	[deepCompilerTypecheckerTask.id]: {
		starter: COMPILER_STARTER_FILES,
		reference: COMPILER_REFERENCE_FILES,
		refTest: COMPILER_REF_TEST,
	},
	[deepSecAuditFixTask.id]: {
		starter: SEC_STARTER_FILES,
		reference: SEC_REFERENCE_FILES,
		refTest: SEC_REF_TEST,
	},
};
