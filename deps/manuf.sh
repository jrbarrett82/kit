#!/bin/sh
# Wireshark's IEEE OUI list (MA-L/M/S) for the MAC lookup tool. Fail-soft: an empty file if it
# is unreachable, and the tool then says the vendor database is missing. Usage: manuf.sh <out dir>
mkdir -p "$1"
curl -fsSL --retry 3 --max-time 60 -o "$1/manuf.txt" https://www.wireshark.org/download/automated/data/manuf \
  && grep -q '^00:00:0C' "$1/manuf.txt" || { echo "manuf download failed; MAC vendors disabled" >&2; : > "$1/manuf.txt"; }
