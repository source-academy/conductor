import type { ConductorError } from "../../common/errors";

export interface IErrorMessage {
    error: ConductorError;
    // A structured clone of an Error loses its subclass's name and every property added to it.
    fields?: Record<string, string | number | boolean>;
}
