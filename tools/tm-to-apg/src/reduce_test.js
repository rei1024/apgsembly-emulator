// @ts-check

import { assertEquals } from "./test_deps.js";
import { test } from "./test_deps.js";
import { runAPGsembly } from "../../../src/exports.js";
import { BLANK_SYMBOL, isHaltState } from "./Line.js";
import { TM } from "./TM.js";
import { TMMap } from "./TMMap.js";
import { convert } from "./convert.js";
import { reduceStdTo2Symbols, reduceTMMapTo2Symbols } from "./reduce.js";
import { parseStdFormat } from "./std-format/std-format-parser.js";
import { convertStd } from "./std-format/convert-std.js";
import { bb23, bb23Std } from "../frontend/data.js";

/**
 * Simulate a Morphett-format TMMap directly and return non-blank cells.
 * @param {TMMap} tmMap
 * @param {number} [maxSteps=100000]
 * @returns {{ tape: Map<number, string>, steps: number }}
 */
function simulateMorphett(tmMap, maxSteps = 100000) {
    /** @type {Map<number, string>} */
    const tape = new Map();
    let head = 0;
    let state = "0";
    let steps = 0;

    while (steps < maxSteps) {
        if (isHaltState(state)) {
            break;
        }
        const sym = tape.get(head) ?? BLANK_SYMBOL;
        const line = tmMap.getLine(state, sym);
        if (line === undefined) {
            break;
        }
        const newSym = line.newSymbol ?? sym;
        if (newSym === BLANK_SYMBOL) {
            tape.delete(head);
        } else {
            tape.set(head, newSym);
        }
        if (line.direction === "l") {
            head -= 1;
        } else if (line.direction === "r") {
            head += 1;
        }
        state = line.newState ?? state;
        steps += 1;
    }

    return { tape, steps };
}

/**
 * Simulate a Standard-text-format TM directly and return non-blank cells.
 * @param {Map<string, Map<string, import("./std-format/std-format-parser.js").Next>>} stdMap
 * @param {number} [maxSteps=100000]
 * @returns {{ tape: Map<number, string>, steps: number }}
 */
function simulateStd(stdMap, maxSteps = 100000) {
    /** @type {Map<number, string>} */
    const tape = new Map();
    let head = 0;
    let state = "A";
    let steps = 0;

    while (steps < maxSteps) {
        if (state === "Z" || !stdMap.has(state)) {
            break;
        }
        const sym = tape.get(head) ?? "0";
        const next = stdMap.get(state)?.get(sym);
        if (next == null) {
            break;
        }
        if (next.writtenSymbol === "0") {
            tape.delete(head);
        } else {
            tape.set(head, next.writtenSymbol);
        }
        head += next.direction === "L" ? -1 : 1;
        state = next.nextState;
        steps += 1;
    }

    return { tape, steps };
}

/**
 * Decode the B0 (negative) and B1 (positive) tapes of a halted APGsembly Machine
 * back into original multi-symbol TM tape cells.
 *
 * @param {import("../../../src/Machine.js").Machine} machine
 * @param {ReadonlyArray<string>} orderedSymbols blank symbol at index 0
 * @returns {Map<number, string>}
 */
function decodeAPGsemblyTape(machine, orderedSymbols) {
    const k = orderedSymbols.length;
    const bitWidth = Math.max(1, Math.ceil(Math.log2(k)));
    const blank = orderedSymbols[0];
    if (blank === undefined) {
        throw Error("empty symbols");
    }

    const negReg = machine.actionExecutor.bRegMap.get("0");
    const posReg = machine.actionExecutor.bRegMap.get("1");

    const negBits = negReg?.getBits() ?? [];
    const posBits = posReg?.getBits() ?? [];

    /**
     * @param {number} bitPos
     * @returns {0 | 1}
     */
    const getBit = (bitPos) => {
        if (bitPos >= 0) {
            return posBits[bitPos] ?? 0;
        } else {
            return negBits[-bitPos - 1] ?? 0;
        }
    };

    const minCell = -Math.ceil(negBits.length / bitWidth) - 1;
    const maxCell = Math.ceil(posBits.length / bitWidth) + 1;

    /** @type {Map<number, string>} */
    const decoded = new Map();
    for (let cell = minCell; cell <= maxCell; cell++) {
        let code = 0;
        for (let b = 0; b < bitWidth; b++) {
            code = (code << 1) | getBit(cell * bitWidth + b);
        }
        const sym = orderedSymbols[code];
        if (sym === undefined) {
            throw Error(`Invalid encoded symbol ${code} at cell ${cell}`);
        }
        if (sym !== blank) {
            decoded.set(cell, sym);
        }
    }

    return decoded;
}

/**
 * @param {Map<number, string>} a
 * @param {Map<number, string>} b
 */
function assertTapeEquals(a, b) {
    const aEntries = [...a.entries()].sort((x, y) => x[0] - y[0]);
    const bEntries = [...b.entries()].sort((x, y) => x[0] - y[0]);
    assertEquals(aEntries, bEntries);
}

test("reduceTMMapTo2Symbols leaves 2-symbol TMMap unchanged", () => {
    const tm = TM.parse(`
0 _ 1 r 1
0 1 1 r halt
1 _ _ r 0
1 1 1 l 0
`);
    if (tm instanceof Error) throw tm;
    const tmMap = TMMap.fromTM(tm);
    if (tmMap instanceof Error) throw tmMap;
    const reduced = reduceTMMapTo2Symbols(tmMap);
    assertEquals(reduced, tmMap);
});

test("convert 3-symbol Morphett TM (with L, R, *, NO_CHANGE, negative cells)", () => {
    // Writes 2 at 0, 1 at 1, moves left to -1 and writes 2, stays and changes to 1,
    // moves left to -2 and writes 2, then halts.
    const src = `
0 _ 2 r 1
1 _ 1 l 2
2 2 * l 3
3 _ 2 * 4
4 2 1 l 5
5 _ 2 r halt
`;
    const tm = TM.parse(src);
    if (tm instanceof Error) throw tm;
    const tmMap = TMMap.fromTM(tm);
    if (tmMap instanceof Error) throw tmMap;

    const apg = convert(tmMap);
    if (apg instanceof Error) throw apg;

    const machine = runAPGsembly(apg);
    const orderedSymbols = [
        BLANK_SYMBOL,
        ...tmMap.symbols.filter((s) => s !== BLANK_SYMBOL),
    ];
    const actualTape = decodeAPGsemblyTape(machine, orderedSymbols);
    const expected = simulateMorphett(tmMap);

    assertTapeEquals(actualTape, expected.tape);
    assertEquals(actualTape.get(-2), "2");
    assertEquals(actualTape.get(-1), "1");
    assertEquals(actualTape.get(0), "2");
    assertEquals(actualTape.get(1), "1");
});

test("convert 4-symbol Morphett TM (bitWidth = 2)", () => {
    // Cycles symbols across positive and negative tape cells
    const src = `
0 _ a r 1
1 _ b r 2
2 _ c l 3
3 b c l 4
4 a b l 5
5 _ c r 6
6 b a r 7
7 c _ r halt
`;
    const tm = TM.parse(src);
    if (tm instanceof Error) throw tm;
    const tmMap = TMMap.fromTM(tm);
    if (tmMap instanceof Error) throw tmMap;

    const apg = convert(tmMap);
    if (apg instanceof Error) throw apg;

    const machine = runAPGsembly(apg);
    const orderedSymbols = [
        BLANK_SYMBOL,
        ...tmMap.symbols.filter((s) => s !== BLANK_SYMBOL),
    ];
    const actualTape = decodeAPGsemblyTape(machine, orderedSymbols);
    const expected = simulateMorphett(tmMap);

    assertTapeEquals(actualTape, expected.tape);
});

test("convert 5-symbol Morphett TM (bitWidth = 3)", () => {
    // Uses 5 symbols: _, 1, 2, 3, 4 (requires 3 bits per cell)
    const src = `
0 _ 4 l 1
1 _ 3 l 2
2 _ 2 r 3
3 3 1 r 4
4 4 2 r 5
5 _ 4 r 6
6 _ 1 l 7
7 4 3 l halt
`;
    const tm = TM.parse(src);
    if (tm instanceof Error) throw tm;
    const tmMap = TMMap.fromTM(tm);
    if (tmMap instanceof Error) throw tmMap;

    const apg = convert(tmMap);
    if (apg instanceof Error) throw apg;

    const machine = runAPGsembly(apg);
    const orderedSymbols = [
        BLANK_SYMBOL,
        ...tmMap.symbols.filter((s) => s !== BLANK_SYMBOL),
    ];
    const actualTape = decodeAPGsemblyTape(machine, orderedSymbols);
    const expected = simulateMorphett(tmMap);

    assertTapeEquals(actualTape, expected.tape);
});

test("convert 3-symbol Morphett TM with undefined transition halt", () => {
    const src = `
0 _ 2 r 1
1 _ 1 r 2
`;
    const tm = TM.parse(src);
    if (tm instanceof Error) throw tm;
    const tmMap = TMMap.fromTM(tm);
    if (tmMap instanceof Error) throw tmMap;

    const apg = convert(tmMap);
    if (apg instanceof Error) throw apg;

    const machine = runAPGsembly(apg);
    const orderedSymbols = [
        BLANK_SYMBOL,
        ...tmMap.symbols.filter((s) => s !== BLANK_SYMBOL),
    ];
    const actualTape = decodeAPGsemblyTape(machine, orderedSymbols);
    const expected = simulateMorphett(tmMap);

    assertTapeEquals(actualTape, expected.tape);
});

test("reduceStdTo2Symbols leaves 2-symbol std map unchanged", () => {
    const std = parseStdFormat("1RB1LC_1RC1RB_1RD0LE_1LA1LD_1RZ0LA");
    const reduced = reduceStdTo2Symbols(std);
    assertEquals(reduced, std);
});

test("convertStd BB(2, 3) 3-symbol Standard text format matches simulation", () => {
    // BB(2, 3): 38 steps, 9 non-zero symbols on tape
    const src = "1RB2LB1RZ_2LA2RB1LB";
    const std = parseStdFormat(src);

    const apg = convertStd(std);
    if (apg instanceof Error) throw apg;

    const machine = runAPGsembly(apg);
    const actualTape = decodeAPGsemblyTape(machine, ["0", "1", "2"]);
    const expected = simulateStd(std);

    assertEquals(expected.steps, 38);
    assertEquals(expected.tape.size, 9);
    assertTapeEquals(actualTape, expected.tape);
});

test("convertStd 5-symbol Standard text format (bitWidth = 3)", () => {
    // 2-state 5-symbol machine bouncing between cell 0 and cell -1:
    // cycles cell 0 and cell -1 through 1, 2, 3, 4 and halts in 9 steps.
    const src = "1LB2LB3LB4LB1RZ_1RA2RA3RA4RA0RA";
    const std = parseStdFormat(src);

    const apg = convertStd(std);
    if (apg instanceof Error) throw apg;

    const machine = runAPGsembly(apg);
    const actualTape = decodeAPGsemblyTape(machine, ["0", "1", "2", "3", "4"]);
    const expected = simulateStd(std);

    assertEquals(expected.steps, 9);
    assertTapeEquals(actualTape, expected.tape);
});

test("output comments include state/symbol counts before and after reduction", () => {
    // 2-symbol Morphett TM (no reduction)
    const tm2 = TM.parse(`
0 _ 1 r 1
0 1 1 r halt
1 _ _ r 0
1 1 1 l 0
`);
    if (tm2 instanceof Error) throw tm2;
    const tmMap2 = TMMap.fromTM(tm2);
    if (tmMap2 instanceof Error) throw tmMap2;
    const apg2 = convert(tmMap2);
    if (apg2 instanceof Error) throw apg2;
    assertEquals(apg2.includes("# Turing machine: 2 states, 2 symbols"), true);
    assertEquals(apg2.includes("# Reduced:"), false);

    // 3-symbol Morphett TM (with reduction)
    const tm3 = TM.parse(`
0 _ 2 r 1
1 _ 1 r halt
`);
    if (tm3 instanceof Error) throw tm3;
    const tmMap3 = TMMap.fromTM(tm3);
    if (tmMap3 instanceof Error) throw tmMap3;
    const reducedMap3 = reduceTMMapTo2Symbols(tmMap3);
    const reducedStates3 =
        reducedMap3.states.filter((s) => !isHaltState(s)).length;
    const apg3 = convert(tmMap3);
    if (apg3 instanceof Error) throw apg3;
    assertEquals(apg3.includes("# Turing machine: 2 states, 3 symbols"), true);
    assertEquals(
        apg3.includes(`# Reduced: ${reducedStates3} states, 2 symbols`),
        true,
    );
    assertEquals(
        apg3.includes(
            "# Reduction: each cell is encoded as 2 bits (MSB first, blank=00)",
        ),
        true,
    );
    assertEquals(
        apg3.includes("# Symbol encoding: _=00, 2=01, 1=10"),
        true,
    );

    // 2-symbol Standard text format (no reduction)
    const std2 = parseStdFormat("1RB1LC_1RC1RB_1RD0LE_1LA1LD_1RZ0LA");
    const stdApg2 = convertStd(std2);
    if (stdApg2 instanceof Error) throw stdApg2;
    assertEquals(
        stdApg2.includes("# Turing machine: 5 states, 2 symbols"),
        true,
    );
    assertEquals(stdApg2.includes("# Reduced:"), false);

    // 3-symbol Standard text format (with reduction)
    const std3 = parseStdFormat("1RB2LB1RZ_2LA2RB1LB");
    const reducedStd3 = reduceStdTo2Symbols(std3);
    const stdApg3 = convertStd(std3);
    if (stdApg3 instanceof Error) throw stdApg3;
    assertEquals(
        stdApg3.includes("# Turing machine: 2 states, 3 symbols"),
        true,
    );
    assertEquals(
        stdApg3.includes(`# Reduced: ${reducedStd3.size} states, 2 symbols`),
        true,
    );
    assertEquals(
        stdApg3.includes(
            "# Reduction: each cell is encoded as 2 bits (MSB first, blank=00)",
        ),
        true,
    );
    assertEquals(
        stdApg3.includes("# Symbol encoding: 0=00, 1=01, 2=10"),
        true,
    );
});

test("example BB(2, 3) in Morphett and Standard text format match", () => {
    const tm = TM.parse(bb23);
    if (tm instanceof Error) throw tm;
    const tmMap = TMMap.fromTM(tm);
    if (tmMap instanceof Error) throw tmMap;
    const apg = convert(tmMap);
    if (apg instanceof Error) throw apg;

    const machine = runAPGsembly(apg);
    const orderedSymbols = [
        BLANK_SYMBOL,
        ...tmMap.symbols.filter((s) => s !== BLANK_SYMBOL),
    ];
    const actualTape = decodeAPGsemblyTape(machine, orderedSymbols);
    const expected = simulateMorphett(tmMap);

    assertEquals(expected.steps, 38);
    assertEquals(expected.tape.size, 9);
    assertTapeEquals(actualTape, expected.tape);

    const std = parseStdFormat(bb23Std);
    const stdExpected = simulateStd(std);
    assertEquals(stdExpected.steps, 38);
    assertEquals(stdExpected.tape.size, 9);
});
