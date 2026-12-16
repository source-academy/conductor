import { ConductorError } from "./ConductorError";
import { ErrorType } from "./ErrorType";

export type ConnectionErrorCode =
    | "CONDUCTOR_PROTOCOL_MISMATCH"
    | "CONDUCTOR_INVALID_HANDSHAKE"
    | "CONDUCTOR_HANDSHAKE_TIMEOUT"
    | "CONDUCTOR_HANDSHAKE_BUFFER_LIMIT"
    | "CONDUCTOR_TRANSPORT_ERROR"
    | "CONDUCTOR_CONNECTION_CLOSED";

export interface ConnectionErrorDetails {
    localRole: "host" | "runner";
    localVersion: number;
    localMinVersion: number;
    remoteVersion?: number;
    remoteMinVersion?: number;
}

/** A framework connection failure, distinct from an error in the user's program. */
export class ConductorConnectionError extends ConductorError {
    override name = "ConductorConnectionError";
    override readonly errorType = ErrorType.INTERNAL;
    readonly details: Readonly<ConnectionErrorDetails>;

    constructor(readonly code: ConnectionErrorCode, message: string, details: ConnectionErrorDetails) {
        super(message);
        this.details = Object.freeze({...details});
    }
}
