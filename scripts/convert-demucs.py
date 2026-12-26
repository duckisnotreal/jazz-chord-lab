# Make vendor/parts-model from Hybrid Transformer Demucs (Meta, MIT): takes a recording apart into drums, bass, voice and
# the rest. Only what the site needs: one channel in, and out of it the rest, the bass and the voice in one channel.
#   https://dl.fbaipublicfiles.com/demucs/hybrid_transformer/955717e8-8726e21a.th
# Run: python scripts/convert-demucs.py <the file> <folder for the tables>, with the demucs package at hand; then
#   node scripts/pack-parts-model.mjs <that folder>
import json
import os
import sys

import numpy as np
import torch

OUT = [2, 1, 3]  # rest, bass, voice, out of drums, bass, other, vocals


def tables(state):
    """Name -> table as TensorFlow.js wants it: channels last."""
    out = {}
    s = {k: v.float() for k, v in state.items()}
    both = lambda x, dim: x.unflatten(dim, (2, x.shape[dim] // 2)).sum(dim)  # left and right hear the same
    s["encoder.0.conv.weight"] = both(s["encoder.0.conv.weight"], 1)  # re and im of the left, then of the right
    s["tencoder.0.conv.weight"] = both(s["tencoder.0.conv.weight"], 1)
    for branch, n in (("decoder", 4), ("tdecoder", 2)):  # numbers for each source
        for name, dim in (("weight", 1), ("bias", 0)):
            k = f"{branch}.3.conv_tr.{name}"
            x = s[k].unflatten(dim, (4, 2, n // 2)).mean(dim + 1)  # source, re and im
            s[k] = x.index_select(dim, torch.tensor(OUT)).flatten(dim, dim + 1)
    for k, v in s.items():
        if k.endswith("weight") and v.dim() >= 3:
            v = v if v.dim() == 4 else v[:, :, None]  # the time branch is one row
            v = v.permute(2, 3, 1, 0)  # height, width, in, out; or out, in for the way back
        elif k.endswith("in_proj_weight") or (k.endswith("weight") and v.dim() == 2 and "embedding" not in k):
            v = v.T  # x times table
        out[k] = v.contiguous().numpy()
    return out


if __name__ == "__main__":
    state = torch.load(sys.argv[1], map_location="cpu", weights_only=False)["state"]
    os.makedirs(sys.argv[2], exist_ok=True)
    index, at = [], 0
    with open(os.path.join(sys.argv[2], "tables.bin"), "wb") as f:
        for name, x in tables(state).items():
            f.write(x.astype("<f4").tobytes())
            index.append({"name": name, "shape": list(x.shape), "at": at})
            at += x.size
    with open(os.path.join(sys.argv[2], "tables.json"), "w") as f:
        json.dump(index, f)
    print(len(index), "tables,", round(at / 1e6, 1), "M numbers")
