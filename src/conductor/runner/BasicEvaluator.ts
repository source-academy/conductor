import { ConductorInternalError } from "../../common/errors";
import { RunnerStatus } from "../types";
import type { IEvaluator, IRunnerPlugin } from "./types";

export abstract class BasicEvaluator implements IEvaluator {
    readonly conductor: IRunnerPlugin;

    /**
     * Outstanding units of async work the evaluator has announced with beginPendingWork() and not yet matched with
     * endPendingWork(), e.g. a scheduled real-time callback (Python's set_timeout) that may run well after
     * evaluateChunk()'s promise has resolved. RunnerStatus.STOPPED is withheld while this is nonzero: "STOPPED" means
     * "the environment is no longer valid" (see RunnerStatus), and sending it while more of the evaluator's code may
     * still run would be false, and would make a host that terminates the runner on STOPPED (e.g. Source Academy's
     * frontend) kill the pending work.
     */
    private pendingWork = 0;
    private onPendingWorkSettled: (() => void) | null = null;

    /**
     * Registers one unit of outstanding async work, deferring RunnerStatus.STOPPED until every such call this evaluator
     * has made is matched by endPendingWork(). Nesting and rescheduling both work: a callback may begin new pending
     * work before matching its own, or match its own and then begin the next (e.g. a timeout rescheduling itself from
     * its fired callback). The re-checking loop in startEvaluator is what makes the latter safe, although the count
     * briefly touches zero.
     *
     * Public, not just for the evaluator itself (as set_timeout uses it): a module can have the same problem, e.g.
     * pix_n_flix's install_filter starts a continuous per-frame video pipeline that may still run after the program's
     * synchronous code has finished. A module reaches its evaluator through the IInterfacableEvaluator reference passed
     * to its constructor.
     */
    beginPendingWork(): void {
        this.pendingWork++;
    }

    /** Matches a prior beginPendingWork() call (see there for nesting). Public for the same reason. */
    endPendingWork(): void {
        if (this.pendingWork === 0) {
            throw new ConductorInternalError("endPendingWork() called without a matching beginPendingWork()");
        }
        this.pendingWork--;
        if (this.pendingWork === 0) {
            this.onPendingWorkSettled?.();
            this.onPendingWorkSettled = null;
        }
    }

    /**
     * Resolves the next time pendingWork is 0 (at once if it is now): a single edge, not a guarantee it is still 0
     * when the caller checks again (startEvaluator's re-checking loop closes that gap).
     */
    private nextPendingWorkSettled(): Promise<void> {
        if (this.pendingWork === 0) return Promise.resolve();
        return new Promise(resolve => {
            this.onPendingWorkSettled = resolve;
        });
    }

    async startEvaluator(entryPoint: string): Promise<void> {
        try {
            const initialChunk = await this.conductor.requestFile(entryPoint);
            if (!initialChunk) throw new ConductorInternalError("Cannot load entrypoint file");
            this.conductor.sendResult(await this.evaluateFile(entryPoint, initialChunk));
        } catch (e) {
            // Always notify the host so it can unblock its own REPL loop.
            this.conductor.updateStatus(RunnerStatus.ERROR, true);
            throw e;
        }
        await this.awaitPendingWorkSettled();

        // The entrypoint file is only the first chunk. A host that wants a persistent REPL session (so a later chunk
        // sees an earlier chunk's declarations) keeps this Worker alive and posts further chunks via
        // IHostPlugin.sendChunk, which requestChunk() below receives. A host that wants a one-shot run never calls
        // sendChunk() and terminates the Worker itself; there is no "give up the session" message, since killing the
        // Worker does that.
        //
        // A chunk that throws does not end the loop or reach RunnerStatus.STOPPED: one bad REPL line (a typo) must not
        // destroy earlier declarations. evaluateChunk implementations are expected to catch and report their own errors
        // (e.g. via conductor.sendError) and resolve normally; the catch below is a safety net for those that do not.
        for (;;) {
            this.conductor.updateStatus(RunnerStatus.EVAL_READY, true);
            const chunk = await this.conductor.requestChunk();
            this.conductor.updateStatus(RunnerStatus.RUNNING, true);
            try {
                this.conductor.sendResult(await this.evaluateChunk(chunk));
            } catch (e) {
                console.error("Evaluator error:", e);
                this.conductor.updateStatus(RunnerStatus.ERROR, true);
            }
            await this.awaitPendingWorkSettled();
        }
    }

    /**
     * Waits until pendingWork has settled back to 0 (e.g. a chunk's set_timeout callbacks have all fired) before
     * startEvaluator moves on: after the initial file, and after every chunk of the loop below.
     *
     * One settled wait proves only that pendingWork touched 0 at some past instant: a callback that matches its own
     * work and at once begins the next (e.g. rescheduling itself) can call beginPendingWork() before this wakes up, so
     * it re-checks.
     */
    private async awaitPendingWorkSettled(): Promise<void> {
        while (this.pendingWork > 0) {
            await this.nextPendingWorkSettled();
        }
    }

    /**
     * Evaluates a file.
     * @param fileName The name of the file to be evaluated.
     * @param fileContent The content of the file to be evaluated.
     * @returns A promise that resolves to the result of the file when the evaluation is complete.
     */
    async evaluateFile(fileName: string, fileContent: string): Promise<any> {
        return this.evaluateChunk(fileContent);
    }

    /**
     * Evaluates a chunk.
     * @param chunk The chunk to be evaluated.
     * @returns A promise that resolves to the result of the chunk when the evaluation is complete.
     */
    abstract evaluateChunk(chunk: string): Promise<any>;

    constructor(conductor: IRunnerPlugin) {
        this.conductor = conductor;
    }
}
