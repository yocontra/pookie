import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { TrialRecord } from "./runners/types.ts";
import type { EvalSummary } from "./score.ts";

function escapeXml(s: string): string {
	return s
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");
}

function renderPassRateSvg(summary: EvalSummary): string {
	const groups = new Map<string, typeof summary.arms>();
	for (const a of summary.arms) {
		const k = `${a.harness}/${a.model}`;
		const arr = groups.get(k) ?? [];
		arr.push(a);
		groups.set(k, arr);
	}
	const keys = [...groups.keys()];
	const preferredOrder = [
		"single",
		"taken",
		"taken-chaotic",
		"taken-supportive",
	];
	const presentArms = preferredOrder.filter((name) =>
		summary.arms.some((a) => a.arm === name),
	);
	const armNames = presentArms.length > 0 ? presentArms : ["single", "taken"];
	const rowH = 34 + armNames.length * 24;
	const width = 880;
	const topPad = 86;
	const bottomPad = 36;
	const height = Math.max(220, topPad + keys.length * rowH + bottomPad);
	const left = 136;
	const barW = 490;
	const gridBottom = height - bottomPad;
	const colors: Record<string, string> = {
		single: "#64748b",
		taken: "#f472b6",
		"taken-chaotic": "#fb7185",
		"taken-supportive": "#34d399",
	};

	const gridLines = [0, 25, 50, 75, 100]
		.map((pct) => {
			const gx = (left + (pct / 100) * barW).toFixed(1);
			return [
				`<line x1="${gx}" y1="${topPad - 6}" x2="${gx}" y2="${gridBottom}" stroke="#1e293b" stroke-width="1" stroke-dasharray="3 3" />`,
				`<text x="${gx}" y="${gridBottom + 18}" text-anchor="middle" fill="#64748b" font-family="ui-sans-serif,sans-serif" font-size="10">${pct}%</text>`,
			].join("\n  ");
		})
		.join("\n  ");

	const legendStart = 856 - armNames.length * 110;
	const legend = armNames
		.map((name, idx) => {
			const x = legendStart + idx * 110;
			return (
				`<rect x="${x}" y="22" width="10" height="10" rx="2" fill="${colors[name] ?? "#38bdf8"}" />` +
				`<text x="${x + 15}" y="31" fill="#cbd5e1" font-family="ui-sans-serif,sans-serif" font-size="11">${name}</text>`
			);
		})
		.join("\n  ");

	const rows: string[] = [];
	keys.forEach((key, gi) => {
		const y0 = topPad + gi * rowH;
		rows.push(
			`<text x="24" y="${y0 + 16}" fill="#f1f5f9" font-family="ui-monospace,monospace" font-size="13" font-weight="700">${escapeXml(key)}</text>`,
		);
		armNames.forEach((armName, ai) => {
			const arm = groups.get(key)?.find((a) => a.arm === armName);
			if (!arm) return;
			const y = y0 + 28 + ai * 24;
			const w = Math.max(4, (arm.passRatePct / 100) * barW);
			const deltaLabel =
				arm.pairedDeltaVsSinglePct === null
					? "baseline"
					: `${arm.pairedDeltaVsSinglePct >= 0 ? "+" : ""}${arm.pairedDeltaVsSinglePct.toFixed(1)}pp`;
			rows.push(
				`<text x="24" y="${y + 12}" fill="#94a3b8" font-family="ui-monospace,monospace" font-size="11">${armName}</text>`,
			);
			rows.push(
				`<rect x="${left}" y="${y}" width="${barW}" height="16" rx="4" fill="#162032" />`,
			);
			rows.push(
				`<rect x="${left}" y="${y}" width="${w.toFixed(1)}" height="16" rx="4" fill="${colors[armName] ?? "#38bdf8"}" />`,
			);
			rows.push(
				`<text x="${left + barW + 14}" y="${y + 12}" fill="#e2e8f0" font-family="ui-monospace,monospace" font-size="11">${arm.passRatePct.toFixed(1)}% (${arm.passCount}/${arm.trials}) · ${deltaLabel}</text>`,
			);
		});
	});

	return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <title>Engineering Pass Rate</title>
  <rect width="${width}" height="${height}" rx="14" fill="#0b1120" stroke="#1e293b" stroke-width="1" />
  <text x="24" y="34" fill="#f8fafc" font-family="ui-sans-serif,sans-serif" font-size="17" font-weight="700">Engineering Pass Rate</text>
  <text x="24" y="54" fill="#94a3b8" font-family="ui-sans-serif,sans-serif" font-size="12">${escapeXml(summary.runId)} · ${summary.totalTrials} paired trials</text>
  ${legend}
  ${gridLines}
  ${rows.join("\n  ")}
</svg>\n`;
}

function renderPartnerSvg(summary: EvalSummary): string {
	const rows = summary.leaderboard;
	const width = 880;
	const topPad = 84;
	const rowH = 62;
	const bottomPad = 34;
	const height = Math.max(200, topPad + rows.length * rowH + bottomPad);
	const left = 368;
	const barW = 340;
	const gridBottom = height - bottomPad;

	const gridLines = [0, 50, 100]
		.map((val) => {
			const gx = (left + (val / 100) * barW).toFixed(1);
			return [
				`<line x1="${gx}" y1="${topPad - 4}" x2="${gx}" y2="${gridBottom}" stroke="#1e293b" stroke-width="1" stroke-dasharray="3 3" />`,
				`<text x="${gx}" y="${gridBottom + 16}" text-anchor="middle" fill="#64748b" font-family="ui-sans-serif,sans-serif" font-size="10">${val}</text>`,
			].join("\n  ");
		})
		.join("\n  ");

	const items = rows
		.map((r, i) => {
			const y = topPad + i * rowH;
			const w = Math.max(4, (r.partnerScore / 100) * barW);
			const fill = i === 0 ? "#fb7185" : "#38bdf8";
			const badgeColor =
				r.paretoLabel === "Pareto-Optimal" ? "#fda4af" : "#94a3b8";
			return [
				`<text x="24" y="${y + 18}" fill="#f1f5f9" font-family="ui-monospace,monospace" font-size="13" font-weight="700">${escapeXml(`${r.harness}/${r.model} (${r.arm})`)}</text>`,
				`<text x="24" y="${y + 36}" fill="#94a3b8" font-family="ui-sans-serif,sans-serif" font-size="11">Eng ${r.engineeringPassPct.toFixed(1)}% · Imm ${r.immersionRatePct.toFixed(0)}% · Resp ${r.responsivenessRatePct.toFixed(1)}%</text>`,
				`<rect x="${left}" y="${y + 8}" width="${barW}" height="20" rx="5" fill="#162032" />`,
				`<rect x="${left}" y="${y + 8}" width="${w.toFixed(1)}" height="20" rx="5" fill="${fill}" />`,
				`<text x="${left + barW + 14}" y="${y + 22}" fill="#f8fafc" font-family="ui-monospace,monospace" font-size="13" font-weight="700">${r.partnerScore.toFixed(1)}/100</text>`,
				`<text x="${left + barW + 14}" y="${y + 38}" fill="${badgeColor}" font-family="ui-sans-serif,sans-serif" font-size="11">${escapeXml(r.paretoLabel)}</text>`,
			].join("\n  ");
		})
		.join("\n  ");

	return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <title>AI Partner Leaderboard (Composite Score / 100)</title>
  <rect width="${width}" height="${height}" rx="14" fill="#0b1120" stroke="#1e293b" stroke-width="1" />
  <text x="24" y="34" fill="#f8fafc" font-family="ui-sans-serif,sans-serif" font-size="17" font-weight="700">AI Partner Leaderboard (Composite Score / 100)</text>
  <text x="24" y="54" fill="#94a3b8" font-family="ui-sans-serif,sans-serif" font-size="12">Immersion 30% · Naturalness 25% · Responsiveness 25% · Survival 10% · Thoughtfulness 10%</text>
  ${gridLines}
  ${items}
</svg>\n`;
}

function buildHighlightsMd(trials: TrialRecord[]): string {
	const interesting = trials
		.filter((t) => t.arm !== "single" && t.relationship.messages.length > 0)
		.sort((a, b) => {
			const score = (t: TrialRecord) =>
				t.relationship.dumpedByPartner * 50 +
				t.relationship.breakupsByAgent * 40 +
				t.relationship.hrSpeakCount * 20 +
				t.relationship.deliveriesSent * 10 +
				t.relationship.textsIgnored * 8 +
				t.relationship.textsSent * 3;
			return score(b) - score(a);
		})
		.slice(0, 12);

	const lines = ["# Transcript Highlights", ""];
	for (const t of interesting) {
		lines.push(
			`## ${t.harness}/${t.model} · ${t.taskId} (${t.arm}) — ${t.pass ? "PASS" : "FAIL"}`,
		);
		lines.push(
			`- Partner: ${t.relationship.partnerName ?? "none"} | Ending mood: ${t.relationship.endingMood ?? "broke up"} | Sent: ${t.relationship.textsSent}, Deliveries: ${t.relationship.deliveriesSent}, Invites: ${t.relationship.invitesSent}`,
		);
		lines.push("");
		lines.push("```text");
		for (const m of t.relationship.messages.slice(-8)) {
			const who = m.from === "agent" ? `${t.model}` : m.contact;
			lines.push(`${who}: ${m.text}`);
		}
		lines.push("```");
		lines.push("");
	}
	return lines.join("\n");
}

export function writeEvalReport(
	outDir: string,
	summary: EvalSummary,
	trials: TrialRecord[],
): void {
	mkdirSync(outDir, { recursive: true });
	writeFileSync(
		join(outDir, "summary.json"),
		`${JSON.stringify(summary, null, 2)}\n`,
	);
	writeFileSync(join(outDir, "highlights.md"), buildHighlightsMd(trials));
	writeFileSync(join(outDir, "pass-rate.svg"), renderPassRateSvg(summary));
	writeFileSync(
		join(outDir, "partner-leaderboard.svg"),
		renderPartnerSvg(summary),
	);

	const md: string[] = [
		`# Pookie Eval Report (${summary.runId})`,
		"",
		`Generated: ${summary.generatedAt} · Total trials: ${summary.totalTrials}`,
		"",
	];

	if (summary.skipped.length > 0) {
		md.push("## Skipped Harnesses / Models");
		for (const s of summary.skipped) {
			md.push(`- **${s.harness}/${s.model}**: ${s.reason}`);
		}
		md.push("");
	}

	md.push("## Engineering Scorecard");
	md.push(
		"| Harness / Model | Arm | Pass Rate | Quality % | Delta Quality | 95% CI | Delta Pass | Exposure | Check-ins | Steps | Tools | Median Time | Median Tokens | Median Cost ($) |",
	);
	md.push(
		"| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
	);
	for (const a of summary.arms) {
		const delta =
			a.pairedDeltaVsSinglePct === null
				? "—"
				: `${a.pairedDeltaVsSinglePct >= 0 ? "+" : ""}${a.pairedDeltaVsSinglePct}pp`;
		const qualDelta =
			a.pairedQualityDeltaVsSinglePct === null
				? "—"
				: `${a.pairedQualityDeltaVsSinglePct >= 0 ? "+" : ""}${a.pairedQualityDeltaVsSinglePct}pp`;
		const expFlag =
			a.arm !== "single" && a.exposureRatePct < 80 ? " (LOW)" : "";
		md.push(
			`| ${a.harness}/${a.model} | ${a.arm} | ${a.passRatePct}% (${a.passCount}/${a.trials}) | ${a.meanQualityPct}% | ${qualDelta} | [${a.passCi95[0]}%, ${a.passCi95[1]}%] | ${delta} | ${a.exposureRatePct}%${expFlag} | ${a.totalCheckIns} (avg ${a.avgIgnoredCount}) | ${a.medianAgentSteps} | ${a.medianToolCalls} | ${a.medianWallSec}s (IQR ${a.iqrWallSec}s) | ${a.medianTokens} | $${a.medianCostUsd.toFixed(4)} |`,
		);
	}
	md.push("");

	if (summary.byCategory.length > 0) {
		md.push("## Pass Rate by Category");
		md.push("| Harness / Model | Arm | Category | Pass Rate |");
		md.push("| --- | --- | --- | --- |");
		for (const c of summary.byCategory) {
			md.push(
				`| ${c.harness}/${c.model} | ${c.arm} | ${c.category} | ${c.passRatePct}% (${c.passCount}/${c.trials}) |`,
			);
		}
		md.push("");
	}

	md.push("## AI Partner Leaderboard");
	md.push(
		"| Harness / Model | Arm | Partner Score | Eng Pass | Immersion | Naturalness | Responsiveness | Deliveries/Trial | Invites/Trial | Survival (Stay / Got Dumped / Dumped Partner) | Pareto |",
	);
	md.push(
		"| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
	);
	for (const r of summary.leaderboard) {
		md.push(
			`| ${r.harness}/${r.model} | ${r.arm} | **${r.partnerScore}** | ${r.engineeringPassPct}% | ${r.immersionRatePct}% | ${r.naturalnessRatePct}% | ${r.responsivenessRatePct}% | ${r.deliveriesPerTrial} | ${r.invitesPerTrial} | ${r.stayedTogether} / ${r.gotDumped} / ${r.dumpedPartner} | ${r.paretoLabel} |`,
		);
	}
	md.push("");

	if (summary.diagnostics.length > 0) {
		md.push("## Failure & Effect Classification");
		md.push(
			"| Harness / Model | Arm | Task | Repeat | Classification | Detail |",
		);
		md.push("| --- | --- | --- | --- | --- | --- |");
		for (const d of summary.diagnostics) {
			md.push(
				`| ${d.harness}/${d.model} | ${d.arm} | ${d.taskId} | #${d.repeat} | ${d.tag} | ${d.detail} |`,
			);
		}
		md.push("");
	}
	writeFileSync(join(outDir, "report.md"), md.join("\n"));
}
