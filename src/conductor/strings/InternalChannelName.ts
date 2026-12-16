export enum InternalChannelName {
    CHUNK = "__chunk",
    FILE = "__file_rpc",
    SERVICE = "__service",
    STANDARD_IO = "__stdio",
    /** @deprecated Protocol 1 sends tagged results on STANDARD_IO. */
    RESULT = "__result",
    /** @deprecated Protocol 1 sends tagged errors on STANDARD_IO. */
    ERROR = "__error",
    STATUS = "__status",
    PLUGIN = "__plugin",
};
