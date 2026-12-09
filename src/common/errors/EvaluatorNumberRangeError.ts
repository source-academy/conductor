import { EvaluatorParameterTypeError } from "./EvaluatorParameterTypeError";

/** Use at most one of the inclusive and exclusive bounds on each side. */
export type NumberRangeOptions = (
    | { min?: number; minExclusive?: never }
    | { min?: never; minExclusive: number }
) & (
    | { max?: number; maxExclusive?: never }
    | { max?: never; maxExclusive: number }
) & {
    /** `true` by default. Set to `false` to allow non-integer values. */
    integer?: boolean;
};

function describeNumberRange(options: NumberRangeOptions | string): string {
    if (typeof options === "string") return options;
    const { min, max, minExclusive, maxExclusive, integer = true } = options;
    const type = integer ? "integer" : "number";
    const lo = minExclusive ?? min;
    const hi = maxExclusive ?? max;
    if (lo !== undefined && hi !== undefined) {
        const open = minExclusive !== undefined ? "(" : "[";
        const close = maxExclusive !== undefined ? ")" : "]";
        return `${type} ∈ ${open}${lo}, ${hi}${close}`;
    }
    if (lo !== undefined) return `${type} ${minExclusive !== undefined ? ">" : "≥"} ${lo}`;
    if (hi !== undefined) return `${type} ${maxExclusive !== undefined ? "<" : "≤"} ${hi}`;
    return type;
}

/**
 * Evaluator number range error - a module function received a number outside its accepted
 * range, or a non-integer where an integer was required.
 */
export class EvaluatorNumberRangeError extends EvaluatorParameterTypeError {
    override name = "EvaluatorNumberRangeError";

    constructor(value: unknown, options: NumberRangeOptions | string, funcName: string, paramName?: string, line?: number, column?: number, fileName?: string) {
        super(funcName, paramName, describeNumberRange(options), value, line, column, fileName);
    }
}
