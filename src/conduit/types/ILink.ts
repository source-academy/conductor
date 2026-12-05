export interface ILink {
    postMessage: typeof Worker.prototype.postMessage;
    addEventListener: typeof Worker.prototype.addEventListener;
    removeEventListener?: typeof Worker.prototype.removeEventListener;
    terminate?: typeof Worker.prototype.terminate;
}
