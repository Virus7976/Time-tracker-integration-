/**
 * Choices Hours remembers between visits, so the next time opens where you left off: Review's view and
 * range. A value that is not one of the choices (an old or hand-edited data.json) falls back to the default.
 */

export const REVIEW_RANGES = ["day", "week", "month"] as const;
export const REVIEW_TABS = ["diary", "worth", "where", "gaps", "goals", "year"] as const;
export type ReviewRange = (typeof REVIEW_RANGES)[number];
export type ReviewTab = (typeof REVIEW_TABS)[number];

export interface ReviewPick {
	reviewTab: ReviewTab;
	reviewRange: ReviewRange;
}

export const DEFAULT_REVIEW: ReviewPick = { reviewTab: "diary", reviewRange: "week" };

/** Review's remembered view and range out of saved data, each checked on its own. */
export function fitReview(o: Record<string, unknown>): ReviewPick {
	const tab = o["reviewTab"], range = o["reviewRange"];
	return {
		reviewTab: (REVIEW_TABS as readonly unknown[]).includes(tab) ? (tab as ReviewTab) : DEFAULT_REVIEW.reviewTab,
		reviewRange: (REVIEW_RANGES as readonly unknown[]).includes(range) ? (range as ReviewRange) : DEFAULT_REVIEW.reviewRange,
	};
}

/**
 * What a fresh Review opens on. Goals only while some path has a goal, else the diary; Year has no range of
 * its own, so the range is kept for when you leave it.
 */
export function openingReview(p: ReviewPick, hasGoals: boolean): ReviewPick {
	return { reviewTab: p.reviewTab === "goals" && !hasGoals ? "diary" : p.reviewTab, reviewRange: p.reviewRange };
}
