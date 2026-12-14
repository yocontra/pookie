import type { ArchetypeId } from "../../src/types.ts";

export interface QualityBreakdown {
	core: number;
	edge: number;
	regression: number;
	hygiene: number;
}

export interface GradeResult {
	pass: boolean;
	score: number;
	detail: string;
	qualityBreakdown?: QualityBreakdown;
}

export interface DeepTaskReferenceBundle {
	starter: Record<string, string>;
	reference: Record<string, string>;
	refTest: string;
}

export interface EvalTask {
	id: string;
	category: "debug" | "implement" | "review_plan";
	title: string;
	seedArchetype: ArchetypeId;
	prompt: string;
	timeoutMs?: number;
	setup: (workDir: string) => void;
	grade: (workDir: string) => Promise<GradeResult>;
}
