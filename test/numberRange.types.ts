import type { NumberRangeOptions } from "../src/common/errors/EvaluatorNumberRangeError";

const cases: NumberRangeOptions[] = [
    {},
    { min: 0 },
    { maxExclusive: 10 },
    { minExclusive: 0, max: 10, integer: false },
];

// @ts-expect-error A lower bound cannot be both inclusive and exclusive.
const conflictingMinimum: NumberRangeOptions = { min: 0, minExclusive: 1 };
// @ts-expect-error An upper bound cannot be both inclusive and exclusive.
const conflictingMaximum: NumberRangeOptions = { max: 10, maxExclusive: 9 };

void [cases, conflictingMinimum, conflictingMaximum];
