import type { RunnerStatus } from "./RunnerStatus";

export interface IStatusMessage {
    status: RunnerStatus;
    isActive: boolean;

    /** Number of output/result/error messages sent before this update. Status uses a separate
     * port, so hosts must wait for this many messages before acting on a terminal status.
     * Input requests are excluded. */
    sentCount: number;
}
