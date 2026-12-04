/**
 * The rule that decides whether a forecast is shown.
 *
 * Every model is tested on recent reports it never saw, against "the price
 * stays the same". Beating that baseline by a rupee over the whole test proves
 * little: on real mandi data a model that was barely ahead was behind again on
 * the next reports about as often as not. So a forecast is shown only when the
 * model was ahead
 *
 *  - by more than 2% over the whole test, and
 *  - in the earlier half of the test as well as in the later half.
 *
 * Checked on the saved prices of 4 Dec 2026 (37 stretches of 40 or more
 * reports, statistical model): of the series where the model was simply ahead
 * on the first two thirds of its test, 10 of 19 were still ahead on the last
 * third, with an error 5% below the baseline's there. With this rule 6 of 12
 * were, and the error was 10% below. For the machine-learning model the share
 * still ahead rose from 12 of 17 to 10 of 11. Fewer forecasts are shown; the
 * ones shown hold up better.
 */

/** The model's error must be lower than the baseline's by more than this share. */
export const SKILL_MARGIN = 0.02;
/** Fewer tested reports than this cannot be split into two halves that mean anything. */
const MINIMUM_ORIGINS = 6;

/**
 * `model` and `baseline` hold one number per tested report (forecast origin),
 * oldest first: the summed absolute error of the forecasts made from it.
 */
export function clearlyBeatsBaseline(
  model: readonly number[],
  baseline: readonly number[],
): boolean {
  const count = Math.min(model.length, baseline.length);
  if (count < MINIMUM_ORIGINS) return false;
  const half = Math.floor(count / 2);
  const sum = (values: readonly number[], from: number, to: number) => {
    let total = 0;
    for (let i = from; i < to; i += 1) total += values[i];
    return total;
  };
  const earlierModel = sum(model, 0, half);
  const earlierBaseline = sum(baseline, 0, half);
  const laterModel = sum(model, half, count);
  const laterBaseline = sum(baseline, half, count);
  if (![earlierModel, earlierBaseline, laterModel, laterBaseline].every(Number.isFinite)) {
    return false;
  }
  return (
    earlierModel < earlierBaseline &&
    laterModel < laterBaseline &&
    earlierModel + laterModel < (earlierBaseline + laterBaseline) * (1 - SKILL_MARGIN)
  );
}
