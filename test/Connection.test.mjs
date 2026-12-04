import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { MessageChannel } from "node:worker_threads";

import { ConductorConnectionError } from "../dist/common/index.js";
import { Conduit, ChannelQueue, makeRpc } from "../dist/conduit/index.js";
import { BasicHostPlugin } from "../dist/conductor/host/index.js";
import { RunnerPlugin } from "../dist/conductor/runner/index.js";
import { ServiceMessageType } from "../dist/conductor/types/index.js";

const hello = (version = 1, minVersion = 1) => ({type: ServiceMessageType.HELLO, data: {version, minVersion}});
const abort = (version = 2, minVersion = 2) => ({type: ServiceMessageType.ABORT, data: {version, minVersion}});
const turn = () => new Promise(resolve => setImmediate(resolve));

function isolated(t, options = {}) {
    const events = new EventTarget();
    const ports = new Map();
    let terminated = 0;
    const link = {
        addEventListener: events.addEventListener.bind(events),
        removeEventListener: events.removeEventListener.bind(events),
        postMessage([name, port]) { ports.set(name, port); port.start(); },
        terminate() { terminated++; }
    };
    const conduit = new Conduit(link, true, {handshakeTimeoutMs: 1000, ...options});
    t.after(() => { conduit.terminate(); for (const port of ports.values()) port.close(); });
    return {conduit, ports, events, get terminated() { return terminated; }};
}

function connected(t) {
    const {port1, port2} = new MessageChannel();
    function link(port) {
        port.start();
        return {
            addEventListener: port.addEventListener.bind(port),
            removeEventListener: port.removeEventListener.bind(port),
            postMessage: port.postMessage.bind(port),
            terminate: () => port.close()
        };
    }
    const host = new Conduit(link(port1), true);
    const runner = new Conduit(link(port2));
    t.after(() => { host.terminate(); runner.terminate(); });
    return {host, runner};
}

class TestHost extends BasicHostPlugin {
    async requestFile() { return ""; }
    async requestLoadPlugin() {}
    queryPluginResolutions() { return {}; }
}

class Feature {
    static channelAttach = ["autocomplete"];
    constructor(_conduit, [channel]) { this.channel = channel; }
}

test("plugin-only connections become ready without an evaluator or ENTRY", {timeout: 3000}, async t => {
    const {host, runner} = connected(t);
    const hostFeature = host.registerPlugin(Feature);
    const runnerFeature = runner.registerPlugin(Feature);
    const received = Promise.withResolvers();
    runnerFeature.channel.subscribe(received.resolve);
    hostFeature.channel.send({complete: "pri"});
    await Promise.all([host.ready, runner.ready]);
    assert.equal(host.state, "ready");
    assert.deepEqual(await received.promise, {complete: "pri"});
});

test("HELLO advertises the complete supported range", {timeout: 3000}, async t => {
    const {conduit, ports} = isolated(t);
    const [message] = await once(ports.get("__service"), "message");
    assert.deepEqual(message, hello());
    conduit.terminate();
    await assert.rejects(conduit.ready, {code: "CONDUCTOR_CONNECTION_CLOSED"});
});

for (const [label, message, code, remoteVersion, remoteMinVersion] of [
    ["legacy peer", {type: ServiceMessageType.HELLO, data: {version: 0}}, "CONDUCTOR_PROTOCOL_MISMATCH", 0, 0],
    ["new peer requiring a newer host", hello(2, 2), "CONDUCTOR_PROTOCOL_MISMATCH", 2, 2],
    ["missing minimum", {type: ServiceMessageType.HELLO, data: {version: 1}}, "CONDUCTOR_INVALID_HANDSHAKE", 1, undefined],
    ["reversed range", hello(1, 2), "CONDUCTOR_INVALID_HANDSHAKE", 1, undefined],
    ["noninteger version", hello(1.5, 1), "CONDUCTOR_INVALID_HANDSHAKE", undefined, undefined],
    ["malformed ABORT", {type: ServiceMessageType.ABORT, data: null}, "CONDUCTOR_INVALID_HANDSHAKE", undefined, undefined],
    ["ABORT requiring a newer version", abort(), "CONDUCTOR_PROTOCOL_MISMATCH", 2, 2],
    ["invalid ABORT range", abort(1, 2), "CONDUCTOR_INVALID_HANDSHAKE", undefined, undefined]
]) {
    test(`rejects ${label} with structured details before any ENTRY`, {timeout: 3000}, async t => {
        const harness = isolated(t);
        const host = harness.conduit.registerPlugin(TestHost);
        const service = harness.ports.get("__service");
        const messages = [];
        service.on("message", value => messages.push(value));
        host.startEvaluator("/main.py");
        service.postMessage(message);
        await assert.rejects(harness.conduit.ready, error => {
            assert.ok(error instanceof ConductorConnectionError);
            assert.equal(error.code, code);
            assert.deepEqual(error.details, {
                localRole: "host", localVersion: 1, localMinVersion: 1,
                ...(remoteVersion === undefined ? {} : {remoteVersion}),
                ...(remoteMinVersion === undefined ? {} : {remoteMinVersion})
            });
            return true;
        });
        await turn();
        assert.ok(messages.every(value => value.type !== ServiceMessageType.ENTRY));
        assert.equal(harness.conduit.state, "failed");
        assert.equal(harness.terminated, 1);
    });
}

test("a compatible future peer releases ENTRY without waiting for evaluation", {timeout: 3000}, async t => {
    const {conduit, ports} = isolated(t);
    const host = conduit.registerPlugin(TestHost);
    host.startEvaluator("/main.py");
    const service = ports.get("__service");
    const entry = new Promise(resolve => service.on("message", message => {
        if (message.type === ServiceMessageType.ENTRY) resolve(message.data);
    }));
    service.postMessage(hello(2, 1));
    await conduit.ready;
    assert.equal(await entry, "/main.py");
});

test("constructor RPC waits for compatibility and then completes", {timeout: 3000}, async t => {
    const {host, runner} = connected(t);
    class Client {
        static channelAttach = ["feature-rpc"];
        constructor(_conduit, [channel]) { this.result = makeRpc(channel, {}).complete("pri"); }
    }
    class Server {
        static channelAttach = ["feature-rpc"];
        constructor(conduit, [channel]) {
            makeRpc(channel, {complete(prefix) {
                assert.equal(conduit.state, "ready");
                return `${prefix}nt`;
            }});
        }
    }
    const client = host.registerPlugin(Client);
    runner.registerPlugin(Server);
    assert.equal(await client.result, "print");
});

test("queued sends preserve snapshots, transfer ownership, and order", {timeout: 3000}, async t => {
    const {conduit, ports} = isolated(t);
    const {channel} = conduit.registerPlugin(Feature);
    const buffer = new Uint8Array([42]).buffer;
    const message = {text: "original", buffer};
    channel.send(message, [buffer]);
    assert.equal(buffer.byteLength, 0);
    message.text = "changed";
    channel.send({text: "second"});
    const received = [];
    const done = Promise.withResolvers();
    ports.get("autocomplete").on("message", value => {
        received.push(value);
        if (received.length === 2) done.resolve();
    });
    ports.get("__service").postMessage(hello());
    await conduit.ready;
    await done.promise;
    assert.deepEqual(received.map(value => value.text), ["original", "second"]);
    assert.equal(new Uint8Array(received[0].buffer)[0], 42);
});

test("incoming plugin traffic is gated until HELLO", {timeout: 3000}, async t => {
    const {conduit, ports} = isolated(t);
    const {channel} = conduit.registerPlugin(Feature);
    const received = [];
    const done = Promise.withResolvers();
    channel.subscribe(value => { received.push(value); done.resolve(); });
    ports.get("autocomplete").postMessage("suggestion");
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.deepEqual(received, []);
    ports.get("__service").postMessage(hello());
    await conduit.ready;
    await done.promise;
    assert.deepEqual(received, ["suggestion"]);
});

test("a timeout rejects readiness and pending RPC/input waits with the same error", {timeout: 3000}, async t => {
    const {conduit} = isolated(t, {handshakeTimeoutMs: 20});
    const {channel} = conduit.registerPlugin(Feature);
    const rpc = makeRpc(channel, {}).complete("pri");
    const input = new ChannelQueue(channel).receive();
    const results = await Promise.allSettled([conduit.ready, rpc, input]);
    assert.ok(results.every(result => result.status === "rejected"));
    assert.equal(results[0].reason.code, "CONDUCTOR_HANDSHAKE_TIMEOUT");
    assert.equal(results[0].reason, results[1].reason);
    assert.equal(results[0].reason, results[2].reason);
});

for (const type of ["error", "messageerror"]) {
    test(`${type} rejects readiness and terminates exactly once`, async t => {
        const harness = isolated(t);
        harness.events.dispatchEvent(new Event(type));
        await assert.rejects(harness.conduit.ready, {code: "CONDUCTOR_TRANSPORT_ERROR"});
        harness.events.dispatchEvent(new Event(type));
        harness.conduit.terminate();
        assert.equal(harness.terminated, 1);
    });
}

test("synchronous link setup failure becomes a rejected readiness promise", async () => {
    let terminated = 0;
    const conduit = new Conduit({
        addEventListener() {},
        postMessage() { throw new Error("worker load failed"); },
        terminate() { terminated++; }
    }, true);
    await assert.rejects(conduit.ready, {code: "CONDUCTOR_TRANSPORT_ERROR"});
    assert.throws(() => conduit.registerPlugin(Feature), {code: "CONDUCTOR_TRANSPORT_ERROR"});
    assert.equal(terminated, 1);
});

test("late ABORT reports through receiveError, then terminates", {timeout: 3000}, async t => {
    const harness = isolated(t);
    const host = harness.conduit.registerPlugin(TestHost);
    const received = Promise.withResolvers();
    const errors = [];
    host.receiveError = error => {
        assert.equal(harness.terminated, 0);
        errors.push(error);
        received.resolve(error);
    };
    const service = harness.ports.get("__service");
    service.postMessage(hello());
    await harness.conduit.ready;
    service.postMessage(abort());
    const error = await received.promise;
    assert.equal(error.code, "CONDUCTOR_PROTOCOL_MISMATCH");
    assert.equal(error.details.remoteMinVersion, 2);
    assert.equal(harness.terminated, 1);
    assert.equal(errors.length, 1);
});

test("identical HELLO is harmless; a changed advertisement fails the session", {timeout: 3000}, async t => {
    const {conduit, ports} = isolated(t);
    const service = ports.get("__service");
    service.postMessage(hello());
    await conduit.ready;
    service.postMessage(hello());
    const failure = new Promise(resolve => conduit.onConnectionError(resolve));
    service.postMessage(hello(2, 1));
    assert.equal((await failure).code, "CONDUCTOR_INVALID_HANDSHAKE");
});

test("runaway pre-handshake traffic fails instead of growing without a bound", async t => {
    const {conduit} = isolated(t);
    const {channel} = conduit.registerPlugin(Feature);
    for (let i = 0; i < 1024; i++) channel.send(i);
    assert.throws(() => channel.send(1024), {code: "CONDUCTOR_HANDSHAKE_BUFFER_LIMIT"});
    await assert.rejects(conduit.ready, {code: "CONDUCTOR_HANDSHAKE_BUFFER_LIMIT"});
});

test("an unregistered plugin is not destroyed again during reentrant teardown", {timeout: 3000}, async t => {
    const {host, runner} = connected(t);
    await Promise.all([host.ready, runner.ready]);
    const destroyed = [];
    class Cleanup {
        static channelAttach = [];
        constructor(conduit, _channels, id) { this.conduit = conduit; this.id = id; }
        destroy() { destroyed.push(this.id); this.conduit.terminate(); }
    }
    const removed = host.registerPlugin(Cleanup, "removed");
    // Remove without reentering terminate until the remaining plugin is destroyed.
    removed.destroy = () => destroyed.push("removed");
    host.registerPlugin(Cleanup, "remaining");
    host.unregisterPlugin(removed);
    host.terminate();
    host.terminate();
    assert.deepEqual(destroyed, ["removed", "remaining"]);
});

test("ENTRY arriving before RunnerPlugin registration is retained after readiness", {timeout: 3000}, async t => {
    const {host, runner} = connected(t);
    const started = Promise.withResolvers();
    class Evaluator {
        async startEvaluator(file) { started.resolve(file); }
    }
    const hostPlugin = host.registerPlugin(TestHost);
    hostPlugin.startEvaluator("/main.py");
    await Promise.all([host.ready, runner.ready]);
    await new Promise(resolve => setTimeout(resolve, 20));
    runner.registerPlugin(RunnerPlugin, Evaluator);
    assert.equal(await started.promise, "/main.py");
});

test("ENTRY buffered before HELLO reaches a later RunnerPlugin in order", {timeout: 3000}, async t => {
    const {conduit, ports} = isolated(t);
    const service = ports.get("__service");
    service.postMessage({type: ServiceMessageType.ENTRY, data: "/first.py"});
    service.postMessage({type: ServiceMessageType.ENTRY, data: "/second.py"});
    service.postMessage(hello());
    await conduit.ready;
    const received = [];
    const done = Promise.withResolvers();
    conduit.registerPlugin(RunnerPlugin, class {
        async startEvaluator(file) {
            received.push(file);
            if (received.length === 2) done.resolve();
        }
    });
    await done.promise;
    assert.deepEqual(received, ["/first.py", "/second.py"]);
});

test("receiveError can terminate without suppressing other failure observers", {timeout: 3000}, async t => {
    const harness = isolated(t);
    const host = harness.conduit.registerPlugin(TestHost);
    const errors = [];
    host.receiveError = error => {
        errors.push(error);
        harness.conduit.terminate();
    };
    harness.conduit.onConnectionError(error => errors.push(error));
    harness.ports.get("__service").postMessage(hello());
    await harness.conduit.ready;
    harness.events.dispatchEvent(new Event("error"));
    assert.equal(errors.length, 2);
    assert.equal(errors[0], errors[1]);
    assert.equal(harness.terminated, 1);
});

test("closing a pre-ready feature cancels its sends and transfers without failing other channels", {timeout: 3000}, async t => {
    const {conduit, ports} = isolated(t);
    const {channel: cancelled} = conduit.registerPlugin(Feature);
    class OtherFeature extends Feature { static channelAttach = ["other"]; }
    const {channel: kept} = conduit.registerPlugin(OtherFeature);
    const {port1, port2} = new MessageChannel();
    t.after(() => { port1.close(); port2.close(); });
    const closedTransfer = once(port2, "close");
    cancelled.send({port: port1}, [port1]);
    const pending = makeRpc(cancelled, {}).complete("pri");
    const rejected = assert.rejects(pending, /closed/);
    const received = [];
    const done = Promise.withResolvers();
    ports.get("other").on("message", value => {
        received.push(value);
        if (received.length === 2) done.resolve();
    });
    kept.send("first");
    cancelled.close();
    assert.throws(() => cancelled.send("late"), /closed/);
    assert.throws(() => cancelled.subscribe(() => {}), /closed/);
    await rejected;
    await closedTransfer;
    kept.send("second");
    ports.get("__service").postMessage(hello());
    await conduit.ready;
    await done.promise;
    assert.equal(conduit.state, "ready");
    assert.deepEqual(received, ["first", "second"]);
});

test("cancelling queued feature traffic releases its handshake buffer capacity", {timeout: 3000}, async t => {
    const {conduit, ports} = isolated(t);
    const {channel: cancelled} = conduit.registerPlugin(Feature);
    class OtherFeature extends Feature { static channelAttach = ["other"]; }
    const {channel: kept} = conduit.registerPlugin(OtherFeature);
    for (let i = 0; i < 1024; i++) cancelled.send(i);
    cancelled.close();
    for (let i = 0; i < 1024; i++) kept.send(i);
    ports.get("__service").postMessage(hello());
    await conduit.ready;
    assert.equal(conduit.state, "ready");
});

test("a callback released by HELLO cannot overtake an earlier queued send", {timeout: 3000}, async t => {
    const {conduit, ports} = isolated(t);
    const {channel} = conduit.registerPlugin(Feature);
    channel.subscribe(() => channel.send("newer"));
    const peer = ports.get("autocomplete");
    peer.postMessage("trigger");
    await new Promise(resolve => setTimeout(resolve, 20));
    channel.send("older");
    const received = [];
    const done = Promise.withResolvers();
    peer.on("message", value => {
        received.push(value);
        if (received.length === 2) done.resolve();
    });
    ports.get("__service").postMessage(hello());
    await conduit.ready;
    await done.promise;
    assert.deepEqual(received, ["older", "newer"]);
});

test("closing from a queued callback rejects readiness without a late-failure notification", {timeout: 3000}, async t => {
    const harness = isolated(t);
    const {channel} = harness.conduit.registerPlugin(Feature);
    channel.subscribe(() => harness.conduit.terminate());
    const errors = [];
    harness.conduit.onConnectionError(error => errors.push(error));
    harness.ports.get("autocomplete").postMessage("close");
    await new Promise(resolve => setTimeout(resolve, 20));
    harness.ports.get("__service").postMessage(hello());
    await assert.rejects(harness.conduit.ready, {code: "CONDUCTOR_CONNECTION_CLOSED"});
    assert.deepEqual(errors, []);
    assert.equal(harness.terminated, 1);
});

test("a failed preload can be awaited later without an unhandled rejection", async t => {
    const {conduit, events} = isolated(t);
    events.dispatchEvent(new Event("error"));
    await turn();
    await assert.rejects(conduit.ready, {code: "CONDUCTOR_TRANSPORT_ERROR"});
});

test("invalid channel negotiation rejects readiness instead of throwing from the event handler", async t => {
    const {conduit, events} = isolated(t);
    events.dispatchEvent(new MessageEvent("message", {data: {wrong: "shape"}}));
    await assert.rejects(conduit.ready, {code: "CONDUCTOR_TRANSPORT_ERROR"});
});

test("MessagePort deserialization failures reject readiness", async t => {
    const {conduit, events} = isolated(t);
    const {port1, port2} = new MessageChannel();
    t.after(() => port2.close());
    events.dispatchEvent(new MessageEvent("message", {data: ["feature", port1]}));
    port1.dispatchEvent(new Event("messageerror"));
    await assert.rejects(conduit.ready, {code: "CONDUCTOR_TRANSPORT_ERROR"});
});

test("a late transport failure rejects pending requests as well as notifying the host", {timeout: 3000}, async t => {
    const {conduit, ports, events} = isolated(t);
    const {channel} = conduit.registerPlugin(Feature);
    ports.get("__service").postMessage(hello());
    await conduit.ready;
    const pending = makeRpc(channel, {}).complete("pri");
    const input = new ChannelQueue(channel).receive();
    const received = new Promise(resolve => conduit.onConnectionError(resolve));
    events.dispatchEvent(new Event("error"));
    const error = await received;
    assert.equal(error.code, "CONDUCTOR_TRANSPORT_ERROR");
    await assert.rejects(pending, value => value === error);
    await assert.rejects(input, value => value === error);
});
