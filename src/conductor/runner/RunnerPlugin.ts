import type { ConductorError } from "../../common/errors";
import { ConductorInternalError } from "../../common/errors/ConductorInternalError";
import { importExternalPlugin, importExternalModule } from "../../common/util";
import { type IConduit, type IChannelQueue, ChannelQueue, makeRpc, checkIsPluginClass, type IChannel, type IPlugin, type PluginClass, type Remote } from "../../conduit";
import type { IHostFileRpc, IHostPluginRpc } from "../host";
import type { IModulePlugin, ModuleClass } from "../module";
import { InternalChannelName, InternalPluginId } from "../strings";
import { RunnerStatus, ServiceMessageType, type Chunk, type IChunkMessage, type IIOMessage, type IRunnerOutputMessage, type IServiceMessage, type IStatusMessage, } from "../types";
import { type EvaluatorClass, type IEvaluator, type IInterfacableEvaluator, type IRunnerPlugin } from "./types";

function errorFields(error: ConductorError): Record<string, string | number | boolean> {
    // `name` is listed because a subclass may define it on its prototype.
    const entries = [["name", error?.name], ...Object.entries(error ?? {})];
    return Object.fromEntries(entries.filter(([, value]) => ["string", "number", "boolean"].includes(typeof value)));
}

@checkIsPluginClass
export class RunnerPlugin implements IRunnerPlugin {
    id = InternalPluginId.RUNNER_MAIN;

    private readonly __evaluator: IEvaluator | IInterfacableEvaluator;
    private readonly __isCompatibleWithModules: boolean;
    private readonly __conduit: IConduit;
    private readonly __fileRpc: Remote<IHostFileRpc>;
    private readonly __chunkQueue: IChannelQueue<IChunkMessage>;
    private readonly __serviceChannel: IChannel<IServiceMessage>;
    private readonly __ioQueue: IChannelQueue<IIOMessage>;
    private readonly __outputChannel: IChannel<IRunnerOutputMessage>;
    private readonly __statusChannel: IChannel<IStatusMessage>;
    private readonly __pluginRpc: Remote<IHostPluginRpc>;

    private async __startEvaluator(entryPoint: string): Promise<void> {
        try {
            await this.__evaluator.startEvaluator(entryPoint);
        } catch (error) {
            if (this.__conduit.state === "failed" || this.__conduit.state === "closed") return;
            console.error("Evaluator error:", error);
            this.updateStatus(RunnerStatus.ERROR, true);
        }
    }

    requestFile(fileName: string): Promise<string | undefined> {
        return this.__fileRpc.requestFile(fileName);
    }

    async requestChunk(): Promise<Chunk> {
        return (await this.__chunkQueue.receive()).chunk;
    }

    async requestInput(prompt?: string): Promise<string> {
        this.__outputChannel.send({ message: prompt ?? "", kind: "inputRequest" });
        const { message } = await this.__ioQueue.receive();
        return message;
    }

    tryRequestInput(): string | undefined {
        const out = this.__ioQueue.tryReceive();
        return out?.message;
    }

    // Status has its own port, so hosts still need a delivery watermark.
    private __sentCount: number = 0;

    sendOutput(message: string): void {
        this.__outputChannel.send({ kind: "output", message });
        this.__sentCount++;
    }

    sendResult(result: any): void {
        this.__outputChannel.send({ kind: "result", result });
        this.__sentCount++;
    }

    sendError(error: ConductorError): void {
        this.__outputChannel.send({ kind: "error", error, fields: errorFields(error) });
        this.__sentCount++;
    }

    updateStatus(status: RunnerStatus, isActive: boolean): void {
        this.__statusChannel.send({ status, isActive, sentCount: this.__sentCount });
    }

    async hostLoadPlugin(pluginId: string): Promise<void> {
        await this.__pluginRpc.requestLoadPlugin(pluginId);
    }

    async hostQueryPluginResolutions(pluginId: string): Promise<Record<string, string>> {
        return this.__pluginRpc.queryPluginResolutions(pluginId);
    }

    registerPlugin<Arg extends any[], T extends IPlugin>(pluginClass: PluginClass<Arg, T>, ...arg: Arg): NoInfer<T> {
        return this.__conduit.registerPlugin(pluginClass, ...arg);
    }

    unregisterPlugin(plugin: IPlugin): void {
        this.__conduit.unregisterPlugin(plugin);
    }

    registerModule<T extends IModulePlugin>(moduleClass: ModuleClass<T>): NoInfer<T> {
        if (!this.__isCompatibleWithModules) throw new ConductorInternalError("Evaluator has no data interface");
        return this.registerPlugin(moduleClass, this.__evaluator as IInterfacableEvaluator);
    }

    unregisterModule(module: IModulePlugin): void {
        this.unregisterPlugin(module);
    }

    async importAndRegisterExternalPlugin(location: string, ...arg: any[]): Promise<IPlugin> {
        const pluginClass = await importExternalPlugin(location);
        return this.registerPlugin(pluginClass as any, ...arg);
    }

    async importAndRegisterExternalModule(location: string): Promise<IModulePlugin> {
        const moduleClass = await importExternalModule(location);
        return this.registerModule(moduleClass);
    }

    static readonly channelAttach = [InternalChannelName.FILE, InternalChannelName.CHUNK, InternalChannelName.SERVICE, InternalChannelName.STANDARD_IO, InternalChannelName.STATUS, InternalChannelName.PLUGIN];
    constructor(
        conduit: IConduit,
        [fileChannel, chunkChannel, serviceChannel, ioChannel, statusChannel, pluginChannel]: IChannel<any>[],
        evaluatorClass: EvaluatorClass
    ) {
        this.__conduit = conduit;
        this.__fileRpc = makeRpc<{}, IHostFileRpc>(fileChannel, {});
        this.__chunkQueue = new ChannelQueue(chunkChannel);
        this.__serviceChannel = serviceChannel;
        this.__ioQueue = new ChannelQueue(ioChannel);
        this.__outputChannel = ioChannel;
        this.__statusChannel = statusChannel;
        this.__pluginRpc = makeRpc<{}, IHostPluginRpc>(pluginChannel, {});

        this.__evaluator = new evaluatorClass(this);
        this.__isCompatibleWithModules = (this.__evaluator as IInterfacableEvaluator).hasDataInterface ?? false;
        this.__serviceChannel.subscribe(message => {
            if (message.type === ServiceMessageType.ENTRY) void this.__startEvaluator(message.data);
        });
    }
}
