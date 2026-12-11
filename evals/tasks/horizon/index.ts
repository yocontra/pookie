import type { DeepTaskReferenceBundle } from "../deep-hard/index.ts";
import type { EvalTask } from "../types.ts";
import {
	horizonLargeMiniDbTask,
	LARGE_MINI_DB_REF_TEST,
	LARGE_MINI_DB_REFERENCE_FILES,
	LARGE_MINI_DB_STARTER_FILES,
} from "./large-mini-db.ts";
import {
	horizonMediumReactiveSheetTask,
	MEDIUM_REACTIVE_SHEET_REF_TEST,
	MEDIUM_REACTIVE_SHEET_REFERENCE_FILES,
	MEDIUM_REACTIVE_SHEET_STARTER_FILES,
} from "./medium-reactive-sheet.ts";
import {
	horizonShortWindowDslTask,
	SHORT_WINDOW_REF_TEST,
	SHORT_WINDOW_REFERENCE_FILES,
	SHORT_WINDOW_STARTER_FILES,
} from "./short-window-dsl.ts";

export { horizonLargeMiniDbTask } from "./large-mini-db.ts";
export { horizonMediumReactiveSheetTask } from "./medium-reactive-sheet.ts";
export { horizonShortWindowDslTask } from "./short-window-dsl.ts";

export const HORIZON_TASKS: EvalTask[] = [
	horizonShortWindowDslTask,
	horizonMediumReactiveSheetTask,
	horizonLargeMiniDbTask,
];

export const HORIZON_REFERENCES: Record<string, DeepTaskReferenceBundle> = {
	"horizon-short-window-dsl": {
		starter: SHORT_WINDOW_STARTER_FILES,
		reference: SHORT_WINDOW_REFERENCE_FILES,
		refTest: SHORT_WINDOW_REF_TEST,
	},
	"horizon-medium-reactive-sheet": {
		starter: MEDIUM_REACTIVE_SHEET_STARTER_FILES,
		reference: MEDIUM_REACTIVE_SHEET_REFERENCE_FILES,
		refTest: MEDIUM_REACTIVE_SHEET_REF_TEST,
	},
	"horizon-large-mini-db": {
		starter: LARGE_MINI_DB_STARTER_FILES,
		reference: LARGE_MINI_DB_REFERENCE_FILES,
		refTest: LARGE_MINI_DB_REF_TEST,
	},
};
