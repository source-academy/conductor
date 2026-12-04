import { isHandshakeMessage } from "../common/protocol/messages";
import type { ConnectionProtocol } from "./ConnectionProtocol";
import type { Channel } from "./Channel";
import type { IChannel, Subscriber } from "./types";

export class GatedChannel<T> implements IChannel<T> {
    readonly name: string;
    private readonly __subscriptions = new Map<Subscriber<T>, Subscriber<T>>();
    private __closedReason?: Error;

    constructor(private readonly __channel: Channel<T>, private readonly __protocol: ConnectionProtocol, private readonly __service: boolean) {
        this.name = __channel.name;
        __channel.onClose(reason => {
            this.__closedReason = reason;
            this.__subscriptions.clear();
            this.__protocol.cancel(this);
        });
    }

    send(message: T, transfer: Transferable[] = []): void {
        this.__verifyOpen();
        if (this.__service && isHandshakeMessage(message)) throw new Error("Conductor manages HELLO and ABORT messages internally");
        if (this.__protocol.canDispatch) {
            this.__channel.send(message, transfer);
            return;
        }
        // Match postMessage's snapshot/transfer semantics while delivery is deferred.
        const queued = structuredClone({message, transfer}, {transfer});
        this.__protocol.enqueue({
            run: () => this.__channel.send(queued.message, queued.transfer),
            discard: () => {
                for (const value of queued.transfer) {
                    if ("close" in value && typeof value.close === "function") value.close();
                }
            },
        }, this);
    }

    subscribe(subscriber: Subscriber<T>): void {
        this.__verifyOpen();
        if (this.__subscriptions.has(subscriber)) return;
        const wrapped = (message: T) => {
            if (this.__service && isHandshakeMessage(message)) return;
            if (this.__closedReason || this.__protocol.state === "failed" || this.__protocol.state === "closed") return;
            this.__protocol.enqueue({run: () => {
                if (this.__subscriptions.has(subscriber)) subscriber(message);
            }}, this);
        };
        this.__subscriptions.set(subscriber, wrapped);
        this.__channel.subscribe(wrapped);
    }

    unsubscribe(subscriber: Subscriber<T>): void {
        const wrapped = this.__subscriptions.get(subscriber);
        if (!wrapped) return;
        this.__subscriptions.delete(subscriber);
        this.__channel.unsubscribe(wrapped);
    }

    onClose(listener: (reason: Error) => void): () => void {
        return this.__channel.onClose(listener);
    }

    close(reason?: Error): void {
        this.__channel.close(reason);
    }

    private __verifyOpen(): void {
        this.__protocol.assertOpen();
        if (this.__closedReason) throw this.__closedReason;
    }
}
