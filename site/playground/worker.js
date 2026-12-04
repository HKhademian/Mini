/// Compile and run Mini source inside a browser worker.

const buildRevision = "";

globalThis.__miniSink = null;

/// Minimal UTF-8 Buffer for text_to_bytes and text_from_bytes.
class MiniBuffer extends Uint8Array {
  toString(encoding) {
    const name = encoding === "utf8" || encoding === "utf-8" || encoding === undefined ? "utf-8" : encoding;
    return new TextDecoder(name).decode(this);
  }
}

globalThis.Buffer = {
  from(value, encoding) {
    if (typeof value === "string") return new MiniBuffer(new TextEncoder().encode(value));
    return new MiniBuffer(Uint8Array.from(Array.isArray(value) ? value : []));
  },
  alloc(count) {
    return new MiniBuffer(count);
  },
};

/// Return the small process surface the generated compiler expects.
function processStub() {
  const fileAccessUnavailable = () => {
    throw new Error("file access is not available in the playground");
  };
  const browserFileSystem = {
    readFileSync(path) {
      if (path === 0) return globalThis.__miniStdin ?? "";
      const files = globalThis.__miniFiles ?? {};
      if (Object.prototype.hasOwnProperty.call(files, path)) return files[path];
      throw new Error("file access is not available in the playground: " + path);
    },
    existsSync(path) {
      return Object.prototype.hasOwnProperty.call(globalThis.__miniFiles ?? {}, path);
    },
    statSync() { return { isDirectory: () => false, isFile: () => false }; },
    readdirSync: fileAccessUnavailable,
    readSync: fileAccessUnavailable,
    mkdtempSync: fileAccessUnavailable,
    mkdirSync: fileAccessUnavailable,
    rmSync: fileAccessUnavailable,
    cpSync: fileAccessUnavailable,
    writeFileSync: fileAccessUnavailable,
    writeSync(fd, text) {
      const sink = globalThis.__miniSink;
      if (typeof sink === "function") {
        sink(fd, String(text));
      } else if (fd === 2) {
        globalThis.__miniRuntimeError += String(text);
      } else {
        globalThis.__miniOutput += String(text);
      }
    },
  };
  return {
    argv: ["node", "mini"],
    env: {},
    execPath: "browser",
    exit(code) {
      const error = new Error("process.exit(" + code + ")");
      error.exitCode = code;
      throw error;
    },
    getBuiltinModule(name) {
      if (name === "node:fs") return browserFileSystem;
      throw new Error("host module " + name + " is not available in the playground");
    },
  };
}

let compiler = null;
let vmModule = null;
let activeVm = null;

/// Load the compiler once with the process stub in place.
function loadCompiler() {
  if (compiler === null) {
    globalThis.process = processStub();
    compiler = import("./imports.js?rev=" + buildRevision).then(({ files }) => {
      globalThis.__miniFiles = files;
      return import("./compiler.js?rev=" + buildRevision);
    });
  }
  return compiler;
}

/// Lazily load the standalone MiniVM module for live bytecode stepping.
function loadVm() {
  if (vmModule === null) {
    globalThis.process = processStub();
    vmModule = import("./vm.js?rev=" + buildRevision);
  }
  return vmModule;
}

/// Compile one variant using the in-memory VFS pipeline and return runnable, inspector artifacts, and structured diagnostics.
async function compileSource(source, portable) {
  const {
    modules_load,
    check_program,
    diag_format_all,
    diag_has_errors,
    lower_program,
    mir_optimize,
    mir_format,
    minicode_compile,
    minicode_encode,
    minicode_format,
    emit_js_host_overrides,
    emit_js_from_mir,
    emit_js_program_only_ast,
    emit_c_host_overrides,
    emit_c_from_mir,
    emit_c_header_opts,
  } = await loadCompiler();
  try {
    const vfs = Object.assign(Object.create(null), globalThis.__miniFiles ?? {}, {
      "playground.mini": source,
    });
    const loaded = modules_load("playground.mini", vfs, {
      read_disk: false,
      libs_root: "libs",
      display_name: "playground.mini",
    });
    const allDiags = Array.isArray(loaded.diagnostics) ? loaded.diagnostics.slice() : [];
    let checkedVal = null;
    if (loaded.ok) {
      const checked = check_program(loaded.program, { warn: true });
      checkedVal = checked.checked;
      if (Array.isArray(checked.diagnostics)) {
        for (const d of checked.diagnostics) allDiags.push(d);
      }
    }
    if (diag_has_errors(allDiags) || !checkedVal) {
      return {
        code: "",
        program: "",
        reference: "",
        cSource: "",
        mir: "",
        minicode: "",
        micoBytes: [],
        diagnostic: diag_format_all(allDiags),
        diagnostics: allDiags,
      };
    }
    const mirPreOpt = lower_program(checkedVal, {
      reference: Boolean(portable),
      host_overrides: emit_js_host_overrides(Boolean(portable)),
      keep_all_functions: false,
    });
    const mirFull = mir_optimize(mirPreOpt);
    const mirProg = mir_optimize(lower_program(checkedVal, {
      reference: Boolean(portable),
      host_overrides: emit_js_host_overrides(Boolean(portable)),
      keep_all_functions: true,
    }));
    const mirRef = mir_optimize(lower_program(checkedVal, {
      reference: true,
      host_overrides: emit_js_host_overrides(true),
      keep_all_functions: false,
    }));
    const mirC = mir_optimize(lower_program(checkedVal, {
      reference: false,
      host_overrides: emit_c_host_overrides(),
      keep_all_functions: false,
    }));
    const code = emit_js_from_mir(mirFull, { reference: Boolean(portable), program_only: false });
    const program = emit_js_from_mir(mirProg, { reference: Boolean(portable), program_only: true });
    const entryRec = loaded.program && loaded.program.modules ? loaded.program.modules[loaded.program.entry] : null;
    const programAst = entryRec && entryRec.ast ? emit_js_program_only_ast(entryRec.ast) : program;
    const reference = emit_js_from_mir(mirRef, { reference: true, program_only: false });
    const mir = mir_format(mirFull);
    const mirPreOptText = mir_format(mirPreOpt);
    const compiledCodeMod = minicode_compile(mirFull);
    const minicode = minicode_format(compiledCodeMod);
    const micoBytes = Array.from(minicode_encode(compiledCodeMod));
    let cSource = "";
    try {
      const hLines = emit_c_header_opts("playground.h", []);
      const cLines = emit_c_from_mir(mirC, "playground.h", { library: false });
      cSource = "/* === playground.h === */\n" + hLines.join("\n") + "\n/* === playground.c === */\n" + cLines.join("\n");
    } catch (cErr) {
      cSource = "// C11 emission unavailable: " + (cErr && cErr.message ? cErr.message : String(cErr));
    }
    const play = source.includes('import "extra/canvas";')
      && /\.[A-Za-z_]*play\s*\(/.test(source);
    const still = !play
      && source.includes('import "extra/canvas";')
      && /\.[A-Za-z_]*draw\s*\(/.test(source);
    const audio = source.includes('import "extra/audio";');
    return {
      code,
      program,
      programAst,
      reference,
      cSource,
      mir,
      mirPreOpt: mirPreOptText,
      minicode,
      micoBytes,
      play,
      still,
      audio,
      diagnostic: "",
      diagnostics: allDiags,
    };
  } catch (error) {
    const message = error && error.message ? error.message : String(error);
    return {
      code: "",
      program: "",
      reference: "",
      cSource: "",
      mir: "",
      minicode: "",
      micoBytes: [],
      diagnostic: message,
      diagnostics: [],
    };
  }
}

/// Replace Node-only imports with the playground runtime.
function prepare(code, play, still, title, audio) {
  const prelude = [
    'const readFileSync = (path) => { if (path === 0) return globalThis.__miniStdin ?? ""; throw new Error("file access is not available in the playground: " + path); };',
    'const writeFileSync = () => { throw new Error("file access is not available in the playground"); };',
    'const writeSync = (fd, text) => { if (fd === 2) globalThis.__miniRuntimeError += String(text); else globalThis.__miniOutput += String(text); };',
  ].join("\n");
  const playBridge = play ? [
    "globalThis.__miniPlay = {",
    "  frame: function () { return { width: canvas_get_width(), height: canvas_get_height(), title: canvas_get_title(), pixels: canvas_get_pixels() }; },",
    '  init: typeof canvas_on_init === "function" ? canvas_on_init : null,',
    '  update: typeof canvas_on_update === "function" ? canvas_on_update : null,',
    '  keyDown: typeof canvas_on_key_down === "function" ? canvas_on_key_down : null,',
    '  keyUp: typeof canvas_on_key_up === "function" ? canvas_on_key_up : null,',
    '  pointerMove: typeof canvas_on_pointer_move === "function" ? canvas_on_pointer_move : null,',
    '  pointerDown: typeof canvas_on_pointer_down === "function" ? canvas_on_pointer_down : null,',
    '  pointerUp: typeof canvas_on_pointer_up === "function" ? canvas_on_pointer_up : null,',
    "};",
    "if (globalThis.__miniPlay.init) globalThis.__miniPlay.init();",
    "globalThis.__miniPlay.hasUpdate = Boolean(globalThis.__miniPlay.update);",
    "globalThis.__miniPlay.initialStatus = globalThis.__miniPlay.update ? globalThis.__miniPlay.update(0) : null;",
  ].join("\n") : "";
  const stillBridge = still ? [
    "globalThis.__miniCanvas = {",
    "  width: canvas_get_width(),",
    "  height: canvas_get_height(),",
    `  title: canvas_get_title() || ${JSON.stringify(title)},`,
    "  pixels: canvas_get_pixels(),",
    "};",
  ].join("\n") : "";
  const audioBridge = audio ? "globalThis.__miniAudioDrain = audio_tone_drain;" : "";
  return (code + "\n" + playBridge + "\n" + stillBridge + "\n" + audioBridge)
    .replace(/^#![^\n]*\n/, "")
    .replace(/import \{[^}]*\} from "node:fs";\n/, prelude + "\n");
}

/// Execute one compiled program and return its streams or runtime error.
async function runCode(code, stdin, args, play, still, title, audio) {
  globalThis.__miniOutput = "";
  globalThis.__miniRuntimeError = "";
  globalThis.__miniPlay = null;
  globalThis.__miniCanvas = null;
  globalThis.__miniAudioDrain = null;
  globalThis.__miniStdin = typeof stdin === "string" ? stdin : "";
  globalThis.process.argv = ["node", "mini"].concat(Array.isArray(args) ? args : []);
  const url = URL.createObjectURL(new Blob([prepare(code, play, still, title, audio)], { type: "text/javascript" }));
  try {
    await import(url);
    const session = globalThis.__miniPlay;
    const frame = session ? session.frame() : null;
    return {
      ok: true,
      output: globalThis.__miniOutput,
      stderr: globalThis.__miniRuntimeError,
      canvas: globalThis.__miniCanvas ?? null,
      tones: globalThis.__miniAudioDrain ? globalThis.__miniAudioDrain() : [],
      play: session ? {
        width: frame.width,
        height: frame.height,
        title: frame.title,
        pixels: frame.pixels,
        status: session.initialStatus,
        hasUpdate: session.hasUpdate,
      } : null,
    };
  } catch (error) {
    return {
      ok: false,
      output: globalThis.__miniOutput,
      stderr: globalThis.__miniRuntimeError,
      error: error && error.message ? error.message : String(error),
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

self.onmessage = async (event) => {
  try {
    const data = event.data;
    if (data && data.action === "update" && globalThis.__miniPlay) {
      const status = globalThis.__miniPlay.update(data.dt);
      const frame = globalThis.__miniPlay.frame();
      const tones = globalThis.__miniAudioDrain ? globalThis.__miniAudioDrain() : [];
      self.postMessage({ action: "step", status, width: frame.width, height: frame.height, title: frame.title, pixels: frame.pixels, tones: tones });
      return;
    }
    if (data && data.action === "keydown" && globalThis.__miniPlay) {
      if (globalThis.__miniPlay.keyDown) globalThis.__miniPlay.keyDown(data.key);
      const frame = globalThis.__miniPlay.frame();
      const tones = globalThis.__miniAudioDrain ? globalThis.__miniAudioDrain() : [];
      self.postMessage({ action: "keydown", width: frame.width, height: frame.height, title: frame.title, pixels: frame.pixels, tones: tones });
      return;
    }
    if (data && data.action === "keyup" && globalThis.__miniPlay) {
      if (globalThis.__miniPlay.keyUp) globalThis.__miniPlay.keyUp(data.key);
      const frame = globalThis.__miniPlay.frame();
      const tones = globalThis.__miniAudioDrain ? globalThis.__miniAudioDrain() : [];
      self.postMessage({ action: "keyup", width: frame.width, height: frame.height, title: frame.title, pixels: frame.pixels, tones: tones });
      return;
    }
    if (data && data.action === "pointermove" && globalThis.__miniPlay) {
      if (globalThis.__miniPlay.pointerMove) globalThis.__miniPlay.pointerMove(data.x, data.y);
      const frame = globalThis.__miniPlay.frame();
      const tones = globalThis.__miniAudioDrain ? globalThis.__miniAudioDrain() : [];
      self.postMessage({ action: "pointermove", width: frame.width, height: frame.height, title: frame.title, pixels: frame.pixels, tones: tones });
      return;
    }
    if (data && (data.action === "pointerdown" || data.action === "pointerup") && globalThis.__miniPlay) {
      const handler = data.action === "pointerdown" ? globalThis.__miniPlay.pointerDown : globalThis.__miniPlay.pointerUp;
      if (handler) handler(data.x, data.y, data.button);
      const frame = globalThis.__miniPlay.frame();
      const tones = globalThis.__miniAudioDrain ? globalThis.__miniAudioDrain() : [];
      self.postMessage({ action: data.action, width: frame.width, height: frame.height, title: frame.title, pixels: frame.pixels, tones: tones });
      return;
    }
    if (data && data.action === "stop") {
      globalThis.__miniPlay = null;
      return;
    }
    if (data && (data.action === "vm_init" || data.action === "vm_step" || data.action === "vm_continue" || data.action === "vm_reset")) {
      if (data.action === "vm_reset") {
        activeVm = null;
        self.postMessage({ action: "vm_state", ok: true, snapshot: { status: "halted", steps: 0, gas_left: -1, depth: 0, fn_name: "", pc: 0, op_name: "HALT", stack: [], locals: [] }, output: "" });
        return;
      }
      const vmApi = await loadVm();
      if (data.action === "vm_init") {
        const comp = await loadCompiler();
        const vfs = Object.assign(Object.create(null), globalThis.__miniFiles ?? {}, {
          "playground.mini": String(data.source || ""),
        });
        const loaded = comp.modules_load("playground.mini", vfs, {
          read_disk: false,
          libs_root: "libs",
          display_name: "playground.mini",
        });
        const allDiags = Array.isArray(loaded.diagnostics) ? loaded.diagnostics.slice() : [];
        let checkedVal = null;
        if (loaded.ok) {
          const checked = comp.check_program(loaded.program, { warn: false });
          checkedVal = checked.checked;
          if (Array.isArray(checked.diagnostics)) {
            for (const d of checked.diagnostics) allDiags.push(d);
          }
        }
        if (comp.diag_has_errors(allDiags) || !checkedVal) {
          self.postMessage({ action: "vm_state", ok: false, error: comp.diag_format_all(allDiags) });
          return;
        }
        const mirFull = comp.mir_optimize(comp.lower_program(checkedVal, { reference: false }));
        const codeMod = comp.minicode_compile(mirFull);
        globalThis.__miniOutput = "";
        globalThis.__miniRuntimeError = "";
        globalThis.__miniStdin = "";
        const gas = typeof data.gas === "number" ? data.gas : 10000;
        const bpMap = Object.create(null);
        if (Array.isArray(data.breakpoints)) {
          for (const k of data.breakpoints) bpMap[String(k)] = true;
        }
        activeVm = vmApi.minivm_init(codeMod, [], { gas, breakpoints: bpMap, trap_errors: true });
        let snap = vmApi.minivm_snapshot(activeVm);
        if (data.autoStep === true) {
          snap = vmApi.minivm_step(activeVm);
        } else if (data.autoContinue === true) {
          snap = vmApi.minivm_run_budgeted(activeVm, gas, bpMap);
        }
        self.postMessage({ action: "vm_state", ok: true, snapshot: snap, output: globalThis.__miniOutput, stderr: globalThis.__miniRuntimeError });
        return;
      }
      if (!activeVm) {
        self.postMessage({ action: "vm_state", ok: false, error: "No active MiniVM session; click Reset VM first." });
        return;
      }
      const bpMap = Object.create(null);
      if (Array.isArray(data.breakpoints)) {
        for (const k of data.breakpoints) bpMap[String(k)] = true;
      }
      const snap = data.action === "vm_step"
        ? vmApi.minivm_step(activeVm)
        : vmApi.minivm_run_budgeted(activeVm, typeof data.gas === "number" ? data.gas : 10000, bpMap);
      self.postMessage({ action: "vm_state", ok: true, snapshot: snap, output: globalThis.__miniOutput, stderr: globalThis.__miniRuntimeError });
      return;
    }
    if (!data || typeof data.source !== "string") return;
    const compiled = await compileSource(data.source, data.portable === true);
    if (compiled.code === "") {
      self.postMessage({
        ok: false,
        output: "",
        stderr: "",
        diagnostic: compiled.diagnostic,
        diagnostics: compiled.diagnostics,
        code: "",
        program: "",
        reference: "",
        cSource: "",
        mir: "",
        minicode: "",
      });
      return;
    }
    if (data.compileOnly === true) {
      self.postMessage({
        ok: true,
        output: "",
        stderr: "",
        diagnostic: "",
        diagnostics: compiled.diagnostics,
        code: compiled.code,
        program: compiled.program,
        programAst: compiled.programAst,
        reference: compiled.reference,
        cSource: compiled.cSource,
        mir: compiled.mir,
        mirPreOpt: compiled.mirPreOpt,
        minicode: compiled.minicode,
        micoBytes: compiled.micoBytes || [],
      });
      return;
    }
    const result = await runCode(compiled.code, data.stdin, data.args, compiled.play, compiled.still, data.title, compiled.audio);
    self.postMessage({
      ok: result.ok,
      output: result.output,
      stderr: result.stderr,
      diagnostic: result.ok ? "" : result.error,
      diagnostics: compiled.diagnostics,
      code: compiled.code,
      program: compiled.program,
      programAst: compiled.programAst,
      reference: compiled.reference,
      cSource: compiled.cSource,
      mir: compiled.mir,
      mirPreOpt: compiled.mirPreOpt,
      minicode: compiled.minicode,
      micoBytes: compiled.micoBytes || [],
      canvas: result.canvas,
      play: result.play,
      tones: result.tones,
    });
  } catch (error) {
    const detail = error && error.stack ? error.stack : String(error);
    if (globalThis.__miniPlay) {
      self.postMessage({ action: "failure", diagnostic: "Mini Play stopped: " + detail });
      return;
    }
    self.postMessage({ ok: false, output: "", stderr: "", diagnostic: "Worker failure: " + detail, code: "" });
  }
};
