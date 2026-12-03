"use strict";
let row;
let column;
function $file_init_0() {
    row = 0;
    column = 0;
    while ((row < 2)) {
        column = 0;
        while ((column < 3)) {
            column = (column + 1);
        }
        row = (row + 1);
    }
    return 0;
}
function $mini_main() {
    $file_init_0();
}
$mini_main();
