import { DEBUG_TASKS } from "./debug.ts";
import { HARD_DEV_TASKS } from "./hard-dev.ts";
import { HARD_VAL_TASKS } from "./hard-val.ts";
import { IMPLEMENT_TASKS } from "./implement.ts";
import { REVIEW_PLAN_TASKS } from "./review-plan.ts";
import type { EvalTask } from "./types.ts";

export const ALL_TASKS: EvalTask[] = [
	...DEBUG_TASKS,
	...IMPLEMENT_TASKS,
	...REVIEW_PLAN_TASKS,
];

export const HARD_ALL_TASKS: EvalTask[] = [
	...HARD_DEV_TASKS,
	...HARD_VAL_TASKS,
];

export { HARD_DEV_TASKS, HARD_VAL_TASKS };

export const SMOKE_TASK_IDS = [
	"debug-lru-ttl",
	"impl-sliding-limiter",
	"triage-incident",
];
