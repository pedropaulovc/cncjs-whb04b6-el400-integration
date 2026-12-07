(TOOL CHANGE 2 - measure the new tool and move work Z0 to match)
G21 G94 G90 G49 G54
(Interlock: stop with ALARM 5 instead of setting a wrong Z0 when work Z0 was changed)
(since the last Setter reference or tool change, or no reference was ever stored)
o100 if [[#5381 NE #5223] OR [#5383 EQ 0]]
G91 G38.2 Z0.1 F10
o100 endif
M5
G90
G53 G0 Z-5
G53 G0 X-531.006 Y-150.781
G53 G0 Z-85
(Search down from the change height, back off 2 mm, slow touch)
G91 G38.2 Z-265 F800
G0 Z2
G38.2 Z-5 F30
G90
(New G54 Z = trigger height minus setter reference; refresh the interlock copy)
G10 L2 P1 Z[#5063 - #5383]
G10 L2 P9 X[#5223]
G53 G0 Z-5
$#
