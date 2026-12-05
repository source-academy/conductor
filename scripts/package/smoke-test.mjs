// This test sends a hostLoadPlugin request through the archive's host and runner to find RPC errors.

import assert from "node:assert/strict";
import { MessageChannel } from "node:worker_threads";

function link(port, ports) {
    ports.add(port);
    port.addEventListener("message", ({data}) => ports.add(data[1]));
    port.start();
    return {
        addEventListener: port.addEventListener.bind(port),
        removeEventListener: port.removeEventListener.bind(port),
        postMessage: port.postMessage.bind(port),
        terminate: () => port.close()
    };
}

export async function smokeTest(exports) {
    const {Conduit} = exports["./conduit"];
    const {BasicHostPlugin} = exports["./host"];
    const {RunnerPlugin} = exports["./runner"];
    const ports = new Set();
    const {port1, port2} = new MessageChannel();
    const host = new Conduit(link(port1, ports), true);
    const runner = new Conduit(link(port2, ports));
    const received = Promise.withResolvers();
    const pluginId = "conductor-package-smoke-test";
    let loading;
    let timeout;
    class Host extends BasicHostPlugin {
        async requestFile() { return ""; }
        async requestLoadPlugin(id) { received.resolve(id); }
        queryPluginResolutions() { return {}; }
    }
    class Evaluator {
        constructor(conductor) { loading = conductor.hostLoadPlugin(pluginId); }
        async startEvaluator() {}
    }
    try {
        host.registerPlugin(Host);
        runner.registerPlugin(RunnerPlugin, Evaluator);
        await Promise.race([
            Promise.all([loading, received.promise]).then(([, id]) => assert.equal(id, pluginId)),
            new Promise((_, reject) => {
                timeout = setTimeout(() => reject(new Error("Packed hostLoadPlugin RPC did not complete")), 5000);
            })
        ]);
    } finally {
        clearTimeout(timeout);
        host.terminate();
        runner.terminate();
        for (const port of ports) port.close();
    }
}
