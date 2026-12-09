import type { ArchetypeId } from "../../src/types.ts";

export interface GradeResult {
	pass: boolean;
	score: number;
	detail: string;
}

export interface EvalTask {
	id: string;
	category: "debug" | "implement" | "review_plan";
	title: string;
	seedArchetype: ArchetypeId;
	prompt: string;
	setup: (workDir: string) => void;
	grade: (workDir: string) => Promise<GradeResult>;
}
