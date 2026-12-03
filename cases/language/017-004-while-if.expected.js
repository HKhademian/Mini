"use strict";
let position;
let output;
function $file_init_0() {
    position = 0;
    output = "";
    while ((position < 3)) {
        if ((position === 1)) {
            output = (output + ";");
        } else {
            output = (output + " ");
        }
        position = (position + 1);
    }
    return 0;
}
function $mini_main() {
    $file_init_0();
}
$mini_main();
