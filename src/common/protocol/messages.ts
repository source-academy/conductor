import { Constant } from "../Constant";
import type { ConnectionErrorCode } from "../errors/ConductorConnectionError";
import { ServiceMessageType } from "./ServiceMessageType";

export interface IServiceMessage {
    readonly type: ServiceMessageType;
    readonly data?: any;
}

export class HelloServiceMessage implements IServiceMessage {
    readonly type = ServiceMessageType.HELLO;
    readonly data = {version: Constant.PROTOCOL_VERSION, minVersion: Constant.PROTOCOL_MIN_VERSION};
}

export class AbortServiceMessage implements IServiceMessage {
    readonly type = ServiceMessageType.ABORT;
    readonly data: {minVersion: number; version: number; code: ConnectionErrorCode};

    constructor(minVersion: number, code: ConnectionErrorCode = "CONDUCTOR_PROTOCOL_MISMATCH") {
        this.data = {minVersion, version: Constant.PROTOCOL_VERSION, code};
    }
}

export const SERVICE_CHANNEL = "__service";

export function isHandshakeMessage(message: unknown): message is IServiceMessage {
    if (typeof message !== "object" || message === null || !("type" in message)) return false;
    return message.type === ServiceMessageType.HELLO || message.type === ServiceMessageType.ABORT;
}
