# conductor

Needs Node 24 (the version in `.node-version`; see the [Node.js version](https://docs.sourceacademy.org/developer/node-version) page).

Source Academy standard communication interface for languages

## Contributing and releases

Add a changeset with `yarn changeset` for changes that need a release, or
`yarn changeset --empty` for docs/tooling changes that do not. Versions and
changelogs are prepared in a release PR. See [Releases](docs/releases.md) for
instructions on changesets and the release process.

## Terminology

- Host: An environment from which Runners may be created, e.g. browser, CLI.
- Runner: An environment where user code is run.
- Evaluator: A program that processes user code and produces the result(s).
- Channel: A named bidirectional data stream between a Host and a Runner.
- Chunk: A piece of user code that is not associated with any file.
  This is usually strings from REPL, but contents of files can also be treated as chunks if there is no distinction to be made.
- Plugin: A program that provides additional functionality, loaded on demand;
  it may receive communications and communicate on declared Channels.

## Quick Start Guide
To run an evaluator using conductor in the frontend UI, follow these steps.

If your evaluator has been deployed to the [`language-directory`](https://github.com/source-academy/language-directory):
1. In the top right dropdown of the frontend UI, click Settings > Feature Flags
2. Enable the conductor.enable feature flag
3. If your language has been properly deployed, it will appear in the language dropdown in the top right
4. Select your language. It will now be run using conductor.

If your evaluator has not been deployed to the [`language-directory`](https://github.com/source-academy/language-directory):
1. In `src/commons/featureFlags/publicFlags.ts` in the frontend repository, add these lines:
   - At the top of the file, add `import { flagConductorEvaluatorUrl } from 'src/features/conductor/flagConductorEvaluatorUrl';`
   - In the publicFlags array, add `flagConductorEvaluatorUrl`
2. In the top right dropdown of the frontend UI, click Settings > Feature Flags
3. Enable the conductor.enable feature flag
4. If your evaluator is hosted remotely, in the conductor.evaluator.url flag, input your evaluator's URL
5. If your evaluator is hosted locally, place your evaluator in `public/evaluators`. In the `conductor.evaluator.url` flag, input `/evaluators/YOUR_EVALUATOR.js`
6. The front end REPL will now run your evaluator using conductor


**For frontend developers:**
Load conductor from the GitHub repository rather than from npm. The GitHub source is the intended distribution source for this project:
```json
  "dependencies": {
    ...
    "conductor": "https://github.com/source-academy/conductor.git#0.3.0",
     ...
  }, ...
```

## Implementing a new language

To get started, use the `conductor-runner-example` template. It contains a basic evaluator that calls Javascript's `eval` on the provided chunks.

### The `IEvaluator` interface

To implement a new language using Conductor, implement the `conductor/runner/types/IEvaluator` interface.
This allows Conductor to interact with the language's implementation in a standard manner.

The `conductor/runner/BasicEvaluator` abstract class provides a basic implementation of this interface;
to use, implement `evaluateChunk` and override `evaluateFile` if needed.

### The entry point

An entry point should be created; this is the file initially executed to start a Runner.
It should construct an instance of `Conduit`, and register the `RunnerPlugin` with an argument of the evaluator.
`conductor/runner/util/initialise` can help with this (do `initialise(MyEvaluator)`).

Your implementation should be bundled using this file as the bundler's entry point.

### Language data

This is used by the host to locate your runner and execute it.
It should contain things like the path to your entry point, editor information, and other information about your language.
Consult [`language-directory` repository](https://github.com/source-academy/language-directory) for more information.

### Sending messages
To send messages between the runner and host, use these methods:

- `sendResult(result: any)` — sends an evaluation result, including `undefined`.
- `sendError(error: ConductorError)` — sends an error.
- `sendOutput(message: string)` — sends standard output/log messages.

These methods are available on the relevant runner plugin classes. Call the messaging methods on the plugin instance you receive in your evaluator or plugin code.

All three methods use the same `__stdio` channel and MessagePort. Each message has an
`IRunnerOutputMessage` envelope with a `kind` of `output`, `error`, or `result`.
The host dispatches these to `receiveOutput`, `receiveError`, and `receiveResult` in send order.
Input requests use the same channel with `kind: "inputRequest"`, so a prompt follows earlier
output. Replies from `sendInput` retain the `{ message: string }` payload.

#### Protocol 1 migration

Upgrade and rebuild both the host and evaluator bundles together. Protocol 1 no longer uses
the separate `__error` and `__result` channels and requires explicit message kinds on
runner-to-host `__stdio` traffic. The public send/receive methods are unchanged; custom
plugins that subscribe to these internal channels must use `__stdio` and dispatch by `kind`.
Protocol 0 peers are rejected by the connection handshake described below.

Status updates still use `__status`, which can arrive before earlier output. Keep using
`sentCount` to wait for delivery before closing a runner. It counts output, error, and result
messages, including an `undefined` result, but excludes input requests.

### Connection readiness and failures

Every `Conduit` begins its protocol handshake during construction, including connections
used only for autocomplete. Both peers advertise their version and minimum supported
version in HELLO; each checks compatibility in both directions. Application messages,
including constructor RPCs and ENTRY, are held until compatibility is confirmed.

Await `conduit.ready` in the host's asynchronous connection factory before caching or
returning a prepared connection:

```ts
const conduit = new Conduit(worker, true, {handshakeTimeoutMs: 30_000});
try {
    const host = conduit.registerPlugin(MyHostPlugin);
    await conduit.ready;
    return {conduit, host};
} catch (error) {
    conduit.terminate();
    throw error;
}
```

`ready` confirms framework compatibility; it does not wait for optional plugins,
autocomplete initialization, or an evaluation to finish. `startEvaluator(entryPoint)`
still sends the initial filename through ENTRY and returns `void`. It is not needed
to check compatibility. Eager sends keep postMessage's snapshot and transfer semantics;
more than 1,024 queued operations fail the handshake instead of buffering indefinitely.

Startup failure rejects `ready` with a `ConductorConnectionError` from `conductor/common`.
Its `code` distinguishes `CONDUCTOR_PROTOCOL_MISMATCH`, `CONDUCTOR_INVALID_HANDSHAKE`,
`CONDUCTOR_HANDSHAKE_TIMEOUT`, `CONDUCTOR_HANDSHAKE_BUFFER_LIMIT`,
`CONDUCTOR_TRANSPORT_ERROR`, and `CONDUCTOR_CONNECTION_CLOSED`. `details` contains
`localRole`, `localVersion`, and `localMinVersion`, plus `remoteVersion` and
`remoteMinVersion` when known. The default timeout is 30 seconds and is configurable
through the third constructor argument.

After `ready` resolves, fatal failures are reported through `onConnectionError` before
termination; `BasicHostPlugin` forwards them to its existing `receiveError` callback.
Hosts without that plugin should subscribe directly, including while a prepared
connection is cached. A failure closes Conductor's channels, rejects pending RPC/input
waits, and terminates the link when supported. The frontend owns Worker creation,
blob URL disposal, actionable error display, and eviction of failed prepared connections.

### Updating status
Evaluators should send status updates through the runner plugin to indicate changes to the program lifecycle.
Use the method `updateStatus(status: RunnerStatus, isActive: boolean)` to set the status flags accordingly. 

- `RunnerStatus`: The various statuses can be viewed in [`RunnerStatus.ts`](src/conductor/types/RunnerStatus.ts)
- `isActive`: toggles an individual status flag on or off. 

For example, an evaluator that has finished its current evaluation should call 
```ts
updateStatus(RunnerStatus.RUNNING, false)
```

Statuses will be sent over the `__status` channel.


## Module interface

### Data types

Several standard data types are available for module-language interfacing.
Some are passed directly as JS values, others as identifiers. See `conductor/types/DataType`.
Note that all identifiers across data types must be unique - in other words, a raw identifier must be able to be mapped back to the correct data.

| Data type    | Passed as  | Notes                                                         |
| ------------ | ---------- | ------------------------------------------------------------- |
| void         | none\*     | The return type for functions with no return value            |
| boolean      | JS value   |                                                               |
| number       | JS value   | Per JS limitations, this is IEEE754 binary64 (`double` in C)  |
| integer      | JS BigInt   | This type represents an integer construct (`int64_t` in C)\*\* |
| const string | JS value   | Strings are immutable                                         |
| empty list   | none\*     | The empty-list value                                          |
| pair         | Identifier |                                                               |
| array        | Identifier | Arrays are singly-typed                                       |
| closure      | Identifier | Closures have fixed arity                                     |
| opaque       | Identifier | For values that can manipulated only by modules (e.g. a Rune) |
| list         | see notes  | Either a Pair (passed by identifier) or empty list (null\*)   |

\* as a convention, `undefined` is passed as the JS value for void type, and `null` is passed as the JS value for empty list type,
though it is always better to check the data type to be retrieved using the `*_type` functions than to test for equality using the JS values.
Currently, an equality comparison with null is required to distinguish between a `Pair` and the empty list when accepting a parameter of the type List,
though it is hoped that an alternative can be found soon.

\*\* Note that current module functions may not operate beyond the range of `-(2^53 - 1)` to `2^53 - 1` due to a lack of support for BigIntegers.


Note that language implementations **are expected to verify that the types of arguments to external closures are correct**,
as it is not possible for the data type to be retrieved from a raw Identifier.

### Communication interface

In order to be language and evaluator-agnostic, modules will make no assumptions about the memory model of evaluators.
Thus, evaluators are responsible for providing functions to allow modules to read, manipulate, and create data.

Each of the data types passed as identifier have functions to create an instance of that data type,
as well as read and write data to it (or call it, in the case of closures). See `conductor/types/IDataHandler`.

In the case of closures, the `closure_call` and `closure_call_unchecked` return `AsyncGenerator`s. In the case of CSE machines, yielding a closure call to a CSE closure would allow the module function to defer the execution until the closure is executed and its return value is available.

### Standard library

A standard library of functions must be made available to modules. See `conductor/stdlib` for sample implementations.

### Errors

Errors thrown by modules and evaluators should use the classes in `conductor/common` rather than plain `Error`, so hosts can recognise and format them consistently. See `conductor/common/errors` for the full hierarchy.

- `EvaluatorRuntimeError(message)` — a plain runtime error, no special structure.
- `EvaluatorSyntaxError(message)` — the user code does not follow the evaluator's syntax.
- `EvaluatorTypeError(message, expected, actual)` — a free-form type-error message, with `expected`/`actual` appended automatically as `(expected X, got Y)`.
- `EvaluatorParameterTypeError(funcName, paramName, expected, actual)` — for the common case of "this function received an argument of the wrong type." Builds a standardised message (`` `${funcName}: Expected ${expected}${paramName ? ` for ${paramName}` : ''}, got ${stringifyValue(actual)}.` ``) from structured fields instead of requiring every module to hand-write that template themselves. Prefer this over `EvaluatorTypeError` when validating a specific named parameter.
- `EvaluatorNumberRangeError(value, {min, max, integer}, funcName, paramName?)` — extends `EvaluatorParameterTypeError` for numeric range/integer checks (e.g. "expects an integer ≥ 0"). Use the paired helpers `isNumberWithinRange`/`assertNumberWithinRange` from `conductor/common` rather than constructing this directly.
- `EvaluatorCallbackError(expected, actual, funcName, paramName?)` — extends `EvaluatorParameterTypeError` for callback arguments that aren't a function, or don't have the expected arity. Use the paired helpers `isFunctionOfLength`/`assertFunctionOfLength`.
- `ConductorInternalError(message)` — reserved for bugs in the plugin/framework code itself (i.e. code that should be unreachable given well-formed input), not for anything a user's program can trigger.

`conductor/common` also has `isTupleOfLength`/`assertTupleOfLength` (throws `EvaluatorParameterTypeError`) for validating fixed-length array arguments.

These mirror js-slang's `InvalidParameterTypeError`/`InvalidNumberParameterError`/`InvalidCallbackError` and the `utils/rttc.ts` validation helpers (as re-exported by `modules-lib`) closely enough that a module moving off js-slang can generally swap one for the other with the same message text, which matters for any existing tests asserting on error messages. `RuntimeTypeError` and `utils/operators.ts` are intentionally not mirrored — both are tied to js-slang's own AST-based expression evaluator, with no analogous concept in Conductor's language-agnostic module model.

## Plugins

Plugins provide additional functionality not provided by the base Conductor framework.

A Plugin is a class that implements `IPlugin` and contains the static field `channelAttach`: an array that specifies
the name(s) of the `Channel`(s) this plugin will be communicating on.

Upon registration of the Plugin with the Conduit, the class' constructor will be called with the following arguments:
- the instance of the `Conduit` to attach to
- an array of `Channel`s, corresponding to the entries in `channelAttach`, and
- any additional arguments passed to the `registerPlugin` method 

Most Plugins will not require the first argument, the `Conduit` instance. This is provided for the ability to
load other Plugins as needed, as well as to communicate between Plugins.

## Message Channels

The host formats `__stdio` messages by their `kind`: errors appear in red, output in
orange, and results in the default color. Custom runner plugins must send tagged
`IRunnerOutputMessage` envelopes on that channel; `__error` and `__result` are obsolete.


## Status Channels

Statuses are sent as status objects over the `__status` channel. If more statuses are required in the future, they can be added to `src/conductor/types/RunnerStatus.ts`.

While not all statuses are supported by the frontend yet, they can be used to format REPL output, dispatch completion actions, or stop the run button spinner. This means that sending correct status updates is important for protocol correctness and future frontend support.
