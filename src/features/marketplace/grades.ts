/**
 * Grades a farmer can put on a produce lot. A buyer picks from the same list
 * when stating a requirement: grades are matched by their exact text, so a
 * typed "FAQ" on one side could never meet an "A" on the other.
 */
export const PRODUCE_GRADES = ["A", "B", "C", "Not graded"] as const;

export type ProduceGrade = (typeof PRODUCE_GRADES)[number];
