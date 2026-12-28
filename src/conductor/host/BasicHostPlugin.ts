import type { ConductorError } from "../../common/errors";
import { importExternalPlugin } from "../../common/util";
import { checkIsPluginClass, type PluginClass, makeRpc, type IChannel, type IConduit, type IPlugin } from "../../conduit";
import { InternalPluginId, InternalChannelName } from "../strings";
import { type IChunkMessage, type IServiceMessage, RunnerStatus, EntryServiceMessage, type Chunk, type IRunnerOutputMessage, type IStatusMessage, type IIOMessage } from "../types";
import type { IHostFileRpc, IHostPlugin, IHostPluginRpc } from "./types";

@checkIsPluginClass
export abstract class BasicHostPlugin implements IHostPlugin {
    id = InternalPluginId.HOST_MAIN;

    private readonly __conduit: IConduit;
    private readonly __chunkChannel: IChannel<IChunkMessage>;
    private readonly __serviceChannel: IChannel<IServiceMessage>;
    private readonly __ioChannel: IChannel<IIOMessage>;
    private readonly __unsubscribeErrors: () => void;

    private readonly __status = new Map<RunnerStatus, boolean>();

    private __chunkCount: number = 0;

    abstract requestFile(fileName: string): Promise<string | undefined>;

    abstract requestLoadPlugin(pluginId: string): Promise<void>;

    abstract queryPluginResolutions(pluginId: string): Record<string, string>;

    startEvaluator(entryPoint: string): void {
        this.__serviceChannel.send(new EntryServiceMessage(entryPoint));
    }

    sendChunk(chunk: Chunk): void {
        this.__chunkChannel.send({ id: this.__chunkCount++, chunk });
    }

    sendInput(message: string): void {
        this.__ioChannel.send({ message });
    }

    receiveOutput?(message: string): void;

    receiveInputRequest?(prompt: string): void;

    receiveError?(message: ConductorError): void;

    isStatusActive(status: RunnerStatus): boolean {
        return this.__status.get(status) ?? false;
    }

    receiveStatusUpdate?(status: RunnerStatus, isActive: boolean, sentCount: number): void;

    receiveResult?(result: any): void;

    destroy(): void {
        this.__unsubscribeErrors();
    }

    private __receiveOutput(message: IRunnerOutputMessage): void {
        switch (message.kind) {
            case "output":
                this.receiveOutput?.(message.message);
                break;
            case "error":
                this.receiveError?.(Object.assign(message.error, message.fields));
                break;
            case "result":
                this.receiveResult?.(message.result);
                break;
            case "inputRequest":
                if (this.receiveInputRequest) this.receiveInputRequest(message.message);
                else this.receiveOutput?.(message.message);
                break;
        }
    }

    registerPlugin<Arg extends any[], T extends IPlugin>(pluginClass: PluginClass<Arg, T>, ...arg: Arg): NoInfer<T> {
        return this.__conduit.registerPlugin(pluginClass, ...arg);
    }

    unregisterPlugin(plugin: IPlugin): void {
        this.__conduit.unregisterPlugin(plugin);
    }

    async importAndRegisterExternalPlugin(location: string, ...arg: any[]): Promise<IPlugin> {
        const pluginClass = await importExternalPlugin(location);
        return this.registerPlugin(pluginClass as any, ...arg);
    }

    static readonly channelAttach = [InternalChannelName.FILE, InternalChannelName.CHUNK, InternalChannelName.SERVICE, InternalChannelName.STANDARD_IO, InternalChannelName.STATUS, InternalChannelName.PLUGIN];
    constructor(conduit: IConduit, [fileChannel, chunkChannel, serviceChannel, ioChannel, statusChannel, pluginChannel]: IChannel<any>[]) {
        this.__conduit = conduit;
        this.__unsubscribeErrors = conduit.onConnectionError(error => this.receiveError?.(error));

        makeRpc<IHostFileRpc, {}>(fileChannel, {
            requestFile: this.requestFile.bind(this)
        });

        this.__chunkChannel = chunkChannel;
        this.__serviceChannel = serviceChannel;

        this.__ioChannel = ioChannel;
        ioChannel.subscribe((message: IRunnerOutputMessage) => this.__receiveOutput(message));

        statusChannel.subscribe((statusMessage: IStatusMessage) => {
            const {status, isActive, sentCount} = statusMessage;
            this.__status.set(status, isActive);
            this.receiveStatusUpdate?.(status, isActive, sentCount);
        });

        makeRpc<IHostPluginRpc, {}>(pluginChannel, {
            requestLoadPlugin: this.requestLoadPlugin.bind(this),
            queryPluginResolutions: this.queryPluginResolutions.bind(this)
        });

    }
}
