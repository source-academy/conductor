import { Queue } from "./Queue";

export class MessageQueue<T> {
    private readonly __inputQueue: Queue<T> = new Queue();
    private readonly __promiseQueue: Queue<[(value: T) => void, (reason: Error) => void]> = new Queue();
    private __closedReason?: Error;

    push(item: T) {
        if (this.__closedReason) return;
        if (this.__promiseQueue.length !== 0) this.__promiseQueue.pop()[0](item);
        else this.__inputQueue.push(item);
    }

    async pop(): Promise<T> {
        if (this.__closedReason) throw this.__closedReason;
        if (this.__inputQueue.length !== 0) return this.__inputQueue.pop();
        return new Promise((resolve, reject) => {
            this.__promiseQueue.push([resolve, reject]);
        });
    }

    tryPop(): T | undefined {
        if (this.__closedReason) throw this.__closedReason;
        if (this.__inputQueue.length !== 0) return this.__inputQueue.pop();
        return undefined;
    }

    close(reason: Error): void {
        if (this.__closedReason) return;
        this.__closedReason = reason;
        while (this.__promiseQueue.length) this.__promiseQueue.pop()[1](reason);
        while (this.__inputQueue.length) this.__inputQueue.pop();
    }

    constructor() {
        this.push = this.push.bind(this);
    }
}
