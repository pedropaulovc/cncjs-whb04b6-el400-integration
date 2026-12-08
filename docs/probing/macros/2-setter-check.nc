(SETTER CHECK - 3 slow touches with the current tool. Changes no offsets)
(Compare the three PRB Z values in the console: spread should be 0.01 mm or less)
M5
G21 G94 G90 G49
G53 G0 Z-5
G53 G0 X-531.006 Y-150.781
G53 G0 Z-85
G91 G38.2 Z-265 F800
G0 Z2
G38.2 Z-5 F30
G0 Z2
G38.2 Z-5 F30
G0 Z2
G38.2 Z-5 F30
G90
G53 G0 Z-5
