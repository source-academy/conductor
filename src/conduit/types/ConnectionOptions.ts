export type ConnectionState = "connecting" | "ready" | "failed" | "closed";

export interface ConnectionOptions {
    /** Positive integer milliseconds, starting at construction. Defaults to 30 seconds. */
    handshakeTimeoutMs?: number;
}
