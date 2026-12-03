"use strict";
function list_length(items = 0) {
  return Array.isArray(items) ? items.length : 0;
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
function list_get(items = 0, index = 0) {
  if (!Array.isArray(items) || !Number.isInteger(index)) {
    return 0;
  }
  if (index < 0) {
    index = items.length + index;
  }
  return index >= 0 && index < items.length && index in items ? items[index] : 0;
}
function number_to_text(value = 0) {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    return "";
  }
  return String(value);
}
function io_write_line() {
    const $mini_fn_args = Array.prototype.slice.call(arguments);
    let values = $mini_fn_args;
    let position = 0;
    while ((position < (values).length)) {
        io_write(list_get(values, position));
        position = (position + 1);
    }
    return io_write("\n");
}
function join(left = 0, right = 0) {
    return (left + right);
}
function $file_init_6() {
    io_write_line(number_to_text((join("a")).length));
    return 0;
}
function $mini_main() {
    $file_init_6();
}
$mini_main();
