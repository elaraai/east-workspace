/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import assert from "node:assert/strict";
import util from "node:util";
import { test as testNode, describe as describeNode } from "node:test";
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { AsyncFunctionType, East, Expr, get_location, IRType, NullType, printLocations, StringType, toJSONFor, type SubtypeExprOrValue, type ExampleDef, ArrayType, IntegerType, StructType } from "@elaraai/east";
import type { BlockBuilder, PlatformFunction, TypeSymbol } from "@elaraai/east/internal";

const { str } = East;

// Force node test to show full stack traces for easier debugging
Error.stackTraceLimit = Infinity

// Force node to print full objects in console.log output
util.inspect.defaultOptions.depth = null

/**
 * Platform function that indicates a test assertion passed.
 *
 * This is used by East test code to signal successful assertions.
 * When running in Node.js, this does nothing. Other platforms may log or track passes.
 */
const testPass = East.platform("testPass", [], NullType);

/**
 * Platform function that indicates a test assertion failed.
 *
 * This is used by East test code to signal failed assertions.
 * When running in Node.js, this throws an assertion error.
 *
 * @param message - The error message describing the assertion failure
 */
const testFail = East.platform("testFail", [StringType], NullType);

/**
 * Platform function that defines a single test case.
 *
 * This is used by East test code to define individual tests.
 * When running in Node.js, this runs the test using Node's test runner.
 *
 * @param name - The name of the test
 * @param body - The test body function
 */
const test = East.asyncPlatform("test", [StringType, AsyncFunctionType([], NullType)], NullType);

/** The suffix of a test name that pins an x86-64 answer: skipped on any other architecture. */
const X86_64_SUFFIX = " (x86-64)";

/**
 * Platform function that defines a test suite.
 *
 * This is used by East test code to group related tests.
 * When running in Node.js, this runs the suite using Node's describe.
 *
 * @param name - The name of the test suite
 * @param body - A function that calls test() to define tests
 */
const describe = East.asyncPlatform("describe", [StringType, AsyncFunctionType([], NullType)], NullType);

/**
 * Creates a test platform that uses Node.js assertions.
 *
 * @returns A platform object with `testPass`, `testFail`, `test`, and `describe` functions
 */
export const TestImpl: PlatformFunction[] = [
    testPass.implement(() => { }), // Assertion passed - do nothing (test continues)
    testFail.implement((message: string) => {
        // Assertion failed - throw to fail the test
        assert.fail(message);
    }),
    test.implement((name: string, body: () => Promise<null>) => {
        // A test named `… (x86-64)` pins an answer only x86-64 gives (a native
        // library's own floating point); this harness, east-c's and east-py's
        // skip it elsewhere, outside the counts.
        if (name.endsWith(X86_64_SUFFIX) && process.arch !== "x64") {
            return testNode(name, { skip: `an x86-64 answer; skipped on ${process.arch}` }, async () => { });
        }
        return testNode(name, async () => { await body(); });
    }),
    describe.implement((name: string, body: () => Promise<null>) => describeNode(name, async () => { await body(); })),
]

/* Type-directed JSON serialization for the test IR export format:
 * StructType({ ir: IRType, source_map: StructType({ stacks: Array(Array(Struct({column,filename,line}))) }) })
 * Note: struct fields are sorted alphabetically in East's structural type system. */
const LocationType = StructType({ column: IntegerType, filename: StringType, line: IntegerType });
const SourceMapType = StructType({ stacks: ArrayType(ArrayType(LocationType)) });
const ExportWrapperType = StructType({ ir: IRType, source_map: SourceMapType });
const exportToJSON = toJSONFor(ExportWrapperType);

/**
 * Configuration options for East test suites.
 */
export interface DescribeEastOptions {
    /**
     * Platform functions to include in all tests and hooks.
     */
    platformFns?: PlatformFunction[];

    /**
     * Setup function run once before all tests.
     * Use for opening database connections, initializing resources, etc.
     */
    beforeAll?: ($: BlockBuilder<NullType>) => void;

    /**
     * Cleanup function run once after all tests.
     * Use for closing database connections, cleaning up resources, etc.
     * Runs even if tests fail.
     */
    afterAll?: ($: BlockBuilder<NullType>) => void;

    /**
     * Setup function run before each test.
     */
    beforeEach?: ($: BlockBuilder<NullType>) => void;

    /**
     * Cleanup function run after each test.
     * Runs even if the test fails.
     */
    afterEach?: ($: BlockBuilder<NullType>) => void;

    /**
     * If true (and if process.env.EXPORT_TEST_IR is a valid path), only exports the test IR without running the tests.
     * Useful for generating test IR for other East implementations.
     * Defaults to false.
     * @default false
     */
    exportOnly?: boolean;
}

/**
 * Defines and runs an East test suite using platform functions.
 *
 * This creates a single East function that calls `describe` and `test` platform functions.
 * The entire suite can be exported as IR and run on any East implementation that provides
 * the test platform (testPass, testFail, test, describe).
 *
 * When the `EXPORT_TEST_IR` environment variable is set to a directory path, the IR for
 * each test suite is exported to `<path>/<suite_name>.json`.
 *
 * @param suiteName - The name of the test suite
 * @param builder - A function that receives a `test` function for defining tests
 *
 * @example
 * ```ts
 * describeEast("Array tests", (test) => {
 *   test("addition", $ => {
 *     $(assertEast.equal(East.value(1n).add(1n), 2n));
 *   });
 *   test("subtraction", $ => {
 *     $(assertEast.equal(East.value(2n).subtract(1n), 1n));
 *   });
 * });
 * ```
 *
 * @example
 * ```bash
 * # Export test IR to a directory
 * EXPORT_TEST_IR=./test-ir npm test
 * ```
 */
export function describeEast(
    suiteName: string,
    builder: (test: (name: string, body: ($: BlockBuilder<NullType>) => void) => void) => void,
    options?: DescribeEastOptions
) {
    const tests: Array<{ name: string, body: ($: BlockBuilder<NullType>) => void }> = [];

    // Collect all test names and bodies
    builder((name: string, body: ($: BlockBuilder<NullType>) => void) => {
        tests.push({ name, body });
    });

    // Create a single East function that uses describe/test platform functions
    const suiteFunction = East.asyncFunction([], NullType, $ => {
        $(describe.call($, suiteName, East.asyncFunction([], NullType, $ => {
            // beforeAll hook
            if (options?.beforeAll) {
                options.beforeAll($);
            }

            for (const { name, body } of tests) {
                $(test.call($, name, East.asyncFunction([], NullType, $test => {
                    // beforeEach hook (inside test body)
                    if (options?.beforeEach) {
                        options.beforeEach($test);
                    }

                    // Wrap test body in try-finally so afterEach runs even on failure
                    if (options?.afterEach) {
                        $test.try(body)
                            .catch(($catch, message) => {
                                // Re-throw the error after finally runs
                                $catch.error(message);
                            })
                            .finally(options.afterEach);
                    } else {
                        body($test);
                    }
                })));
            }

            // afterAll hook
            if (options?.afterAll) {
                options.afterAll($);
            }
        })));
    });

    // Auto-export test IR if EXPORT_TEST_IR environment variable is set to a path
    if (process.env.EXPORT_TEST_IR) {
        const outputDir = process.env.EXPORT_TEST_IR;

        try {
            mkdirSync(outputDir, { recursive: true });

            const ir = suiteFunction.toIR();
            const stacks = (ir.source_map?.entries() ?? [[]]).map(
              stack => stack.map(frame => ({ column: frame.column, filename: frame.filename, line: frame.line }))
            );
            const wrapperValue = { ir: ir.ir, source_map: { stacks } };
            const wrapperJSON = exportToJSON(wrapperValue);

            const filename = join(outputDir, `${suiteName.replace(/[^a-zA-Z0-9]/g, '_')}.json`);
            writeFileSync(filename, JSON.stringify(wrapperJSON, null, 2));
            console.log(`[+] Exported test IR: ${filename}`);
        } catch (err) {
            console.error(`[x] Failed to export test IR for "${suiteName}":`, err);
        }
    }

    if (options?.exportOnly !== true) {
        // Run the test suite using the Node.js platform implementation
        const compiled = suiteFunction.toIR().compile([...(options?.platformFns ?? [])]);
        return compiled();
    }
}

/**
 * East assertion functions that match Node.js assert API naming.
 *
 * These functions generate East expressions that perform runtime assertions
 * using platform functions, enabling testing of East code.
 */
export const Assert = {
    /**
     * Asserts that two values are the same reference (meaning if one is mutated, the other reflects the change - and they are always equal).
     *
     * @typeParam E - The type of the actual expression
     * @param actual - The actual value to test
     * @param expected - The expected value to compare against
     * @returns An East expression that performs the equality check
     */
    is<E extends Expr>(actual: E, expected: SubtypeExprOrValue<NoInfer<E>[TypeSymbol]>) {
        const location = get_location();
        const expected_expr = Expr.from(expected, Expr.type(actual));
        return Expr.tryCatch(
            Expr.block($ => {
                const act: Expr = $.let(actual);
                const exp: Expr = $.let(expected_expr);
                return East.is(act, exp).ifElse(
                    _$ => testPass(),
                    _$ => testFail(str`Expected ${act} to be ${exp} (${printLocations(location)})`)
                );
            }),
            (_$, message, stack) => testFail(East.String.printError(message, stack))
        );
    },

    /**
     * Asserts that two values are equal.
     *
     * @typeParam E - The type of the actual expression
     * @param actual - The actual value to test
     * @param expected - The expected value to compare against
     * @returns An East expression that performs the equality check
     */
    equal<E extends Expr>(actual: E, expected: SubtypeExprOrValue<NoInfer<E>[TypeSymbol]>) {
        const location = get_location();
        const expected_expr = Expr.from(expected, Expr.type(actual));
        return Expr.tryCatch(
            Expr.block($ => {
                const act: Expr = $.let(actual);
                const exp: Expr = $.let(expected_expr);
                return East.equal(act, exp).ifElse(
                    _$ => testPass(),
                    _$ => testFail(str`Expected ${act} to equal ${exp} (${printLocations(location)})`)
                );
            }),
            (_$, message, stack) => testFail(East.String.printError(message, stack))
        );
    },

    /**
     * Asserts that two values are not equal.
     *
     * @typeParam E - The type of the actual expression
     * @param actual - The actual value to test
     * @param expected - The value that should not be equal
     * @returns An East expression that performs the inequality check
     */
    notEqual<E extends Expr>(actual: E, expected: SubtypeExprOrValue<NoInfer<E>[TypeSymbol]>) {
        const location = get_location();
        const expected_expr = Expr.from(expected, Expr.type(actual));
        return Expr.tryCatch(
            Expr.block($ => {
                const act: Expr = $.let(actual);
                const exp: Expr = $.let(expected_expr);
                return East.notEqual(act, exp).ifElse(
                    _$ => testPass(),
                    _$ => testFail(str`Expected ${act} to not equal ${exp} (${printLocations(location)})`)
                );
            }),
            (_$, message, stack) => testFail(East.String.printError(message, stack))
        );
    },

    /**
     * Asserts that actual is less than expected.
     *
     * @typeParam E - The type of the actual expression
     * @param actual - The actual value to test
     * @param expected - The value that actual should be less than
     * @returns An East expression that performs the less-than check
     */
    less<E extends Expr>(actual: E, expected: SubtypeExprOrValue<NoInfer<E>[TypeSymbol]>) {
        const location = get_location();
        const expected_expr = Expr.from(expected, Expr.type(actual));
        return Expr.tryCatch(
            Expr.block($ => {
                const act: Expr = $.let(actual);
                const exp: Expr = $.let(expected_expr);
                return East.less(act, exp).ifElse(
                    _$ => testPass(),
                    _$ => testFail(str`Expected ${act} to be less than ${exp} (${printLocations(location)})`)
                );
            }),
            (_$, message, stack) => testFail(East.String.printError(message, stack))
        );
    },

    /**
     * Asserts that actual is less than or equal to expected.
     *
     * @typeParam E - The type of the actual expression
     * @param actual - The actual value to test
     * @param expected - The value that actual should be less than or equal to
     * @returns An East expression that performs the less-than-or-equal check
     */
    lessEqual<E extends Expr>(actual: E, expected: SubtypeExprOrValue<NoInfer<E>[TypeSymbol]>) {
        const location = get_location();
        const expected_expr = Expr.from(expected, Expr.type(actual));
        return Expr.tryCatch(
            Expr.block($ => {
                const act: Expr = $.let(actual);
                const exp: Expr = $.let(expected_expr);
                return East.lessEqual(act, exp).ifElse(
                    _$ => testPass(),
                    _$ => testFail(str`Expected ${act} to be less than or equal to ${exp} (${printLocations(location)})`)
                );
            }),
            (_$, message, stack) => testFail(East.String.printError(message, stack))
        );
    },

    /**
     * Asserts that actual is greater than expected.
     *
     * @typeParam E - The type of the actual expression
     * @param actual - The actual value to test
     * @param expected - The value that actual should be greater than
     * @returns An East expression that performs the greater-than check
     */
    greater<E extends Expr>(actual: E, expected: SubtypeExprOrValue<NoInfer<E>[TypeSymbol]>) {
        const location = get_location();
        const expected_expr = Expr.from(expected, Expr.type(actual));
        return Expr.tryCatch(
            Expr.block($ => {
                const act: Expr = $.let(actual);
                const exp: Expr = $.let(expected_expr);
                return East.greater(act, exp).ifElse(
                    _$ => testPass(),
                    _$ => testFail(str`Expected ${act} to be greater than ${exp} (${printLocations(location)})`)
                );
            }),
            (_$, message, stack) => testFail(East.String.printError(message, stack))
        );
    },

    /**
     * Asserts that actual is greater than or equal to expected.
     *
     * @typeParam E - The type of the actual expression
     * @param actual - The actual value to test
     * @param expected - The value that actual should be greater than or equal to
     * @returns An East expression that performs the greater-than-or-equal check
     */
    greaterEqual<E extends Expr>(actual: E, expected: SubtypeExprOrValue<NoInfer<E>[TypeSymbol]>) {
        const location = get_location();
        const expected_expr = Expr.from(expected, Expr.type(actual));
        return Expr.tryCatch(
            Expr.block($ => {
                const act: Expr = $.let(actual);
                const exp: Expr = $.let(expected_expr);
                return East.greaterEqual(act, exp).ifElse(
                    _$ => testPass(),
                    _$ => testFail(str`Expected ${act} to be greater than or equal to ${exp} (${printLocations(location)})`)
                );
            }),
            (_$, message, stack) => testFail(East.String.printError(message, stack))
        );
    },

    /**
     * Asserts that actual is between min and max (inclusive).
     *
     * @typeParam E - The type of the actual expression
     * @param actual - The actual value to test
     * @param min - The minimum value (inclusive)
     * @param max - The maximum value (inclusive)
     * @returns An East expression that performs the range check
     */
    between<E extends Expr>(actual: E, min: SubtypeExprOrValue<NoInfer<E>[TypeSymbol]>, max: SubtypeExprOrValue<NoInfer<E>[TypeSymbol]>) {
        const location = get_location();
        const min_expr: Expr = Expr.from(min, Expr.type(actual));
        const max_expr: Expr = Expr.from(max, Expr.type(actual));
        return Expr.tryCatch(
            East.greaterEqual(actual, min_expr).ifElse(
                _$ => East.lessEqual(actual, max_expr).ifElse(
                    _$ => testPass(),
                    _$ => testFail(str`Expected ${actual} to be less than or equal to ${max_expr} (${printLocations(location)})`)
                ),
                _$ => testFail(str`Expected ${actual} to be greater than or equal to ${min_expr}`)
            ),
            (_$, message, stack) => testFail(East.String.printError(message, stack))
        );
    },

    /**
     * Asserts that an expression throws an error.
     *
     * @param fn - The expression that should throw an error when evaluated
     * @param pattern - Optional regex pattern to match against the error message
     * @returns An East expression that verifies an error is thrown
     */
    throws(fn: Expr, pattern?: RegExp) {
        const location = get_location();
        // Told outside the `try`: inside it, the `catch` would take testFail's own
        // error for the one expected, on east-c and east-py, and never fail.
        return Expr.block($ => {
            const failure = $.let("");
            $.try($ => {
                const result = $.let(fn);
                $.assign(failure, str`Expected error, got ${result} (${printLocations(location)})`);
            }).catch(($, message, stack) => {
                if (pattern) {
                    $.if(message.contains(pattern).not(), $ => {
                        $.assign(failure, str`Expected error message to match ${East.value(pattern.source)}, but got: ${East.String.printError(message, stack)}`);
                    });
                }
            });
            return East.equal(failure, "").ifElse(
                _$ => testPass(),
                _$ => testFail(failure)
            );
        });
    },

    /**
     * Fails a test with the given message.
     * 
     * @param message 
     * @returns An East expression that unconditionally fails the test
     */
    fail(message: SubtypeExprOrValue<StringType>) {
        const location = get_location();
        const message_expr = Expr.from(message, StringType);
        return testFail(str`${message_expr} (${printLocations(location)})`);
    },

    /**
     * Runs all examples as tests, calling each with its inputs and asserting the result equals returns.
     *
     * @param test - The test function from describeEast's builder
     * @param examples - A record of named ExampleDef exports (e.g. `import * as examples from "./array.examples.js"`)
     */
    examples(
        test: (name: string, body: ($: BlockBuilder<NullType>) => void) => void,
        examples: Record<string, ExampleDef>,
    ): void {
        for (const ex of Object.values(examples)) {
            if (ex.returns !== undefined) {
                test(ex.description, $ => {
                    const result = $.let(ex.fn(...ex.inputs));
                    $(Assert.equal(result, ex.returns));
                });
            } else {
                test(ex.description, $ => {
                    $.let(ex.fn(...ex.inputs));
                });
            }
        }
    },
};
