export type PookieMode = "supportive";

export function parsePookieMode(_raw?: string | null): PookieMode {
	return "supportive";
}

export function getPookieMode(_argv?: string[]): PookieMode {
	return "supportive";
}

export function isSupportiveMode(_mode?: PookieMode): boolean {
	return true;
}

export function buildSessionStartContext(
	summary: string,
	_mode?: PookieMode,
	_partnerName?: string | null,
): string | null {
	return `Personal messages (your partner and personal contacts): ${summary}`;
}
