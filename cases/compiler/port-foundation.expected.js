"use strict";
function $mini_bool(v) { if (typeof v !== "boolean") throw new Error("condition must be boolean"); return v; }
let args;
let state;
let position;
let scope;
let inner;
let program;
function list_length(items = 0) {
  return Array.isArray(items) ? items.length : 0;
}
function io_write_error(...values) {
  function compareText(left, right) {
    let a = 0, b = 0;
    while (a < left.length && b < right.length) {
      const x = left.codePointAt(a), y = right.codePointAt(b);
      if (x !== y) {
        return x < y ? -1 : 1;
      }
      a += x > 65535 ? 2 : 1;
      b += y > 65535 ? 2 : 1;
    }
    return a < left.length ? 1 : b < right.length ? -1 : 0;
  }
  function encode(value, depth, seen) {
    if (depth > 128) throw 0;
    if (typeof value === "string") return JSON.stringify(value);
    if (typeof value === "number") return Number.isSafeInteger(value) ? String(value) : "null";
    if (typeof value === "boolean") return value ? "true" : "false";
    if (value === null || value === undefined) return "null";
    if (typeof value !== "object" || seen.has(value)) throw 0;
    seen.add(value);
    let output;
    if (Array.isArray(value)) {
      const parts = [];
      for (let i = 0; i < value.length; i++) {
        parts.push(i in value ? encode(value[i], depth + 1, seen) : "null");
      }
      output = "[" + parts.join(",") + "]";
    } else {
      const parts = [];
      const keys = Object.keys(value).sort(compareText);
      for (const key of keys) {
        parts.push(JSON.stringify(key) + ":" + encode(value[key], depth + 1, seen));
      }
      output = "{" + parts.join(",") + "}";
    }
    seen.delete(value);
    return output;
  }
  function display(value) {
    if (typeof value === "string") {
      return value;
    }
    if (typeof value === "number") {
      return Number.isSafeInteger(value) ? String(value) : "";
    }
    if (typeof value === "boolean") {
      return value ? "true" : "false";
    }
    if (Array.isArray(value) || (value !== null && typeof value === "object")) {
      try {
        return encode(value, 0, new Set());
      } catch {
        return "";
      }
    }
    return "0";
  }
  let text = "";
  for (const value of values) {
    text += display(value);
  }
  process.getBuiltinModule("node:fs").writeSync(2, Buffer.from(text, "utf8"));
  return 0;
}
function process_exit(status = 0) {
  process.exit(status);
  return 0;
}
function map_new() {
  return Object.create(null);
}
function map_set(items = 0, key = 0, value = 0) {
  if (items !== null && typeof items === "object" && !Array.isArray(items) &&
      typeof key === "string") {
    items[key] = value;
  }
  return 0;
}
function list_new() {
  return [];
}
function map_get(items = 0, key = 0) {
  if (items === null || typeof items !== "object" || Array.isArray(items)) {
    return 0;
  }
  return Object.prototype.hasOwnProperty.call(items, key) ? items[key] : 0;
}
function list_set(items = 0, index = 0, value = 0) {
  if (!Array.isArray(items) || !Number.isInteger(index)) {
    return 0;
  }
  if (index < 0) {
    index = items.length + index;
  }
  if (index >= 0) {
    items[index] = value;
  }
  return 0;
}
function list_get(items = 0, index = 0) {
  if (!Array.isArray(items) || !Number.isInteger(index)) {
    return 0;
  }
  if (index < 0) {
    index = items.length + index;
  }
  return index >= 0 && index < items.length && index in items ? items[index] : 0;
}
function io_write(...values) {
  function compareText(left, right) {
    let a = 0, b = 0;
    while (a < left.length && b < right.length) {
      const x = left.codePointAt(a), y = right.codePointAt(b);
      if (x !== y) {
        return x < y ? -1 : 1;
      }
      a += x > 65535 ? 2 : 1;
      b += y > 65535 ? 2 : 1;
    }
    return a < left.length ? 1 : b < right.length ? -1 : 0;
  }
  function encode(value, depth, seen) {
    if (depth > 128) throw 0;
    if (typeof value === "string") return JSON.stringify(value);
    if (typeof value === "number") return Number.isSafeInteger(value) ? String(value) : "null";
    if (typeof value === "boolean") return value ? "true" : "false";
    if (value === null || value === undefined) return "null";
    if (typeof value !== "object" || seen.has(value)) throw 0;
    seen.add(value);
    let output;
    if (Array.isArray(value)) {
      const parts = [];
      for (let i = 0; i < value.length; i++) {
        parts.push(i in value ? encode(value[i], depth + 1, seen) : "null");
      }
      output = "[" + parts.join(",") + "]";
    } else {
      const parts = [];
      const keys = Object.keys(value).sort(compareText);
      for (const key of keys) {
        parts.push(JSON.stringify(key) + ":" + encode(value[key], depth + 1, seen));
      }
      output = "{" + parts.join(",") + "}";
    }
    seen.delete(value);
    return output;
  }
  function display(value) {
    if (typeof value === "string") {
      return value;
    }
    if (typeof value === "number") {
      return Number.isSafeInteger(value) ? String(value) : "";
    }
    if (typeof value === "boolean") {
      return value ? "true" : "false";
    }
    if (Array.isArray(value) || (value !== null && typeof value === "object")) {
      try {
        return encode(value, 0, new Set());
      } catch {
        return "";
      }
    }
    return "0";
  }
  let text = "";
  for (const value of values) {
    text += display(value);
  }
  process.getBuiltinModule("node:fs").writeSync(1, Buffer.from(text, "utf8"));
  return 0;
}
function map_keys(items = 0) {
  if (items === null || typeof items !== "object" || Array.isArray(items)) {
    return [];
  }
  return Object.keys(items);
}
function map_has(items = 0, key = 0) {
  return items !== null && typeof items === "object" && !Array.isArray(items) &&
      typeof key === "string" && Object.prototype.hasOwnProperty.call(items, key);
}
let $mini_tc_s = "", $mini_tc_v = true;
const $mini_tc = new Map();
function $mini_text(s) {
  if (s === $mini_tc_s) return $mini_tc_v;
  const len = s.length;
  if (len < 32) {
    for (let i = 0; i < len; i++) {
      if ((s.charCodeAt(i) & 0xF800) === 0xD800) return Array.from(s);
    }
    return true;
  }
  let v = $mini_tc.get(s);
  if (v === undefined) {
    v = /[\uD800-\uDFFF]/.test(s) ? Array.from(s) : true;
    if ($mini_tc.size >= 64) $mini_tc.clear();
    $mini_tc.set(s, v);
  }
  $mini_tc_s = s;
  $mini_tc_v = v;
  return v;
}
function text_get(source = 0, index = 0) {
  if (typeof source !== "string" || !Number.isInteger(index) || index < 0) {
    return "";
  }
  if (source.length === 1) {
    return index === 0 ? source : "";
  }
  const info = $mini_text(source);
  if (info === true) {
    return index < source.length ? source[index] : "";
  }
  return info[index] ?? "";
}
function text_length(source = 0) {
  if (typeof source !== "string") {
    return 0;
  }
  if (source.length <= 1) {
    return source.length;
  }
  const info = $mini_text(source);
  return info === true ? source.length : info.length;
}
function file_write(path = 0, text = 0) {
  process.getBuiltinModule("node:fs").writeFileSync(path, text, "utf8");
  return 0;
}
function io_write_line() {
    const $mini_fn_args = Array.prototype.slice.call(arguments);
    let values = $mini_fn_args;
    let position$1 = 0;
    while ((position$1 < (values).length)) {
        io_write(list_get(values, position$1));
        position$1 = (position$1 + 1);
    }
    return io_write("\n");
}
function times_ten(value = 0) {
    let twice = (value + value);
    let four = (twice + twice);
    let eight = (four + four);
    return (eight + twice);
}
function decimal(value = 0) {
    let remaining = value;
    let sign = "";
    if ((remaining < 0)) {
        sign = "-";
        remaining = (0 - remaining);
    }
    if ((remaining === 0)) {
        return "0";
    }
    let powers = list_new();
    let power = 1;
    while ((power <= remaining)) {
        list_set(powers, (powers).length, power);
        power = times_ten(power);
    }
    let output = sign;
    let position$6 = ((powers).length - 1);
    while ((position$6 >= 0)) {
        power = list_get(powers, position$6);
        let digit = 0;
        while ((remaining >= power)) {
            remaining = (remaining - power);
            digit = (digit + 1);
        }
        output = (output + text_get("0123456789", digit));
        position$6 = (position$6 - 1);
    }
    return output;
}
function slice(source = 0, start = 0, limit = 0) {
    let position$3 = start;
    let output = "";
    for (;;) {
        let $sc5$5 = false;
        if ((position$3 < limit)) {
            $sc5$5 = (position$3 < text_length(source));
        }
        if (!($sc5$5)) break;
        output = (output + text_get(source, position$3));
        position$3 = (position$3 + 1);
    }
    return output;
}
function contains(choices = 0, value = 0) {
    let position$2 = 0;
    while ((position$2 < text_length(choices))) {
        if ((text_get(choices, position$2) === value)) {
            return true;
        }
        position$2 = (position$2 + 1);
    }
    return false;
}
function quote_char(character = 0) {
    let $sc1$1 = true;
    if ((character === "\"")) {
    } else {
        $sc1$1 = (character === "\\");
    }
    if ($sc1$1) {
        return ("\\" + character);
    }
    if ((character === "\n")) {
        return "\\n";
    }
    if ((character === "\r")) {
        return "\\r";
    }
    if ((character === "\t")) {
        return "\\t";
    }
    return character;
}
function quoted(source = 0) {
    let output = "\"";
    let position$2 = 0;
    while ((position$2 < text_length(source))) {
        output = (output + quote_char(text_get(source, position$2)));
        position$2 = (position$2 + 1);
    }
    return (output + "\"");
}
function copy_scope(scope$0 = 0) {
    let result = map_new();
    let keys = map_keys(scope$0);
    let position$3 = 0;
    while ((position$3 < (keys).length)) {
        let key = list_get(keys, position$3);
        map_set(result, key, map_get(scope$0, key));
        position$3 = (position$3 + 1);
    }
    return result;
}
function even(value = 0) {
    if ((value === 0)) {
        return true;
    }
    return odd((value - 1));
}
function odd(value = 0) {
    if ((value === 0)) {
        return false;
    }
    return even((value - 1));
}
function descend(state$0 = 0, depth = 0) {
    let saved = depth;
    if ((depth > 0)) {
        descend(state$0, (depth - 1));
    }
    let visits = map_get(state$0, "visits");
    list_set(visits, (visits).length, saved);
    map_set(state$0, "count", (map_get(state$0, "count") + 1));
    return 0;
}
function $file_init_9() {
    args = process.argv.slice(2);
    if (((args).length !== 1)) {
        io_write_error("expected an output path\n");
        process_exit(1);
    }
    state = map_new();
    map_set(state, "visits", list_new());
    map_set(state, "count", 0);
    descend(state, 3);
    position = 0;
    while ((position < 4)) {
        if ((list_get(map_get(state, "visits"), position) !== position)) {
            process_exit(1);
        }
        position = (position + 1);
    }
    let $sc0$0 = true;
    if ((map_get(state, "count") !== 4)) {
    } else {
        $sc0$0 = (!$mini_bool(even(6)));
    }
    let $sc1$1 = true;
    if ($sc0$0) {
    } else {
        $sc1$1 = (!$mini_bool(odd(5)));
    }
    if ($sc1$1) {
        process_exit(1);
    }
    io_write_line("recursion and state");
    scope = map_new();
    map_set(scope, "name", "text");
    inner = copy_scope(scope);
    map_set(inner, "name", "number");
    map_set(inner, "local", "text");
    let $sc2$2 = true;
    if ((map_get(scope, "name") !== "text")) {
    } else {
        $sc2$2 = $mini_bool(map_has(scope, "local"));
    }
    if ($sc2$2) {
        process_exit(1);
    }
    io_write_line("scope copy");
    let $t3$3 = (decimal(0) + ",");
    let $t4$4 = (($t3$3 + decimal((-1234))) + ",");
    io_write_line(($t4$4 + decimal(100000)));
    io_write((quoted("a\"\\\n\r\t") + "\n"));
    let $sc5$5 = true;
    if ((slice("compiler.mini", 0, 8) !== "compiler")) {
    } else {
        $sc5$5 = (!contains("abc", "b"));
    }
    let $sc6$6 = true;
    if ($sc5$5) {
    } else {
        $sc6$6 = contains("abc", "#");
    }
    if ($sc6$6) {
        process_exit(1);
    }
    io_write_line("text helpers");
    program = (("\"use strict\";\nimport { writeSync } from \"node:fs\";\nwriteSync(1, " + quoted("port probe")) + ");\n");
    file_write(list_get(args, 0), program);
    io_write_line("emitted");
    return 0;
}
function $mini_main() {
    $file_init_9();
}
$mini_main();
