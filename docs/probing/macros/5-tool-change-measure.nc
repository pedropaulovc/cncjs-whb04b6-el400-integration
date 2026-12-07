(TOOL CHANGE 2 - measure the new tool and move work Z0 to match)
(Interlock: if work Z0 was changed since the last Setter reference or tool change,)
(stop with ALARM 5 here instead of setting a wrong Z0. Fix: run Setter reference)
o100 if [#5381 NE #5223]
G91 G38.2 Z0.1 F10
o100 endif
M5
G90 G54
G53 G0 Z-160
G53 G0 X-531.006 Y-150.781
G53 G0 Z-250
(Fast search down, back off 2 mm, slow touch)
G91 G38.2 Z-100 F200
G0 Z2
G38.2 Z-5 F30
G90
(New G54 Z = trigger height minus setter reference; refresh the interlock copy)
G10 L2 P1 Z[#5063 - #5383]
G10 L2 P9 X[#5223]
G53 G0 Z-160
$#
