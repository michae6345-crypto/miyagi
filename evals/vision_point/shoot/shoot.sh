#!/bin/bash
# shoot.sh <name> <setup python expr>
cd /tmp/vpe; rm -f $1.*
SETUP="$2" DISPLAY=:99 timeout 90 blender start.blend -p 0 0 1728 1117 --python blender_dump.py -- /tmp/vpe/$1 >/tmp/vpe/$1.log 2>&1 &
for i in $(seq 1 60); do [ -f $1.ready ] && break; sleep 1; done; sleep 1.5
DISPLAY=:99 import -window root $1.png; sleep 5
