"""Convert the 1-D datasets of an HDF5 file into the JSON accepted by the lab.
usage: python tools/h5_to_json.py results.h5 [out.json]"""
import json
import sys

import h5py
import numpy as np


def main(src, dst):
    channels, units = {}, {}

    def visit(name, obj):
        if not isinstance(obj, h5py.Dataset) or obj.ndim != 1 or not np.issubdtype(obj.dtype, np.number):
            return
        key = name.split("/")[-1]
        if key in channels:
            key = name.replace("/", ".")
        values = obj[()].astype(float)
        channels[key] = [None if not np.isfinite(v) else float(v) for v in values]
        unit = obj.attrs.get("units", obj.attrs.get("unit", ""))
        units[key] = unit.decode() if isinstance(unit, bytes) else str(unit)

    with h5py.File(src, "r") as f:
        f.visititems(visit)
    if not channels:
        sys.exit("no 1-D numeric datasets found")
    with open(dst, "w", encoding="utf-8") as out:
        json.dump({"channels": channels, "units": units}, out)
    print(f"{len(channels)} channels -> {dst}")


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else sys.argv[1].rsplit(".", 1)[0] + ".json")
