/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import type { AnalyzedIR } from "../analyze.js";
import { builtin_evaluators } from "./builtins/index.js";
import { compile_ir } from "./ir.js";
import { asStatement, asValue, functionExit } from "./flow.js";
import { callDepthErrorAt, EAST_CAPTURES_SYMBOL, EAST_IR_SYMBOL, EAST_SOURCE_MAP_SYMBOL, getContextValue, lazyReadErrorAt, missingPlatformMessage, type RuntimeContext } from "./runtime.js";
import { variant } from "../containers/variant.js";
import { EastError } from "../error.js";
import type { AsyncFunctionIR, BuiltinIR, CallAsyncIR, CallIR, FunctionIR, IR, PlatformIR } from "../ir.js";
import type { Location, SourceMap } from "../location.js";
import type { PlatformFunction } from "../platform.js";
import type { EastTypeValue } from "../type_of_type.js";

/** An argument, or the function called, compiled: a signal it gives is thrown. */
function argument(child: AnalyzedIR, ctx: Record<string, EastTypeValue>, platform: Record<string, (...args: any[]) => any>, asyncPlatformFns: Set<string>, platformDef: PlatformFunction[], compilingNodes: Set<IR>): (ctx: RuntimeContext) => any {
  return asValue(child, compile_ir(child, ctx, platform, asyncPlatformFns, platformDef, false, compilingNodes));
}

/**
 * Compiles the function definitions, calls, and builtin and platform calls.
 *
 * A function gives its value, never a control signal: what its body gives
 * for a `return` is the function's value (`functionExit`), so a call, East's
 * or a builtin's or a platform's, gets the value alone. A call, a builtin or
 * a platform function computes a value from its arguments, so a control
 * statement an argument leaves is thrown (`asValue`, `flow.ts`).
 */
export function compile_functions(ir: AnalyzedIR<FunctionIR | AsyncFunctionIR | CallIR | CallAsyncIR | BuiltinIR | PlatformIR>, ctx: Record<string, EastTypeValue>, platform: Record<string, (...args: any[]) => any>, asyncPlatformFns: Set<string>, platformDef: PlatformFunction[], compilingNodes: Set<IR>, source_map: SourceMap | null): (ctx: RuntimeContext) => any {
  if (ir.type === "Function") {
    // Compile-time type context for body compilation
    const typeCtx: Record<string, EastTypeValue> = {};
    for (const variable of ir.value.captures) {
      typeCtx[variable.value.name] = variable.value.type;
    }
    for (const parameter of ir.value.parameters) {
      typeCtx[parameter.value.name] = parameter.value.type;
    }

    const compiled_body = asStatement(ir.value.body, compile_ir(ir.value.body, typeCtx, platform, asyncPlatformFns, platformDef, true, compilingNodes));
    // A `return`'s signal the body gives is the function's value; undefined when the body can give none.
    const exit = functionExit(ir.value.body, ir.value.loc_id);

    const capture_names = ir.value.captures.map(v => v.value.name);
    const parameter_names = ir.value.parameters.map(v => v.value.name);

    // Store original IR for potential serialization
    const originalIR = ir;

    return (ctx: RuntimeContext) => {
      // Runtime context for captured values
      const captureCtx: RuntimeContext = {};
      for (const name of capture_names) {
        captureCtx[name] = getContextValue(ctx, name);
      }

      const fn = exit === undefined
        ? (...args: any) => {
            const fnCtx: RuntimeContext = { ...captureCtx };
            parameter_names.forEach((name, i) => fnCtx[name] = variant("value", args[i]));
            return compiled_body(fnCtx);
          }
        : (...args: any) => {
            const fnCtx: RuntimeContext = { ...captureCtx };
            parameter_names.forEach((name, i) => fnCtx[name] = variant("value", args[i]));
            return exit(compiled_body(fnCtx));
          };

      // Attach IR to function for serialization support
      Object.defineProperty(fn, EAST_IR_SYMBOL, {
        value: originalIR,
        writable: false,
        enumerable: false,
        configurable: false
      });

      // Attach capture values for serialization support
      Object.defineProperty(fn, EAST_CAPTURES_SYMBOL, {
        value: captureCtx,
        writable: false,
        enumerable: false,
        configurable: false
      });

      // Propagate source map from enclosing compilation scope
      if (source_map) {
        Object.defineProperty(fn, EAST_SOURCE_MAP_SYMBOL, {
          value: source_map,
          writable: false,
          enumerable: false,
          configurable: false
        });
      }

      return fn;
    }
  } else if (ir.type === "AsyncFunction") {
    // Compile-time type context for body compilation
    const typeCtx: Record<string, EastTypeValue> = {};
    for (const variable of ir.value.captures) {
      typeCtx[variable.value.name] = variable.value.type;
    }
    for (const parameter of ir.value.parameters) {
      typeCtx[parameter.value.name] = parameter.value.type;
    }

    const compiled_body = asStatement(ir.value.body, compile_ir(ir.value.body, typeCtx, platform, asyncPlatformFns, platformDef, true, compilingNodes));
    // A `return`'s signal the body gives is the function's value; undefined when the body can give none.
    const exit = functionExit(ir.value.body, ir.value.loc_id);
    const body_awaits = ir.value.body.value.isAsync;

    const capture_names = ir.value.captures.map(v => v.value.name);
    const parameter_names = ir.value.parameters.map(v => v.value.name);

    // Store original IR for potential serialization
    const originalIR = ir;

    return (ctx: RuntimeContext) => {
      // Runtime context for captured values
      const captureCtx: RuntimeContext = {};
      for (const name of capture_names) {
        captureCtx[name] = getContextValue(ctx, name);
      }

      const fn = exit === undefined
        ? (...args: any) => {
            const fnCtx: RuntimeContext = { ...captureCtx };
            parameter_names.forEach((name, i) => fnCtx[name] = variant("value", args[i]));
            return compiled_body(fnCtx); // Promise can pass through in tail position
          }
        : body_awaits
          ? async (...args: any) => {
              const fnCtx: RuntimeContext = { ...captureCtx };
              parameter_names.forEach((name, i) => fnCtx[name] = variant("value", args[i]));
              return exit(await compiled_body(fnCtx));
            }
          : (...args: any) => {
              const fnCtx: RuntimeContext = { ...captureCtx };
              parameter_names.forEach((name, i) => fnCtx[name] = variant("value", args[i]));
              return exit(compiled_body(fnCtx));
            };

      // Attach IR to function for serialization support
      Object.defineProperty(fn, EAST_IR_SYMBOL, {
        value: originalIR,
        writable: false,
        enumerable: false,
        configurable: false
      });

      // Attach capture values for serialization support
      Object.defineProperty(fn, EAST_CAPTURES_SYMBOL, {
        value: captureCtx,
        writable: false,
        enumerable: false,
        configurable: false
      });

      // Propagate source map from enclosing compilation scope
      if (source_map) {
        Object.defineProperty(fn, EAST_SOURCE_MAP_SYMBOL, {
          value: source_map,
          writable: false,
          enumerable: false,
          configurable: false
        });
      }

      return fn;
    }
  } else if (ir.type === "Call") {
    const compiled_f = argument(ir.value.function, ctx, platform, asyncPlatformFns, platformDef, compilingNodes);
    const compiled_args = ir.value.arguments.map(a => argument(a, ctx, platform, asyncPlatformFns, platformDef, compilingNodes));
    const loc_id = ir.value.loc_id;

    // A call nested too deeply is an East error at the call; the function
    // gives its value, so nothing else is caught here.
    if (ir.value.isAsync) {
      // need to await the arguments
      return async (ctx: RuntimeContext) => {
        try {
          const args: any[] = [];
          for (const compiled_arg of compiled_args) {
            args.push(await compiled_arg(ctx));
          }
          return compiled_f(ctx)(...args);
        } catch (e: unknown) {
          throw callDepthErrorAt(e, loc_id, source_map);
        }
      };
    } else {
      return (ctx: RuntimeContext) => {
        try {
          return compiled_f(ctx)(...compiled_args.map(arg => arg(ctx)));
        } catch (e: unknown) {
          throw callDepthErrorAt(e, loc_id, source_map);
        }
      }
    }
  } else if (ir.type === "CallAsync") {
    const compiled_f = argument(ir.value.function, ctx, platform, asyncPlatformFns, platformDef, compilingNodes);
    const compiled_args = ir.value.arguments.map(a => argument(a, ctx, platform, asyncPlatformFns, platformDef, compilingNodes));
    const loc_id = ir.value.loc_id;

    return async (ctx: RuntimeContext) => {
      try {
        const args: any[] = [];
        for (const compiled_arg of compiled_args) {
          args.push(await compiled_arg(ctx));
        }
        return await compiled_f(ctx)(...args);
      } catch (e: unknown) {
        throw callDepthErrorAt(e, loc_id, source_map);
      }
    };
  } else if (ir.type === "Builtin") {
    let argsAsync = false;
    const args = ir.value.arguments.map((a, _i) => {
      if (a.value.isAsync) {
        argsAsync = true;
      }

      return argument(a, ctx, platform, asyncPlatformFns, platformDef, compilingNodes);
    });

    const loc_id = ir.value.loc_id;

    // Builtins are synchronous, so a failed read of a lazy input is thrown
    // here in either form.
    const evaluator = builtin_evaluators[ir.value.builtin](ir.value.loc_id, source_map, platformDef, ...ir.value.type_parameters);
    if (argsAsync) {
      return async (ctx: RuntimeContext) => {
        const args_resolved: any[] = [];
        for (const a of args) {
          args_resolved.push(await a(ctx));
        }
        try {
          return evaluator(...args_resolved);
        } catch (e: unknown) {
          throw lazyReadErrorAt(e, loc_id, source_map);
        }
      }
    } else {
      return (ctx: RuntimeContext) => {
        const args_resolved = args.map(a => a(ctx));
        try {
          return evaluator(...args_resolved);
        } catch (e: unknown) {
          throw lazyReadErrorAt(e, loc_id, source_map);
        }
      };
    }
  } else if (ir.type === "Platform") {
    const loc_id = ir.value.loc_id;
    let argsAsync = false;
    const args = ir.value.arguments.map(a => {
      if (a.value.isAsync) {
        argsAsync = true;
      }

      return argument(a, ctx, platform, asyncPlatformFns, platformDef, compilingNodes);
    });

    // Look up platform function definition to check if generic
    const platformFn = platformDef.find(p => p.name === ir.value.name);

    const typeParams = ir.value.type_parameters ?? [];

    // Get evaluator - for generic functions, call factory with type params
    let evaluator: (...args: any[]) => any;
    if (typeParams.length > 0 && platformFn?.type_parameters && platformFn.type_parameters.length > 0) {
      // Generic platform function - fn is a factory that takes type params
      if (!platformFn.fn) {
        // Missing generic platform function - create stub that throws at runtime
        const name = ir.value.name;
        evaluator = () => {
          throw new EastError(`Platform function '${name}' is not available`, { location: (source_map?.resolve(loc_id) ?? []) as Location[] });
        };
      } else {
        evaluator = platformFn.fn(...typeParams);
      }
    } else {
      // Non-generic - use platform map for backwards compatibility
      const platformEvaluator = platform[ir.value.name];
      if (platformEvaluator === undefined) {
        // Missing platform function - create stub that throws at runtime
        const missing = missingPlatformMessage(ir.value.name, platformDef);
        evaluator = () => {
          throw new EastError(missing, { location: (source_map?.resolve(loc_id) ?? []) as Location[] });
        };
      } else {
        evaluator = platformEvaluator;
      }
    }

    // A platform function that reads a lazy input can fail the read by
    // throwing or, when it is async, by rejecting its promise; both are
    // raised at this call.
    if (argsAsync) {
      return async (ctx: RuntimeContext) => {
        const args_resolved: any[] = [];
        for (const a of args) {
          args_resolved.push(await a(ctx));
        }
        try {
          return await evaluator(...args_resolved);
        } catch (e: unknown) {
          throw lazyReadErrorAt(e, loc_id, source_map);
        }
      }
    } else {
      return (ctx: RuntimeContext) => {
        const args_resolved = args.map(a => a(ctx));
        let result: unknown;
        try {
          result = evaluator(...args_resolved);
        } catch (e: unknown) {
          throw lazyReadErrorAt(e, loc_id, source_map);
        }
        // An async platform function's promise is returned, as the caller awaits it.
        return result instanceof Promise
          ? result.catch((e: unknown) => { throw lazyReadErrorAt(e, loc_id, source_map); })
          : result;
      };
    }
  } else {
    throw new Error(`Unhandled IR type ${(ir satisfies never as IR).type} at loc_id ${(ir as IR).value.loc_id}`); // The `satisfies never` here ensures that this branch is unreachable if all IR types are handled
  }
}
