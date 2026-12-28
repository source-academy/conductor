import assert from "node:assert/strict";
import test from "node:test";
import { MessageChannel } from "node:worker_threads";

import { ErrorType, EvaluatorError } from "../dist/common/index.js";
import { Channel, Conduit } from "../dist/conduit/index.js";
import { BasicHostPlugin } from "../dist/conductor/host/index.js";
import { RunnerPlugin } from "../dist/conductor/runner/index.js";
import { InternalChannelName } from "../dist/conductor/strings/index.js";
import { RunnerStatus } from "../dist/conductor/types/index.js";

class TestHost extends BasicHostPlugin {
    async requestFile() { return ""; }
    async requestLoadPlugin() {}
    queryPluginResolutions() { return {}; }
}

class TestEvaluator {
    async startEvaluator() {}
}

function connectPlugins(t) {
    const hostChannels = new Map();
    const runnerChannels = new Map();
    const sent = [];
    const names = new Set([...BasicHostPlugin.channelAttach, ...RunnerPlugin.channelAttach]);
    for (const name of names) {
        const {port1, port2} = new MessageChannel();
        const hostChannel = new Channel(name, port1);
        const runnerChannel = new Channel(name, port2);
        const send = runnerChannel.send.bind(runnerChannel);
        runnerChannel.send = (message, transfer) => {
            send(message, transfer);
            sent.push({channel: name, message});
        };
        hostChannels.set(name, hostChannel);
        runnerChannels.set(name, runnerChannel);
        t.after(() => {
            hostChannel.close();
            runnerChannel.close();
        });
    }
    const conduit = {terminate() {}, onConnectionError() { return () => {}; }};
    const host = new TestHost(conduit, BasicHostPlugin.channelAttach.map(name => hostChannels.get(name)));
    const runner = new RunnerPlugin(conduit, RunnerPlugin.channelAttach.map(name => runnerChannels.get(name)), TestEvaluator);
    return {host, runner, hostChannels, runnerChannels, sent};
}

const runtimeError = {
    name: "ZeroDivisionError",
    message: "division by zero",
    errorType: ErrorType.EVALUATOR_RUNTIME
};

test("output, errors, and results retain their order on one MessagePort", {timeout: 5000}, async t => {
    const {host, runner, sent} = connectPlugins(t);
    const expected = [];
    const received = [];
    const done = Promise.withResolvers();
    host.receiveOutput = value => received.push(["output", value]);
    host.receiveError = value => received.push(["error", value]);
    host.receiveResult = value => {
        received.push(["result", value]);
        if (received.length === expected.length) done.resolve();
    };
    for (let i = 0; i < 100; i++) {
        expected.push(["output", `line ${i}`], ["error", runtimeError], ["result", i]);
        runner.sendOutput(`line ${i}`);
        runner.sendError(runtimeError);
        runner.sendResult(i);
    }
    expected.push(["result", undefined]);
    runner.sendResult(undefined);
    await done.promise;

    assert.deepEqual(received, expected);
    const outputMessages = sent.filter(({message}) => ["output", "error", "result"].includes(message.kind));
    assert.equal(outputMessages.length, expected.length);
    assert.deepEqual([...new Set(outputMessages.map(({channel}) => channel))], [InternalChannelName.STANDARD_IO]);
    for (const plugin of [BasicHostPlugin, RunnerPlugin]) {
        assert.ok(!plugin.channelAttach.includes(InternalChannelName.ERROR));
        assert.ok(!plugin.channelAttach.includes(InternalChannelName.RESULT));
    }
});

test("an error arrives with its name, position and other fields", {timeout: 5000}, async t => {
    const {host, runner} = connectPlugins(t);
    const done = Promise.withResolvers();
    host.receiveError = done.resolve;
    const error = new EvaluatorError("unknown name", 5, 8, "main.py");
    error.context = () => {};
    runner.sendError(error);
    const received = await done.promise;

    assert.ok(received instanceof Error);
    const {name, message, errorType, rawMessage, line, column, fileName} = received;
    assert.deepEqual(
        {name, message, errorType, rawMessage, line, column, fileName},
        {name: "EvaluatorError", message: "main.py:5:8: unknown name", errorType: ErrorType.EVALUATOR,
            rawMessage: "unknown name", line: 5, column: 8, fileName: "main.py"}
    );
});

test("result envelopes preserve falsy values and structured payloads", {timeout: 5000}, async t => {
    const {host, runner} = connectPlugins(t);
    const values = [undefined, null, false, 0, "", {kind: "error", result: [1, 2]}];
    const received = [];
    const done = Promise.withResolvers();
    host.receiveResult = value => {
        received.push(value);
        if (received.length === values.length) done.resolve();
    };
    for (const value of values) runner.sendResult(value);
    await done.promise;
    assert.deepEqual(received, values);
});

test("input prompts follow output and replies reach the input queue", {timeout: 5000}, async t => {
    const {host, runner} = connectPlugins(t);
    const received = [];
    host.receiveOutput = value => received.push(["output", value]);
    host.receiveInputRequest = prompt => {
        received.push(["prompt", prompt]);
        host.sendInput("Ada");
    };
    runner.sendOutput("Hello");
    assert.equal(await runner.requestInput("Name?"), "Ada");
    assert.deepEqual(received, [["output", "Hello"], ["prompt", "Name?"]]);
    assert.equal(runner.tryRequestInput(), undefined);
});

test("prompt fallback and omitted output handlers keep working", {timeout: 5000}, async t => {
    const {host, runner} = connectPlugins(t);
    const received = [];
    host.receiveOutput = value => {
        received.push(value);
        host.sendInput("reply");
    };
    runner.sendError(runtimeError);
    runner.sendResult(undefined);
    assert.equal(await runner.requestInput(), "reply");
    assert.deepEqual(received, [""]);
});

test("tryRequestInput consumes an already queued reply", {timeout: 5000}, async t => {
    const {host, runner, runnerChannels} = connectPlugins(t);
    const arrived = Promise.withResolvers();
    runnerChannels.get(InternalChannelName.STANDARD_IO).subscribe(() => arrived.resolve());
    host.sendInput("queued");
    await arrived.promise;
    assert.equal(runner.tryRequestInput(), "queued");
    assert.equal(runner.tryRequestInput(), undefined);
});

test("status counts include each output kind and exclude input requests", {timeout: 5000}, async t => {
    const {host, runner} = connectPlugins(t);
    const status = Promise.withResolvers();
    host.receiveInputRequest = () => host.sendInput("reply");
    await runner.requestInput();
    runner.sendOutput("line");
    runner.sendError(runtimeError);
    runner.sendResult(undefined);
    host.receiveStatusUpdate = (...update) => status.resolve(update);
    runner.updateStatus(RunnerStatus.EVAL_READY, true);
    assert.deepEqual(await status.promise, [RunnerStatus.EVAL_READY, true, 3]);
    assert.equal(host.isStatusActive(RunnerStatus.EVAL_READY), true);
});

test("an uncloneable result does not advance the delivery count", {timeout: 5000}, async t => {
    const {host, runner} = connectPlugins(t);
    assert.throws(() => runner.sendResult(() => {}), {name: "DataCloneError"});
    const status = Promise.withResolvers();
    host.receiveStatusUpdate = (...update) => status.resolve(update);
    runner.updateStatus(RunnerStatus.ERROR, true);
    assert.deepEqual(await status.promise, [RunnerStatus.ERROR, true, 0]);
});

test("negotiated Conduits dispatch mixed output through one named channel", {timeout: 5000}, async t => {
    const ports = new Set();
    const negotiated = new Set();
    const {port1, port2} = new MessageChannel();
    function link(port) {
        ports.add(port);
        port.addEventListener("message", ({data}) => ports.add(data[1]));
        port.start();
        return {
            addEventListener: port.addEventListener.bind(port),
            postMessage(message, transfer) {
                negotiated.add(message[0]);
                port.postMessage(message, transfer);
            },
            terminate: () => port.close()
        };
    }
    t.after(() => { for (const port of ports) port.close(); });
    const hostConduit = new Conduit(link(port1), true);
    const runnerConduit = new Conduit(link(port2));
    const host = hostConduit.registerPlugin(TestHost);
    const runner = runnerConduit.registerPlugin(RunnerPlugin, TestEvaluator);
    const received = [];
    const done = Promise.withResolvers();
    host.receiveOutput = value => received.push(["output", value]);
    host.receiveError = value => received.push(["error", value]);
    host.receiveResult = value => {
        received.push(["result", value]);
        done.resolve();
    };
    runner.sendOutput("before negotiation settles");
    await runner.requestFile("main.py");
    runner.sendError(runtimeError);
    runner.sendResult(undefined);
    await done.promise;
    assert.deepEqual(received, [
        ["output", "before negotiation settles"], ["error", runtimeError], ["result", undefined]
    ]);
    assert.equal(negotiated.size, 6);
    assert.ok(!negotiated.has(InternalChannelName.ERROR));
    assert.ok(!negotiated.has(InternalChannelName.RESULT));
    hostConduit.terminate();
    runnerConduit.terminate();
});
