import { ConductorInternalError } from "../common/errors/ConductorInternalError";
import type { ConductorConnectionError } from "../common/errors/ConductorConnectionError";
import { isHandshakeMessage, SERVICE_CHANNEL } from "../common/protocol/messages";
import { Channel } from "./Channel";
import { ConnectionProtocol } from "./ConnectionProtocol";
import { GatedChannel } from "./GatedChannel";
import type { ConnectionOptions, ConnectionState } from "./types/ConnectionOptions";
import type { IConduit, ILink, IPlugin, IChannel, PluginClass } from "./types";

export class Conduit implements IConduit {
    /** Resolves when the framework handshake succeeds, independently of evaluator/plugin startup. */
    readonly ready: Promise<void>;
    get state(): ConnectionState { return this.__protocol.state; }
    private __alive: boolean = true;
    private readonly __link: ILink;
    private readonly __parent: boolean;
    private readonly __channels: Map<string, Channel<any>> = new Map();
    private readonly __views = new Map<string, IChannel<any>>();
    private readonly __protocol: ConnectionProtocol;
    private readonly __errors = new Set<(error: ConductorConnectionError) => void>();
    private readonly __pluginMap: Map<string, IPlugin> = new Map();
    private readonly __plugins: IPlugin[] = [];
    private readonly __onMessage = (event: MessageEvent) => this.__handlePort(event.data);
    private readonly __onError = (event: Event) => this.__protocol.fail("CONDUCTOR_TRANSPORT_ERROR", "message" in event ? String(event.message) : "Conductor transport failed");
    private readonly __onMessageError = () => this.__protocol.fail("CONDUCTOR_TRANSPORT_ERROR", "Conductor could not deserialize a transport message");
    private readonly __consumeServiceMessage = (message: unknown): boolean => {
        if (!isHandshakeMessage(message)) return false;
        this.__protocol.receive(message);
        return true;
    };

    /** Reports fatal failures after ready has resolved. Startup failures reject ready instead. */
    onConnectionError(listener: (error: ConductorConnectionError) => void): () => void {
        this.__errors.add(listener);
        return () => { this.__errors.delete(listener); };
    }

    private __rawChannel(name: string): Channel<any> {
        if (!this.__channels.has(name)) this.__negotiateChannel(name);
        return this.__channels.get(name)!;
    }

    private __channel(name: string): IChannel<any> {
        if (!this.__views.has(name)) this.__views.set(name, new GatedChannel(this.__rawChannel(name), this.__protocol, name === SERVICE_CHANNEL));
        return this.__views.get(name)!;
    }
    private __createChannel(name: string, port: MessagePort): Channel<any> {
        return new Channel(name, port, this.__onMessageError, name === SERVICE_CHANNEL ? this.__consumeServiceMessage : undefined);
    }
    private __negotiateChannel(channelName: string): void {
        const { port1, port2 } = new MessageChannel();
        const channel = this.__createChannel(channelName, port1);
        this.__channels.set(channelName, channel);
        try {
            this.__link.postMessage([channelName, port2], [port2]);
        } catch (error) {
            port2.close();
            this.__protocol.fail("CONDUCTOR_TRANSPORT_ERROR", `Cannot negotiate Conductor channel: ${String(error)}`);
            throw error;
        }
    }
    private __verifyAlive() {
        this.__protocol.assertOpen();
        if (!this.__alive) throw new ConductorInternalError("Conduit already terminated");
    }
    registerPlugin<Arg extends any[], T extends IPlugin>(pluginClass: PluginClass<Arg, T>, ...arg: Arg): NoInfer<T> {
        this.__verifyAlive();
        const attachedChannels: IChannel<any>[] = [];
        for (const channelName of pluginClass.channelAttach) {
            attachedChannels.push(this.__channel(channelName));
        }
        const plugin = new pluginClass(this, attachedChannels, ...arg);

        if (plugin.id !== undefined) {
            if (this.__pluginMap.has(plugin.id)) throw new ConductorInternalError(`Plugin ${plugin.id} already registered`);
            this.__pluginMap.set(plugin.id, plugin);
        }

        this.__plugins.push(plugin);

        return plugin;
    }
    unregisterPlugin(plugin: IPlugin): void {
        this.__verifyAlive();
        const index = this.__plugins.indexOf(plugin);
        if (index < 0) return;
        this.__plugins.splice(index, 1);
        if (plugin.id !== undefined) {
            this.__pluginMap.delete(plugin.id);
        }
        plugin.destroy?.();
    }
    lookupPlugin(pluginId: string): IPlugin {
        this.__verifyAlive();
        if (!this.__pluginMap.has(pluginId)) throw new ConductorInternalError(`Plugin ${pluginId} not registered`);
        return this.__pluginMap.get(pluginId)!; // as the map has been checked
    }
    terminate(): void {
        if (!this.__alive) return;
        this.__alive = false;
        this.__protocol.close();
        const reason = this.__protocol.failure ?? this.__protocol.error("CONDUCTOR_CONNECTION_CLOSED", "Conductor connection is closed");
        for (const channel of this.__channels.values()) this.__cleanup(() => channel.close(reason));
        for (const plugin of this.__plugins.splice(0)) this.__cleanup(() => plugin.destroy?.());
        this.__pluginMap.clear();
        this.__views.clear();
        this.__channels.clear();
        this.__errors.clear();
        this.__cleanup(() => this.__link.removeEventListener?.("message", this.__onMessage));
        this.__cleanup(() => this.__link.removeEventListener?.("error", this.__onError));
        this.__cleanup(() => this.__link.removeEventListener?.("messageerror", this.__onMessageError));
        this.__cleanup(() => this.__link.terminate?.());
    }
    private __cleanup(action: () => void): void {
        try { action(); } catch (error) { console.error("Conductor cleanup failed", error); }
    }
    private __handlePort(data: unknown): void {
        if (!Array.isArray(data) || data.length !== 2 || typeof data[0] !== "string" || !(data[1] instanceof MessagePort)) {
            this.__protocol.fail("CONDUCTOR_TRANSPORT_ERROR", "Invalid Conductor channel negotiation message");
            return;
        }
        const [channelName, port] = data;
        if (!this.__alive) { port.close(); return; }
        if (this.__channels.has(channelName)) { // uh-oh, we already have a port for this channel
            const channel = this.__channels.get(channelName)!; // as the map has been checked
            if (this.__parent) { // extract the data and discard the messageport; child's Channel will close it
                channel.listenToPort(port);
            } else { // replace our messageport; Channel will close it
                channel.replacePort(port);
            }
        } else { // register the new channel
            const channel = this.__createChannel(channelName, port);
            this.__channels.set(channelName, channel);
        }
    }
    constructor(link: ILink, parent: boolean = false, options: ConnectionOptions = {}) {
        const timeoutMs = options.handshakeTimeoutMs ?? 30_000;
        if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > 2_147_483_647) {
            throw new RangeError("handshakeTimeoutMs must be a positive integer no greater than 2147483647");
        }
        this.__link = link;
        this.__parent = parent;
        this.__protocol = new ConnectionProtocol(parent, (error, wasReady) => {
            try {
                if (wasReady) for (const listener of [...this.__errors]) this.__cleanup(() => listener(error));
            } finally {
                this.terminate();
            }
        });
        this.ready = this.__protocol.ready;
        try {
            link.addEventListener("message", this.__onMessage);
            link.addEventListener("error", this.__onError);
            link.addEventListener("messageerror", this.__onMessageError);
            const service = this.__rawChannel(SERVICE_CHANNEL);
            this.__protocol.start(message => service.send(message), timeoutMs);
        } catch (error) {
            this.__protocol.fail("CONDUCTOR_TRANSPORT_ERROR", `Cannot initialize Conductor connection: ${String(error)}`);
        }
    }
}
