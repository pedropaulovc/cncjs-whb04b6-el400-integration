(TOOL CHANGE 2 - measure the new tool and move work Z0 to match)
M5
G21 G94 G90 G49 G54
G53 G0 Z-5
(Interlock: stop with ALARM 5 instead of setting a wrong Z0 when work Z0 was changed)
(since the last Setter reference or tool change, or no reference was ever stored)
o100 if [[#5381 NE #5223] OR [#5382 NE 1]]
G91 G38.2 Z0.1 F10
o100 endif
G90
G53 G0 X-531.006 Y-150.781
G53 G0 Z-85
(Search down from the change height, back off 2 mm, slow touch)
G91 G38.2 Z-265 F800
G0 Z2
G38.2 Z-5 F30
G90
(Length difference = new G54 Z minus old G54 Z, worked out before any offset is written)
#<_probe_tool_delta>=[#5063 - #5383 - #5223]
(New G54 Z = trigger height minus setter reference, written first: if the macro stops after it)
(G54 Z no longer equals the interlock copy, so the interlock refuses a rerun that would move G55-G59 twice)
G10 L2 P1 Z[#5063 - #5383]
(G55-G59 Z move by the same difference, so their Z0 stays right for the new tool)
G10 L2 P2 Z[#5243 + #<_probe_tool_delta>]
G10 L2 P3 Z[#5263 + #<_probe_tool_delta>]
G10 L2 P4 Z[#5283 + #<_probe_tool_delta>]
G10 L2 P5 Z[#5303 + #<_probe_tool_delta>]
G10 L2 P6 Z[#5323 + #<_probe_tool_delta>]
(Refresh the interlock copy)
G10 L2 P9 X[#5223]
G53 G0 Z-5
$#
