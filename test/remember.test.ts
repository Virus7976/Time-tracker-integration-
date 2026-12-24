import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDoc } from "../src/core/doc";
import { buildDays } from "../src/core/day";
import { DEFAULT_REVIEW, fitReview, openingReview } from "../src/core/remember";
import { pathStats, statLine } from "../src/core/pathStats";
import { pathMenuItems } from "../src/core/pathMenu";

test("Review's last view and range come back; anything else falls back on its own", () => {
	assert.deepEqual(fitReview({ reviewTab: "where", reviewRange: "month" }), { reviewTab: "where", reviewRange: "month" });
	assert.deepEqual(fitReview({}), DEFAULT_REVIEW);
	assert.deepEqual(fitReview({ reviewTab: "nope", reviewRange: "day" }), { reviewTab: "diary", reviewRange: "day" });
	assert.deepEqual(fitReview({ reviewTab: "year", reviewRange: 7 }), { reviewTab: "year", reviewRange: "week" });
});

test("a fresh Review opens on Goals only while some path has a goal", () => {
	assert.deepEqual(openingReview({ reviewTab: "goals", reviewRange: "month" }, false), { reviewTab: "diary", reviewRange: "month" });
	assert.deepEqual(openingReview({ reviewTab: "goals", reviewRange: "month" }, true), { reviewTab: "goals", reviewRange: "month" });
	assert.deepEqual(openingReview({ reviewTab: "year", reviewRange: "day" }, false), { reviewTab: "year", reviewRange: "day" });
});

const days = (notes: Record<string, string>) => {
	const dates = Object.keys(notes).sort();
	const entries = dates.flatMap((d) => parseDoc(`%% hours desk %%\n${notes[d]}\n%% /hours desk %%\n`, d).entries);
	return buildDays(dates, { entries, now: { date: "2026-12-24", minute: 23 * 60 } });
};

test("path stats roll children up and count days and the last one", () => {
	const s = pathStats(
		days({
			"2026-12-20": "- 08:00 – 09:00 **School/Math** ^a\n- 09:00 – 09:30 **Body** ^b",
			"2026-12-23": "- 10:00 – 10:45 **School/Physics** ^c",
		}),
	);
	assert.deepEqual(s.get("school"), { min: 105, days: 2, last: "2026-12-23" });
	assert.deepEqual(s.get("school/math"), { min: 60, days: 1, last: "2026-12-20" });
	assert.deepEqual(s.get("body"), { min: 30, days: 1, last: "2026-12-20" });
	assert.equal(statLine(s.get("school"), "2026-12-24"), "1h 45m on 2 days · last yesterday");
	assert.equal(statLine(s.get("body"), "2026-12-20"), "30m on 1 day · last today");
	assert.equal(statLine(undefined, "2026-12-24"), "Not tracked yet");
});

test("every path menu keeps one order: start, show, colour, goal, rename, archive", () => {
	const order = ["start", "show", "colour", "goal", "rename", "archive"];
	const today = pathMenuItems({ start: true, inReview: false, hasGoal: false, archived: false });
	assert.deepEqual(today.map((i) => i.id), order);
	const entry = pathMenuItems({ start: false, inReview: false, hasGoal: true, archived: false });
	assert.deepEqual(entry.map((i) => i.id), order.slice(1));
	const review = pathMenuItems({ start: true, inReview: true, hasGoal: false, archived: true });
	assert.deepEqual(review.map((i) => i.id), order);
	assert.equal(today[1].title, "Show in Review");
	assert.equal(review[1].title, "Show in diary");
	assert.equal(entry[2].title, "Change goal…");
	assert.equal(review[5].title, "Show in the picker again");
	for (const i of [...today, ...entry, ...review]) assert.ok(!i.title.includes("—"), i.title);
});
