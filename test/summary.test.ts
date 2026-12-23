import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDoc } from "../src/core/doc";
import { buildDays } from "../src/core/day";
import { summaryMarkdown, tagMinutes } from "../src/core/summary";

const day = (body: string, minute = 11 * 60) => buildDays(["2026-12-21"], { entries: parseDoc(`%% hours desk %%\n${body}\n%% /hours desk %%\n`, "2026-12-21").entries, now: { date: "2026-12-21", minute } })[0];

test("the summary rolls paths up, names the biggest children and keeps tags out of the note's tags", () => {
	const d = day("- 08:00 – 09:00 **School/Math** ★5 #focus ^a\n- 09:00 – 09:30 **School/Physics** #focus #lab ^b\n- 10:00 – 10:15 **Body** ^c");
	assert.equal(
		summaryMarkdown([d], { title: "Tracked today", ratings: true }),
		"**Tracked today:** 1h 45m · Good 1h · 1h 15m not tracked\n- School 1h 30m (Math 1h, Physics 30m)\n- Body 15m\n- Tags: `#focus` 1h 30m, `#lab` 30m\n",
	);
	assert.deepEqual(tagMinutes([d]).map((t) => t.tag), ["focus", "lab"]);
});

test("more children than shown are counted, ratings can be left out, an empty day says so", () => {
	const d = day("- 08:00 – 09:00 **S/A** ^a\n- 09:00 – 09:50 **S/B** ^b\n- 09:50 – 10:30 **S/C** ^c\n- 10:30 – 11:00 **S/D** ★5 ^d", 11 * 60);
	assert.equal(summaryMarkdown([d], { title: "Tracked today", ratings: false, children: 2 }), "**Tracked today:** 3h\n- S 3h (A 1h, B 50m, 2 more)\n");
	assert.equal(summaryMarkdown([day("")], { title: "Tracked today", ratings: true }), "**Tracked today:** nothing.\n");
});
