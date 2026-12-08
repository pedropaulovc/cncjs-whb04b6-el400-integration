(PROBE STATUS - no motion. Restores G21 G94 G90 G49 and cancels a probe motion mode left by an alarm. Read the console:)
(/probe pins must be gpio.5:low:pu and gpio.21:pu)
(G54 Z = work zero. G59.3: X must equal G54 Z, Y must be 1, Z = setter reference. TLO must be 0)
G21 G94 G90 G49
G0
$/probe
$#
