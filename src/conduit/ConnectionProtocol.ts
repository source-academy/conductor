import { Constant } from "../common/Constant";
import { ConductorConnectionError, type ConnectionErrorCode, type ConnectionErrorDetails } from "../common/errors/ConductorConnectionError";
import { AbortServiceMessage, HelloServiceMessage, type IServiceMessage } from "../common/protocol/messages";
import { ServiceMessageType } from "../common/protocol/ServiceMessageType";
import type { ConnectionState } from "./types/ConnectionOptions";

interface QueuedOperation {
    run(): void;
    discard?(): void;
}

export class ConnectionProtocol {
    readonly ready: Promise<void>;
    state: ConnectionState = "connecting";
    private readonly __details: ConnectionErrorDetails;
    private readonly __resolve: () => void;
    private readonly __reject: (error: ConductorConnectionError) => void;
    private __failure?: ConductorConnectionError;
    private __settledReady = false;
    private __releasing = false;
    private __timer?: ReturnType<typeof setTimeout>;
    private __send?: (message: IServiceMessage) => void;
    private readonly __queued = new Map<QueuedOperation, object>();

    get failure(): ConductorConnectionError | undefined { return this.__failure; }
    get canDispatch(): boolean { return this.state === "ready" && !this.__releasing; }

    constructor(host: boolean, private readonly __onFailure: (error: ConductorConnectionError, wasReady: boolean) => void) {
        this.__details = {
            localRole: host ? "host" : "runner",
            localVersion: Constant.PROTOCOL_VERSION,
            localMinVersion: Constant.PROTOCOL_MIN_VERSION,
        };
        const deferred = Promise.withResolvers<void>();
        this.ready = deferred.promise;
        this.__resolve = deferred.resolve;
        this.__reject = deferred.reject;
        // Preloads may fail before their owner starts awaiting readiness.
        void this.ready.catch(() => {});
    }

    start(send: (message: IServiceMessage) => void, timeoutMs: number): void {
        this.__send = send;
        this.__timer = setTimeout(() => this.fail("CONDUCTOR_HANDSHAKE_TIMEOUT", `Conductor handshake did not complete within ${timeoutMs} ms`), timeoutMs);
        send(new HelloServiceMessage());
    }

    receive(message: IServiceMessage): void {
        if (this.state === "failed" || this.state === "closed") return;
        if (message.type === ServiceMessageType.ABORT) this.__abort(message.data);
        else if (message.type === ServiceMessageType.HELLO) this.__hello(message.data);
    }

    enqueue(operation: QueuedOperation, owner: object): void {
        this.assertOpen();
        if (this.canDispatch) {
            operation.run();
            return;
        }
        if (this.__queued.size >= 1024) {
            operation.discard?.();
            this.fail("CONDUCTOR_HANDSHAKE_BUFFER_LIMIT", "Too much application traffic was queued before the Conductor handshake");
            throw this.__failure;
        }
        this.__queued.set(operation, owner);
    }

    cancel(owner: object): void {
        for (const [operation, queuedOwner] of this.__queued) {
            if (queuedOwner !== owner) continue;
            this.__queued.delete(operation);
            operation.discard?.();
        }
    }

    assertOpen(): void {
        if (this.__failure) throw this.__failure;
        if (this.state === "closed") throw this.error("CONDUCTOR_CONNECTION_CLOSED", "Conductor connection is closed");
    }

    error(code: ConnectionErrorCode, message: string): ConductorConnectionError {
        return new ConductorConnectionError(code, message, this.__details);
    }

    fail(code: ConnectionErrorCode, message: string): void {
        if (this.state === "failed" || this.state === "closed") return;
        const wasReady = this.__settledReady;
        this.state = "failed";
        this.__failure = this.error(code, message);
        clearTimeout(this.__timer);
        this.__discard();
        this.__reject(this.__failure);
        this.__onFailure(this.__failure, wasReady);
    }

    close(): void {
        if (!this.__settledReady && this.state !== "failed" && this.state !== "closed") {
            this.fail("CONDUCTOR_CONNECTION_CLOSED", "Conductor connection was closed before its handshake completed");
        } else if (this.state === "ready") {
            this.state = "closed";
        }
        clearTimeout(this.__timer);
        this.__discard();
    }

    private __readHello(data: unknown): {version: number; minVersion: number} | undefined {
        if (!this.__isRecord(data) || !this.__isVersion(data.version)) {
            this.__rejectPeer("CONDUCTOR_INVALID_HANDSHAKE", "Conductor HELLO has an invalid protocol version");
            return;
        }
        const version = data.version;
        const minVersion = data.minVersion ?? (version === 0 ? 0 : undefined);
        if (!this.__isVersion(minVersion) || minVersion > version) {
            this.__details.remoteVersion = version;
            this.__rejectPeer("CONDUCTOR_INVALID_HANDSHAKE", "Conductor HELLO has an invalid minimum protocol version");
            return;
        }
        return {version, minVersion};
    }

    private __hello(data: unknown): void {
        const range = this.__readHello(data);
        if (!range) return;
        const {version, minVersion} = range;
        if (this.state === "ready") {
            if (version !== this.__details.remoteVersion || minVersion !== this.__details.remoteMinVersion) {
                this.__rejectPeer("CONDUCTOR_INVALID_HANDSHAKE", "A connected peer changed its Conductor protocol advertisement");
            }
            return;
        }
        this.__details.remoteVersion = version;
        this.__details.remoteMinVersion = minVersion;
        if (version < Constant.PROTOCOL_MIN_VERSION || Constant.PROTOCOL_VERSION < minVersion) {
            this.__rejectPeer("CONDUCTOR_PROTOCOL_MISMATCH", `Incompatible Conductor protocols: ${this.__details.localRole} supports ${Constant.PROTOCOL_MIN_VERSION}-${Constant.PROTOCOL_VERSION}, peer supports ${minVersion}-${version}. Rebuild and deploy both with compatible Conductor versions.`);
            return;
        }
        this.__release();
    }

    private __release(): void {
        clearTimeout(this.__timer);
        this.state = "ready";
        this.__releasing = true;
        try {
            while (this.__queued.size && this.state === "ready") {
                const operation = this.__queued.keys().next().value!;
                this.__queued.delete(operation);
                try { operation.run(); } catch (error) { operation.discard?.(); throw error; }
            }
            if (this.state === "ready") {
                this.__settledReady = true;
                this.__resolve();
            }
        } catch (error) {
            this.fail("CONDUCTOR_TRANSPORT_ERROR", `Failed to release Conductor application traffic: ${String(error)}`);
        } finally {
            this.__releasing = false;
        }
    }

    private __abort(data: unknown): void {
        if (!this.__isRecord(data) || !this.__isVersion(data.minVersion) ||
            (data.version !== undefined && (!this.__isVersion(data.version) || data.version < data.minVersion))) {
            this.fail("CONDUCTOR_INVALID_HANDSHAKE", "Conductor ABORT has an invalid protocol range");
            return;
        }
        if (this.__isVersion(data.version)) this.__details.remoteVersion = data.version;
        this.__details.remoteMinVersion = data.minVersion;
        const code = data.code === "CONDUCTOR_INVALID_HANDSHAKE" ? data.code : "CONDUCTOR_PROTOCOL_MISMATCH";
        this.fail(code, `Peer rejected Conductor protocol ${Constant.PROTOCOL_VERSION}; it requires at least ${data.minVersion}. Rebuild and deploy both with compatible Conductor versions.`);
    }

    private __rejectPeer(code: ConnectionErrorCode, message: string): void {
        try {
            this.__send?.(new AbortServiceMessage(Constant.PROTOCOL_MIN_VERSION, code));
        } catch {
            // Preserve the compatibility failure even if the peer has already disconnected.
        }
        this.fail(code, message);
    }

    private __discard(): void {
        for (const operation of this.__queued.keys()) {
            this.__queued.delete(operation);
            operation.discard?.();
        }
    }

    private __isVersion(value: unknown): value is number {
        return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
    }

    private __isRecord(value: unknown): value is Record<string, unknown> {
        return typeof value === "object" && value !== null;
    }
}
