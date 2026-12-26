#!/bin/sh
# Builds the model and audits it in one pose. Usage: check.sh <work folder> <rotor deg> <pitch deg> <yaw deg> [keep]   (keep: use the model already built)
B=$(ls -d tools/blender/*/blender.exe); [ -n "$5" ] || "$B" --background --factory-startup --python tools/blender_src/machine.py -- src/data/machine.json "$1/raw.glb" 2>&1 | grep -i "error\|Traceback\|line \|TRIANGLES"
node --experimental-strip-types tools/audit_pose.ts $2 $3 $4 2>/dev/null > "$1/pose_$2_$3_$4.json"
"$B" --background --factory-startup --python tools/blender_src/audit.py -- "$1/raw.glb" src/data/machine.json "$1/audit_$2_$3_$4.json" "$1/pose_$2_$3_$4.json" 2>&1 | sed -n '/^bodies/,$p' | grep -v "^Blender\|^$"
