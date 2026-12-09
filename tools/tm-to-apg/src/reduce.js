// @ts-check

import { BLANK_SYMBOL, isHaltState, Line } from "./Line.js";
import { TMMap } from "./TMMap.js";

/**
 * @typedef {"L" | "R" | "*"} ReduceDirection
 */

/**
 * @typedef {{
 *   writtenSymbol: string;
 *   direction: ReduceDirection;
 *   nextState: string;
 * }} GenericTransition
 */

/**
 * @typedef {{
 *   writtenBit: "0" | "1";
 *   direction: ReduceDirection;
 *   nextState: string;
 * }} BinaryTransition
 */

/**
 * @typedef {{
 *   states: ReadonlyArray<string>;
 *   symbols: ReadonlyArray<string>;
 *   blankSymbol: string;
 *   firstState: string;
 *   isHalt: (state: string) => boolean;
 *   getTransition: (state: string, symbol: string) => GenericTransition | undefined;
 *   haltStateName: (origHaltState: string) => string;
 * }} ReduceInput
 */

/**
 * @typedef {{
 *   states: string[];
 *   map: Map<string, Map<"0" | "1", BinaryTransition | undefined>>;
 *   bitWidth: number;
 *   symbolToCode: Map<string, string>;
 * }} ReducedBinaryTM
 */

/**
 * Reduce a k-symbol Turing machine (k >= 3) into an equivalent 2-symbol Turing machine.
 *
 * Each cell of the original tape is encoded as a fixed-length block of
 * `m = ceil(log2(k))` bits, where the blank symbol is always encoded as `0...0`.
 * Invariant: when the original TM is in state `q` at cell `i`, the reduced TM is
 * in the entry state for `q` at cell `m * i` (the leftmost bit of the block).
 *
 * @param {ReduceInput} input
 * @returns {ReducedBinaryTM}
 */
export function reduceTo2Symbols(input) {
    const {
        states,
        symbols,
        blankSymbol,
        firstState,
        isHalt,
        getTransition,
        haltStateName,
    } = input;

    const otherSymbols = symbols.filter((s) => s !== blankSymbol);
    const orderedSymbols = [blankSymbol, ...otherSymbols];
    const k = orderedSymbols.length;
    const bitWidth = Math.max(1, Math.ceil(Math.log2(k)));

    /** @type {Map<string, string>} */
    const symbolToCode = new Map();
    /** @type {Map<string, string>} */
    const codeToSymbol = new Map();
    /** @type {Set<string>} */
    const validPrefixes = new Set([""]);

    for (let i = 0; i < k; i++) {
        const sym = orderedSymbols[i];
        if (sym === undefined) {
            continue;
        }
        const code = i.toString(2).padStart(bitWidth, "0");
        symbolToCode.set(sym, code);
        codeToSymbol.set(code, sym);
        for (let len = 1; len <= bitWidth; len++) {
            validPrefixes.add(code.slice(0, len));
        }
    }

    /** @type {Map<string, number>} */
    const stateIndex = new Map();
    let nextIdx = 0;
    for (const s of states) {
        if (!isHalt(s) && !stateIndex.has(s)) {
            stateIndex.set(s, nextIdx++);
        }
    }

    /**
     * @param {string} origState
     * @returns {string}
     */
    function entryStateName(origState) {
        if (isHalt(origState)) {
            return haltStateName(origState);
        }
        if (origState === firstState) {
            return firstState;
        }
        let idx = stateIndex.get(origState);
        if (idx === undefined) {
            idx = nextIdx++;
            stateIndex.set(origState, idx);
        }
        return `Q${idx}`;
    }

    /**
     * @param {string} origState
     * @param {string} prefix
     * @returns {string}
     */
    function readStateName(origState, prefix) {
        if (prefix === "") {
            return entryStateName(origState);
        }
        const idx = stateIndex.get(origState);
        return `Q${idx}_R${prefix}`;
    }

    /** @type {Map<string, Map<"0" | "1", BinaryTransition | undefined>>} */
    const reducedMap = new Map();
    /** @type {string[]} */
    const reducedStates = [];
    /** @type {Set<string>} */
    const addedStates = new Set();

    /**
     * @param {string} name
     * @param {BinaryTransition | undefined} on0
     * @param {BinaryTransition | undefined} on1
     */
    function addState(name, on0, on1) {
        if (addedStates.has(name)) {
            return;
        }
        addedStates.add(name);
        reducedStates.push(name);
        reducedMap.set(
            name,
            new Map([
                ["0", on0],
                ["1", on1],
            ]),
        );
    }

    /**
     * @param {ReduceDirection} dir
     * @returns {"L" | "R" | "S"}
     */
    function dirTag(dir) {
        return dir === "*" ? "S" : dir;
    }

    /**
     * Ensure move states exist to shift `steps` cells in `dir` ("L" or "R")
     * without modifying tape bits, then enter `targetState`.
     * @param {"L" | "R"} dir
     * @param {number} steps
     * @param {string} targetState
     * @returns {string}
     */
    function ensureMoveState(dir, steps, targetState) {
        if (steps <= 0) {
            return targetState;
        }
        const name = `M_${dir}${steps}_${targetState}`;
        if (!addedStates.has(name)) {
            const next = steps === 1
                ? targetState
                : ensureMoveState(dir, steps - 1, targetState);
            addState(
                name,
                { writtenBit: "0", direction: dir, nextState: next },
                { writtenBit: "1", direction: dir, nextState: next },
            );
        }
        return name;
    }

    /**
     * Ensure write states exist to write `bits` right-to-left (from pos `bits.length - 1`
     * down to pos 0), then perform `dir` and transition to `targetState`.
     * @param {string} bits non-empty string of "0" and "1"
     * @param {ReduceDirection} dir
     * @param {string} targetState
     * @returns {string}
     */
    function ensureWriteState(bits, dir, targetState) {
        const name = `W_${bits}_${dirTag(dir)}_${targetState}`;
        if (!addedStates.has(name)) {
            const bit = bits[bits.length - 1] === "1" ? "1" : "0";
            if (bits.length > 1) {
                const next = ensureWriteState(
                    bits.slice(0, -1),
                    dir,
                    targetState,
                );
                /** @type {BinaryTransition} */
                const tr = {
                    writtenBit: bit,
                    direction: "L",
                    nextState: next,
                };
                addState(name, tr, tr);
            } else {
                // At pos 0 (leftmost bit of the block)
                /** @type {BinaryTransition} */
                let tr;
                if (dir === "*") {
                    tr = {
                        writtenBit: bit,
                        direction: "*",
                        nextState: targetState,
                    };
                } else {
                    const next = ensureMoveState(dir, bitWidth - 1, targetState);
                    tr = {
                        writtenBit: bit,
                        direction: dir,
                        nextState: next,
                    };
                }
                addState(name, tr, tr);
            }
        }
        return name;
    }

    /** @type {Set<string>} */
    const referencedHaltStates = new Set();

    // Build read trees for all non-halt states
    for (const origState of states) {
        if (isHalt(origState)) {
            referencedHaltStates.add(haltStateName(origState));
            continue;
        }

        // BFS over valid bit prefixes of length 0 .. bitWidth - 1
        const queue = [""];
        while (queue.length > 0) {
            const prefix = queue.shift();
            if (prefix === undefined) {
                break;
            }
            const stateName = readStateName(origState, prefix);

            if (prefix.length < bitWidth - 1) {
                /** @type {(bit: "0" | "1") => BinaryTransition | undefined} */
                const makeReadTransition = (bit) => {
                    const nextPrefix = prefix + bit;
                    if (!validPrefixes.has(nextPrefix)) {
                        return undefined;
                    }
                    queue.push(nextPrefix);
                    return {
                        writtenBit: bit,
                        direction: "R",
                        nextState: readStateName(origState, nextPrefix),
                    };
                };
                addState(
                    stateName,
                    makeReadTransition("0"),
                    makeReadTransition("1"),
                );
            } else {
                // Final bit of the block (pos = bitWidth - 1)
                /** @type {(bit: "0" | "1") => BinaryTransition | undefined} */
                const makeFinalTransition = (bit) => {
                    const fullCode = prefix + bit;
                    const sym = codeToSymbol.get(fullCode);
                    if (sym === undefined) {
                        return undefined;
                    }
                    const trans = getTransition(origState, sym);
                    if (trans === undefined) {
                        return undefined;
                    }
                    const writtenCode = symbolToCode.get(trans.writtenSymbol);
                    if (writtenCode === undefined) {
                        return undefined;
                    }
                    const target = entryStateName(trans.nextState);
                    if (isHalt(trans.nextState)) {
                        referencedHaltStates.add(target);
                    }
                    const lastBit =
                        writtenCode[bitWidth - 1] === "1" ? "1" : "0";
                    const remainingBits = writtenCode.slice(0, bitWidth - 1);
                    const next = ensureWriteState(
                        remainingBits,
                        trans.direction,
                        target,
                    );
                    return {
                        writtenBit: lastBit,
                        direction: "L",
                        nextState: next,
                    };
                };
                addState(
                    stateName,
                    makeFinalTransition("0"),
                    makeFinalTransition("1"),
                );
            }
        }
    }

    // Add halt states
    for (const h of referencedHaltStates) {
        if (!addedStates.has(h)) {
            addedStates.add(h);
            reducedStates.push(h);
            reducedMap.set(
                h,
                new Map([
                    ["0", undefined],
                    ["1", undefined],
                ]),
            );
        }
    }

    return {
        states: reducedStates,
        map: reducedMap,
        bitWidth,
        symbolToCode,
    };
}

/**
 * Format APGsembly comments explaining the 2-symbol reduction encoding.
 *
 * @param {number} bitWidth
 * @param {ReadonlyMap<string, string>} symbolToCode
 * @returns {string[]}
 */
export function formatReductionComments(bitWidth, symbolToCode) {
    const entries = [...symbolToCode.entries()]
        .map(([sym, code]) => `${sym}=${code}`)
        .join(", ");
    const blankBits = "0".repeat(bitWidth);
    return [
        `# Reduction: each cell is encoded as ${bitWidth} bits (MSB first, blank=${blankBits})`,
        `# Symbol encoding: ${entries}`,
    ];
}

/**
 * Reduce a Morphett-format TMMap with 3 or more symbols into a 2-symbol TMMap,
 * returning both the reduced TMMap and the encoding metadata.
 *
 * @param {TMMap} tmMap
 * @param {string} [firstState="0"]
 * @returns {{ tmMap: TMMap, bitWidth: number, symbolToCode: Map<string, string> } | undefined}
 */
export function reduceTMMapTo2SymbolsWithInfo(tmMap, firstState = "0") {
    const otherSymbols = tmMap.symbols.filter((s) => s !== BLANK_SYMBOL);
    if (otherSymbols.length <= 1) {
        return undefined;
    }

    const reduced = reduceTo2Symbols({
        states: tmMap.states,
        symbols: tmMap.symbols,
        blankSymbol: BLANK_SYMBOL,
        firstState,
        isHalt: isHaltState,
        haltStateName: (s) => s,
        getTransition: (state, symbol) => {
            const line = tmMap.getLine(state, symbol);
            if (line === undefined) {
                return undefined;
            }
            /** @type {ReduceDirection} */
            const dir = line.direction === "l"
                ? "L"
                : line.direction === "r"
                ? "R"
                : "*";
            return {
                writtenSymbol: line.newSymbol ?? symbol,
                direction: dir,
                nextState: line.newState ?? state,
            };
        },
    });

    const ZERO = BLANK_SYMBOL;
    const ONE = "1";

    /** @type {Map<string, Map<string, Line | undefined>>} */
    const map = new Map();
    for (const state of reduced.states) {
        const inner = reduced.map.get(state);
        /** @type {Map<string, Line | undefined>} */
        const lineMap = new Map();

        /**
         * @param {"0" | "1"} bit
         * @param {string} sym
         */
        const setEntry = (bit, sym) => {
            const tr = inner?.get(bit);
            if (tr === undefined) {
                lineMap.set(sym, undefined);
            } else {
                const dir = tr.direction === "L"
                    ? "l"
                    : tr.direction === "R"
                    ? "r"
                    : "*";
                lineMap.set(
                    sym,
                    Line.make(
                        state,
                        sym,
                        tr.writtenBit === "0" ? ZERO : ONE,
                        dir,
                        tr.nextState,
                    ),
                );
            }
        };

        setEntry("0", ZERO);
        setEntry("1", ONE);
        map.set(state, lineMap);
    }

    return {
        tmMap: new TMMap(map, reduced.states, [ZERO, ONE]),
        bitWidth: reduced.bitWidth,
        symbolToCode: reduced.symbolToCode,
    };
}

/**
 * Reduce a Morphett-format TMMap with 3 or more symbols into a 2-symbol TMMap.
 *
 * @param {TMMap} tmMap
 * @param {string} [firstState="0"]
 * @returns {TMMap}
 */
export function reduceTMMapTo2Symbols(tmMap, firstState = "0") {
    return reduceTMMapTo2SymbolsWithInfo(tmMap, firstState)?.tmMap ?? tmMap;
}

/**
 * @typedef {import("./std-format/std-format-parser.js").Next} StdNext
 */

/**
 * Reduce a bbchallenge Standard-text-format TM map with 3 or more symbols
 * into an equivalent 2-symbol TM map, returning both the reduced map and encoding metadata.
 *
 * @param {Map<string, Map<string, StdNext>>} stdMap
 * @returns {{ map: Map<string, Map<string, StdNext>>, bitWidth: number, symbolToCode: Map<string, string> } | undefined}
 */
export function reduceStdTo2SymbolsWithInfo(stdMap) {
    const firstState = "A";
    const BLANK = "0";
    const firstRow = stdMap.get(firstState);
    if (firstRow === undefined || firstRow.size <= 2) {
        return undefined;
    }

    const states = [...stdMap.keys()];
    /** @type {Set<string>} */
    const symbolSet = new Set([BLANK]);
    for (const row of stdMap.values()) {
        for (const [sym, next] of row) {
            symbolSet.add(sym);
            if (next != null) {
                symbolSet.add(next.writtenSymbol);
            }
        }
    }
    const symbols = [...symbolSet];

    /**
     * @param {string} s
     * @returns {boolean}
     */
    const isHalt = (s) => s === "Z" || !stdMap.has(s);

    const reduced = reduceTo2Symbols({
        states,
        symbols,
        blankSymbol: BLANK,
        firstState,
        isHalt,
        haltStateName: () => "Z",
        getTransition: (state, symbol) => {
            const next = stdMap.get(state)?.get(symbol);
            if (next == null) {
                return undefined;
            }
            return {
                writtenSymbol: next.writtenSymbol,
                direction: next.direction,
                nextState: next.nextState,
            };
        },
    });

    /** @type {Map<string, Map<string, StdNext>>} */
    const out = new Map();
    for (const state of reduced.states) {
        if (state === "Z") {
            continue;
        }
        const inner = reduced.map.get(state);
        /** @type {Map<string, StdNext>} */
        const row = new Map();
        for (const bit of /** @type {const} */ (["0", "1"])) {
            const tr = inner?.get(bit);
            if (tr === undefined) {
                row.set(bit, null);
            } else {
                row.set(bit, {
                    writtenSymbol: tr.writtenBit,
                    direction: tr.direction === "L" ? "L" : "R",
                    nextState: tr.nextState,
                });
            }
        }
        out.set(state, row);
    }

    return {
        map: out,
        bitWidth: reduced.bitWidth,
        symbolToCode: reduced.symbolToCode,
    };
}

/**
 * Reduce a bbchallenge Standard-text-format TM map with 3 or more symbols
 * into an equivalent 2-symbol TM map.
 *
 * @param {Map<string, Map<string, StdNext>>} stdMap
 * @returns {Map<string, Map<string, StdNext>>}
 */
export function reduceStdTo2Symbols(stdMap) {
    return reduceStdTo2SymbolsWithInfo(stdMap)?.map ?? stdMap;
}
