let wasm_bindgen = (function(exports) {
    let script_src;
    if (typeof document !== 'undefined' && document.currentScript !== null) {
        script_src = new URL(document.currentScript.src, location.href).toString();
    }

    /**
     * Stateful tinue solver that retains its transposition table across calls.
     * Constructed with a `bits` parameter sizing the TT (entries = 1 << bits,
     * 16 B each — e.g. bits=22 → 64 MB). Use this when sweeping a game so each
     * position's search seeds the next.
     */
    class TinueSolver {
        __destroy_into_raw() {
            const ptr = this.__wbg_ptr;
            this.__wbg_ptr = 0;
            TinueSolverFinalization.unregister(this);
            return ptr;
        }
        free() {
            const ptr = this.__destroy_into_raw();
            wasm.__wbg_tinuesolver_free(ptr, 0);
        }
        /**
         * Search every legal reply at `tps`, where the side to move is the
         * DEFENDER, and report how each one fails. Returns
         * `{ lost, plies, defenses: [{ move, kind, plies?, pv }], nodes }`.
         *
         * Unlike `score_moves` this searches rather than reading the TT, so it
         * answers on a cold table and its `lost` is a proof. It shares the
         * solver's TT, which makes the common case — a position whose parent
         * was just proven — mostly TT hits.
         *
         * `max_plies` is the budget from this position, one ply of which the
         * reply itself spends. `max_nodes` covers the whole call, not each
         * reply; exhausting it leaves the remaining replies `unknown`, which
         * keeps `lost` false rather than claiming a proof the budget did not
         * buy.
         * @param {string} tps
         * @param {number} size
         * @param {boolean} attacker_p1
         * @param {number} max_plies
         * @param {number} max_nodes
         * @param {string | null} [scope]
         * @returns {any}
         */
        analyze_defenses(tps, size, attacker_p1, max_plies, max_nodes, scope) {
            const ptr0 = passStringToWasm0(tps, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
            const len0 = WASM_VECTOR_LEN;
            var ptr1 = isLikeNone(scope) ? 0 : passStringToWasm0(scope, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
            var len1 = WASM_VECTOR_LEN;
            const ret = wasm.tinuesolver_analyze_defenses(this.__wbg_ptr, ptr0, len0, size, attacker_p1, max_plies, max_nodes, ptr1, len1);
            return ret;
        }
        /**
         * Wipe the cached entries without reallocating.
         */
        clear() {
            wasm.tinuesolver_clear(this.__wbg_ptr);
        }
        /**
         * @param {number} bits
         */
        constructor(bits) {
            const ret = wasm.tinuesolver_new(bits);
            this.__wbg_ptr = ret;
            TinueSolverFinalization.register(this, this.__wbg_ptr, this);
            return this;
        }
        /**
         * Prove or disprove a forced road win at `tps` by df-pn, over every
         * legal move or, with `scope` "tak-chain", over tak chains only. Much
         * faster than `solve` at showing that a win exists, most of all a deep
         * one, but it bounds the win's length rather than finding the shortest:
         * see [`ProveOutcome::Proven`].
         *
         * `max_nodes` is the budget for this call (0 / NaN / negative = none).
         * The search has no depth limit and keeps its progress in this solver,
         * so calling again with the same position carries on. Give it a budget
         * and call it in a loop to report progress and to be able to stop.
         *
         * Returns `{ outcome: { kind, ... }, nodes }`.
         *
         * `within`, where given, looks only for a win of at most that many
         * plies: ask again two below each proof to shorten a win. "Disproven"
         * then means only that there is none that short.
         * @param {string} tps
         * @param {number} size
         * @param {number} max_nodes
         * @param {string | null} [scope]
         * @param {number | null} [within]
         * @returns {any}
         */
        prove(tps, size, max_nodes, scope, within) {
            const ptr0 = passStringToWasm0(tps, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
            const len0 = WASM_VECTOR_LEN;
            var ptr1 = isLikeNone(scope) ? 0 : passStringToWasm0(scope, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
            var len1 = WASM_VECTOR_LEN;
            const ret = wasm.tinuesolver_prove(this.__wbg_ptr, ptr0, len0, size, max_nodes, ptr1, len1, isLikeNone(within) ? Number.MAX_SAFE_INTEGER : (within) >>> 0);
            return ret;
        }
        /**
         * Score every legal move at `tps` against the warm TT from
         * `attacker`'s perspective (`attacker_p1 = true` → P1 is attacker).
         * Pure TT lookup — no fresh search. Run a `solve`/`solve_at_depth`
         * first to populate the TT; call this on every UI navigation tick.
         * Returns a `[{ move, kind, ... }]` array; see [`MoveScoreEntryKind`].
         *
         * Pass the same `scope` the populating solve used — verdicts are stored
         * per scope, so a mismatch yields `unknown` for every move rather than
         * another scope's answers.
         * @param {string} tps
         * @param {number} size
         * @param {boolean} attacker_p1
         * @param {string | null} [scope]
         * @returns {any}
         */
        score_moves(tps, size, attacker_p1, scope) {
            const ptr0 = passStringToWasm0(tps, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
            const len0 = WASM_VECTOR_LEN;
            var ptr1 = isLikeNone(scope) ? 0 : passStringToWasm0(scope, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
            var len1 = WASM_VECTOR_LEN;
            const ret = wasm.tinuesolver_score_moves(this.__wbg_ptr, ptr0, len0, size, attacker_p1, ptr1, len1);
            return ret;
        }
        /**
         * Solve a position reusing this solver's TT. Same return shape as the
         * free `solve_tinue` function.
         *
         * `prefilter_margin` enables the **sweep-only** road-distance skip: a
         * position whose attacker is further than `ceil(max_plies/2) + margin`
         * squares from any road is reported `no_tinue` without searching.
         * Negative (the default for callers that omit it as `-1`) disables it.
         * It is a heuristic and can in principle skip a real tinue — pass it
         * only from a full-game sweep, never from an explicit single-position
         * check.
         *
         * Entries stored under different `scope` values live in separate TT
         * namespaces, so flipping the scope mid-sweep is safe.
         *
         * `try_first` is a space-separated list of moves, in PTN, to check
         * first when listing the winning first moves: pass the move that was
         * played from this position so a spent budget cannot leave it out.
         * @param {string} tps
         * @param {number} size
         * @param {number} max_plies
         * @param {number} max_nodes
         * @param {string | null | undefined} scope
         * @param {number} prefilter_margin
         * @param {string | null} [try_first]
         * @returns {any}
         */
        solve(tps, size, max_plies, max_nodes, scope, prefilter_margin, try_first) {
            const ptr0 = passStringToWasm0(tps, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
            const len0 = WASM_VECTOR_LEN;
            var ptr1 = isLikeNone(scope) ? 0 : passStringToWasm0(scope, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
            var len1 = WASM_VECTOR_LEN;
            var ptr2 = isLikeNone(try_first) ? 0 : passStringToWasm0(try_first, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
            var len2 = WASM_VECTOR_LEN;
            const ret = wasm.tinuesolver_solve(this.__wbg_ptr, ptr0, len0, size, max_plies, max_nodes, ptr1, len1, prefilter_margin, ptr2, len2);
            return ret;
        }
        /**
         * Run exactly one iteration at `depth` plies. Use repeatedly with
         * increasing odd depths to drive iterative deepening from JS so
         * per-depth progress can be surfaced to the UI. The TT survives
         * across calls, so earlier-depth work warms the cache for later
         * depths just as the internal iterative-deepening loop would.
         * @param {string} tps
         * @param {number} size
         * @param {number} depth
         * @param {number} max_nodes
         * @param {boolean} find_all_winners
         * @param {string | null} [scope]
         * @returns {any}
         */
        solve_at_depth(tps, size, depth, max_nodes, find_all_winners, scope) {
            const ptr0 = passStringToWasm0(tps, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
            const len0 = WASM_VECTOR_LEN;
            var ptr1 = isLikeNone(scope) ? 0 : passStringToWasm0(scope, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
            var len1 = WASM_VECTOR_LEN;
            const ret = wasm.tinuesolver_solve_at_depth(this.__wbg_ptr, ptr0, len0, size, depth, max_nodes, find_all_winners, ptr1, len1);
            return ret;
        }
        /**
         * Whether one root move wins within `depth` plies: a search of that
         * move alone, with everything below it searched as usual. Same return
         * shape as `solve_at_depth`.
         *
         * For listing the other winning first moves once a tinue is known:
         * call it for each candidate at the tinue's length. Costs little for a
         * move that wins (the table is warm) or, in tak-chain scope, for one
         * that threatens nothing; a move that has to be refuted costs a search.
         * @param {string} tps
         * @param {number} size
         * @param {number} depth
         * @param {number} max_nodes
         * @param {string | null | undefined} scope
         * @param {string} root_move
         * @returns {any}
         */
        solve_root_move(tps, size, depth, max_nodes, scope, root_move) {
            const ptr0 = passStringToWasm0(tps, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
            const len0 = WASM_VECTOR_LEN;
            var ptr1 = isLikeNone(scope) ? 0 : passStringToWasm0(scope, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
            var len1 = WASM_VECTOR_LEN;
            const ptr2 = passStringToWasm0(root_move, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
            const len2 = WASM_VECTOR_LEN;
            const ret = wasm.tinuesolver_solve_root_move(this.__wbg_ptr, ptr0, len0, size, depth, max_nodes, ptr1, len1, ptr2, len2);
            return ret;
        }
    }
    if (Symbol.dispose) TinueSolver.prototype[Symbol.dispose] = TinueSolver.prototype.free;
    exports.TinueSolver = TinueSolver;

    /**
     * One-shot tinue solve with a fresh internal TT. Use [`TinueSolver`] to share
     * a TT across calls (sweep mode).
     *
     * `max_plies` caps iterative deepening; `max_nodes` is a node budget (0 / NaN
     * / negative = no cap). Returns `{ outcome: { kind, ... }, nodes }`.
     *
     * `scope` is `"full"` (default when omitted) or `"tak-chain"`. Under
     * `"tak-chain"` a `no_tinue` outcome means **no tak-chain tinue** — a quiet
     * tinue may still exist — so the UI must label it as such rather than
     * claiming the position is not tinue.
     * @param {string} tps
     * @param {number} size
     * @param {number} max_plies
     * @param {number} max_nodes
     * @param {string | null} [scope]
     * @returns {any}
     */
    function solve_tinue(tps, size, max_plies, max_nodes, scope) {
        const ptr0 = passStringToWasm0(tps, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        var ptr1 = isLikeNone(scope) ? 0 : passStringToWasm0(scope, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        var len1 = WASM_VECTOR_LEN;
        const ret = wasm.solve_tinue(ptr0, len0, size, max_plies, max_nodes, ptr1, len1);
        return ret;
    }
    exports.solve_tinue = solve_tinue;
    function __wbg_get_imports() {
        const import0 = {
            __proto__: null,
            __wbg_Error_3639a60ed15f87e7: function(arg0, arg1) {
                const ret = Error(getStringFromWasm0(arg0, arg1));
                return ret;
            },
            __wbg___wbindgen_is_string_eddc07a3efad52e6: function(arg0) {
                const ret = typeof(arg0) === 'string';
                return ret;
            },
            __wbg___wbindgen_throw_9c75d47bf9e7731e: function(arg0, arg1) {
                throw new Error(getStringFromWasm0(arg0, arg1));
            },
            __wbg_new_2fad8ca02fd00684: function() {
                const ret = new Object();
                return ret;
            },
            __wbg_new_3baa8d9866155c79: function() {
                const ret = new Array();
                return ret;
            },
            __wbg_new_46ae4e4ff2a07a64: function() {
                const ret = new Map();
                return ret;
            },
            __wbg_set_6be42768c690e380: function(arg0, arg1, arg2) {
                arg0[arg1] = arg2;
            },
            __wbg_set_82f7a370f604db70: function(arg0, arg1, arg2) {
                const ret = arg0.set(arg1, arg2);
                return ret;
            },
            __wbg_set_f614f6a0608d1d1d: function(arg0, arg1, arg2) {
                arg0[arg1 >>> 0] = arg2;
            },
            __wbindgen_cast_0000000000000001: function(arg0) {
                // Cast intrinsic for `F64 -> Externref`.
                const ret = arg0;
                return ret;
            },
            __wbindgen_cast_0000000000000002: function(arg0, arg1) {
                // Cast intrinsic for `Ref(String) -> Externref`.
                const ret = getStringFromWasm0(arg0, arg1);
                return ret;
            },
            __wbindgen_cast_0000000000000003: function(arg0) {
                // Cast intrinsic for `U64 -> Externref`.
                const ret = BigInt.asUintN(64, arg0);
                return ret;
            },
            __wbindgen_init_externref_table: function() {
                const table = wasm.__wbindgen_externrefs;
                const offset = table.grow(4);
                table.set(0, undefined);
                table.set(offset + 0, undefined);
                table.set(offset + 1, null);
                table.set(offset + 2, true);
                table.set(offset + 3, false);
            },
        };
        return {
            __proto__: null,
            "./syntaks_bg.js": import0,
        };
    }

    const TinueSolverFinalization = (typeof FinalizationRegistry === 'undefined')
        ? { register: () => {}, unregister: () => {} }
        : new FinalizationRegistry(ptr => wasm.__wbg_tinuesolver_free(ptr, 1));

    function getStringFromWasm0(ptr, len) {
        return decodeText(ptr >>> 0, len);
    }

    let cachedUint8ArrayMemory0 = null;
    function getUint8ArrayMemory0() {
        if (cachedUint8ArrayMemory0 === null || cachedUint8ArrayMemory0.byteLength === 0) {
            cachedUint8ArrayMemory0 = new Uint8Array(wasm.memory.buffer);
        }
        return cachedUint8ArrayMemory0;
    }

    function isLikeNone(x) {
        return x === undefined || x === null;
    }

    function passStringToWasm0(arg, malloc, realloc) {
        if (realloc === undefined) {
            const buf = cachedTextEncoder.encode(arg);
            const ptr = malloc(buf.length, 1) >>> 0;
            getUint8ArrayMemory0().subarray(ptr, ptr + buf.length).set(buf);
            WASM_VECTOR_LEN = buf.length;
            return ptr;
        }

        let len = arg.length;
        let ptr = malloc(len, 1) >>> 0;

        const mem = getUint8ArrayMemory0();

        let offset = 0;

        for (; offset < len; offset++) {
            const code = arg.charCodeAt(offset);
            if (code > 0x7F) break;
            mem[ptr + offset] = code;
        }
        if (offset !== len) {
            if (offset !== 0) {
                arg = arg.slice(offset);
            }
            ptr = realloc(ptr, len, len = offset + arg.length * 3, 1) >>> 0;
            const view = getUint8ArrayMemory0().subarray(ptr + offset, ptr + len);
            const ret = cachedTextEncoder.encodeInto(arg, view);

            offset += ret.written;
            ptr = realloc(ptr, len, offset, 1) >>> 0;
        }

        WASM_VECTOR_LEN = offset;
        return ptr;
    }

    let cachedTextDecoder = new TextDecoder('utf-8', { ignoreBOM: true, fatal: true });
    cachedTextDecoder.decode();
    function decodeText(ptr, len) {
        return cachedTextDecoder.decode(getUint8ArrayMemory0().subarray(ptr, ptr + len));
    }

    const cachedTextEncoder = new TextEncoder();

    if (!('encodeInto' in cachedTextEncoder)) {
        cachedTextEncoder.encodeInto = function (arg, view) {
            const buf = cachedTextEncoder.encode(arg);
            view.set(buf);
            return {
                read: arg.length,
                written: buf.length
            };
        };
    }

    let WASM_VECTOR_LEN = 0;

    let wasmModule, wasmInstance, wasm;
    function __wbg_finalize_init(instance, module) {
        wasmInstance = instance;
        wasm = instance.exports;
        wasmModule = module;
        cachedUint8ArrayMemory0 = null;
        wasm.__wbindgen_start();
        return wasm;
    }

    async function __wbg_load(module, imports) {
        if (typeof Response === 'function' && module instanceof Response) {
            if (typeof WebAssembly.instantiateStreaming === 'function') {
                try {
                    return await WebAssembly.instantiateStreaming(module, imports);
                } catch (e) {
                    const validResponse = module.ok && expectedResponseType(module.type);

                    if (validResponse && module.headers.get('Content-Type') !== 'application/wasm') {
                        console.warn("`WebAssembly.instantiateStreaming` failed because your server does not serve Wasm with `application/wasm` MIME type. Falling back to `WebAssembly.instantiate` which is slower. Original error:\n", e);

                    } else { throw e; }
                }
            }

            const bytes = await module.arrayBuffer();
            return await WebAssembly.instantiate(bytes, imports);
        } else {
            const instance = await WebAssembly.instantiate(module, imports);

            if (instance instanceof WebAssembly.Instance) {
                return { instance, module };
            } else {
                return instance;
            }
        }

        function expectedResponseType(type) {
            switch (type) {
                case 'basic': case 'cors': case 'default': return true;
            }
            return false;
        }
    }

    function initSync(module) {
        if (wasm !== undefined) return wasm;


        if (module !== undefined) {
            if (Object.getPrototypeOf(module) === Object.prototype) {
                ({module} = module)
            } else {
                console.warn('using deprecated parameters for `initSync()`; pass a single object instead')
            }
        }

        const imports = __wbg_get_imports();
        if (!(module instanceof WebAssembly.Module)) {
            module = new WebAssembly.Module(module);
        }
        const instance = new WebAssembly.Instance(module, imports);
        return __wbg_finalize_init(instance, module);
    }

    async function __wbg_init(module_or_path) {
        if (wasm !== undefined) return wasm;


        if (module_or_path !== undefined) {
            if (Object.getPrototypeOf(module_or_path) === Object.prototype) {
                ({module_or_path} = module_or_path)
            } else {
                console.warn('using deprecated parameters for the initialization function; pass a single object instead')
            }
        }

        if (module_or_path === undefined && script_src !== undefined) {
            module_or_path = script_src.replace(/\.js$/, "_bg.wasm");
        }
        const imports = __wbg_get_imports();

        if (typeof module_or_path === 'string' || (typeof Request === 'function' && module_or_path instanceof Request) || (typeof URL === 'function' && module_or_path instanceof URL)) {
            module_or_path = fetch(module_or_path);
        }

        const { instance, module } = await __wbg_load(await module_or_path, imports);

        return __wbg_finalize_init(instance, module);
    }

    return Object.assign(__wbg_init, { initSync }, exports);
})({ __proto__: null });
