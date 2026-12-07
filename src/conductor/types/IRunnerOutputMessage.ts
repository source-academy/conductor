import type { IErrorMessage } from "./IErrorMessage";
import type { IIOMessage } from "./IIOMessage";
import type { IResultMessage } from "./IResultMessage";

/** Runner-to-host messages share one channel to preserve their send order. */
export type IRunnerOutputMessage =
    | (IIOMessage & { kind: "output" | "inputRequest" })
    | (IErrorMessage & { kind: "error" })
    | (IResultMessage & { kind: "result" });
