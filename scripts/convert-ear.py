"""Turn the Transkun V2 checkpoint into the two files the site loads.

  pip download transkun==2.0.1 --no-deps, unzip it, then
  python convert-ear.py transkun/pretrained/2.0.pt vendor/piano-model [f32|f16]

Needs torch. Weights and code: (c) 2021 Yujia Yan, MIT licence.
Dense weights are stored inputs x outputs and filters height x width x in x out,
the way TensorFlow.js multiplies them.
"""
import hashlib
import json
import os
import sys

import torch

source, out, kind = sys.argv[1], sys.argv[2], (sys.argv[3:] or ['f16'])[0]
state = torch.load(source, map_location='cpu', weights_only=True)['state_dict']
tensors = {}
for name, x in state.items():
    if name.startswith('framewiseFeatureExtractor.'):
        if '.winGen.' in name:
            tensors['window.' + name.rsplit('.', 1)[1]] = x
        continue
    name = name.replace('backbone.', '').replace('scorer.map.0', 'scorer')
    if 'proj_weight' not in name and name.endswith('weight'):
        if x.dim() == 4:
            x = x.permute(2, 3, 1, 0)
        elif name == 'upConv1dSkip.weight':  # in x out x 8 -> in x (8 * out)
            x = x.permute(0, 2, 1).reshape(x.shape[0], -1)
        elif x.dim() == 2:
            x = x.t()
    tensors[name] = x.contiguous().float()

os.makedirs(out, exist_ok=True)
index, blob = [], bytearray()
for name, x in tensors.items():
    index.append({'name': name, 'shape': list(x.shape), 'at': len(blob)})
    blob += (x.half() if kind == 'f16' else x).numpy().tobytes()
    blob += b'\0' * (-len(blob) % 4)
PART = 20 * 1024 * 1024  # Cloudflare takes no file above 25 MB
files = []
for at in range(0, len(blob), PART):
    files.append(f'weights-{at // PART + 1}.bin')
    with open(os.path.join(out, files[-1]), 'wb') as f:
        f.write(blob[at:at + PART])
with open(os.path.join(out, 'weights.json'), 'w') as f:
    # version: a new model gets a new address, so no browser mixes old and new
    json.dump({'type': kind, 'bytes': len(blob), 'version': hashlib.sha256(blob).hexdigest()[:12], 'files': files, 'weights': index}, f)
print(len(index), 'tensors', len(blob) / 1e6, 'MB')
