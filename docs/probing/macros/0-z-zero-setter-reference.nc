(Z ZERO + SETTER REFERENCE - 3D PROBE ONLY. A cutter does not trigger on the stock and would plunge into it)
(Start with the probe 3-8 mm above the stock top, over the spot to zero)
(Then TAP THE STYLUS within about 25 s: it proves the probe is plugged in before it searches toward the stock)
M5
G21 G94 G90 G49 G54
(Tap gate: Z creeps up, at most 5 mm in about 25 s, until the stylus is tapped. No tap = ALARM 5 and nothing else moves)
G91 G38.2 Z5 F10
G4 P2
(Touch the stock: fast search max 20 mm, back off 2 mm, slow touch)
G38.2 Z-20 F150
G0 Z2
G38.2 Z-5 F30
G90
(Work Z0 = slow trigger height, #5063 in machine coordinates)
G10 L2 P1 Z[#5063]
(Up to the top before any XY move, then measure the same probe on the setter)
G53 G0 Z-5
G53 G0 X-531.006 Y-150.781
G53 G0 Z-85
G91 G38.2 Z-265 F800
G0 Z2
G38.2 Z-5 F30
G90
(Store G59.3 Z = setter height above work Z0, G59.3 X = copy of G54 Z, G59.3 Y = 1 = reference stored)
G10 L2 P9 X[#5223] Y1 Z[#5063 - #5223]
G53 G0 Z-5
$#
