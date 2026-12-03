"use strict";
let output;
function join(left = 0, right = 0) {
    return (left + right);
}
function twice(value = 0) {
    return join(value, value);
}
function $file_init_0() {
    output = twice("mini");
    return 0;
}
function $mini_main() {
    $file_init_0();
}
$mini_main();
