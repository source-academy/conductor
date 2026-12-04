export interface IIOMessage {
    message: string;

    /** Runner output envelopes require a kind; host input messages omit it. */
    kind?: "output" | "inputRequest";
}
