(Z ZERO + SETTER REFERENCE - tool or 3D probe 3-8 mm above the stock top, over the spot to zero)
M5
G90 G54
(Touch the stock: fast search max 10 mm, back off 2 mm, slow touch)
G91 G38.2 Z-10 F150
G0 Z2
G38.2 Z-5 F30
G90
(Work Z0 = slow trigger height, #5063 in machine coordinates)
G10 L2 P1 Z[#5063]
G91 G0 Z5
G90
(Measure the same tool on the setter and store the reference)
G53 G0 Z-160
G53 G0 X-531.006 Y-150.781
G53 G0 Z-250
G91 G38.2 Z-100 F200
G0 Z2
G38.2 Z-5 F30
G90
G10 L2 P9 X[#5223] Z[#5063 - #5223]
G53 G0 Z-160
$#
