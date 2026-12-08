(SETTER REFERENCE - run right after setting work Z0, with that same tool still in the spindle)
M5
G21 G94 G90 G49 G54
G53 G0 Z-5
G53 G0 X-531.006 Y-150.781
G53 G0 Z-85
(Search down from the change height, back off 2 mm, slow touch. Firmware latches the trigger height in #5063)
G91 G38.2 Z-265 F800
G0 Z2
G38.2 Z-5 F30
G90
(Store G59.3 Z = setter height above work Z0, G59.3 X = copy of G54 Z, G59.3 Y = 1 = reference stored)
G10 L2 P9 X[#5223] Y1 Z[#5063 - #5223]
G53 G0 Z-5
$#
