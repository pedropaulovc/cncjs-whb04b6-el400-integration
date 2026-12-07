(PROBE STATUS - no motion. Also restores G21 G94 G90 G49. Read the console:)
(/probe pins must be gpio.5:low:pu and gpio.21:pu)
(G54 Z = work zero. G59.3 Z = setter reference, not 0. G59.3 X must equal G54 Z. TLO must be 0)
G21 G94 G90 G49
$/probe
$#
