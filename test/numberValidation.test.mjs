import assert from "node:assert/strict";
import test from "node:test";

import { assertNumberWithinRange, isNumberWithinRange } from "../dist/common/index.js";

test("inclusive and exclusive bounds retain their boundary behavior", () => {
    assert.equal(isNumberWithinRange(0, { min: 0 }), true);
    assert.equal(isNumberWithinRange(0, { minExclusive: 0 }), false);
    assert.equal(isNumberWithinRange(10, { max: 10 }), true);
    assert.equal(isNumberWithinRange(10, { maxExclusive: 10 }), false);
    assert.equal(isNumberWithinRange(0.5, { minExclusive: 0, max: 1, integer: false }), true);
    assert.equal(isNumberWithinRange(0, 0, 10), true);
    assert.throws(() => assertNumberWithinRange(0, "f", { minExclusive: 0 }));
});
