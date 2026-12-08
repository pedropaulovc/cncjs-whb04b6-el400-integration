(SETTER PRESS TEST - daily, before the first tool measurement. Changes no offsets. Spindle off)
(Moves Z to machine -12 at the current XY, then Z creeps up at most 5 mm: press the setter plunger within about 25 s)
(The Probe widget must show Toolsetter. ALARM 5 = the setter did not respond: do not measure tools until fixed)
M5
G21 G94 G90 G49
G53 G0 Z-12
G91 G38.2 Z5 F10
G90 G0
