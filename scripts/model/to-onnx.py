# realesr-animevideov3.pth（SRVGGNetCompact）をONNXへ直す。pickleは、重みを読むのに要る型だけ許す。
import sys, zipfile, pickle, collections, numpy as np, onnx
from onnx import helper as H, numpy_helper as N, TensorProto as T
src, dst = sys.argv[1:]
z = zipfile.ZipFile(src); root = z.namelist()[0].split('/')[0]
class Kind: pass
class U(pickle.Unpickler):
    def find_class(self, m, n):
        if (m, n) == ('collections', 'OrderedDict'): return collections.OrderedDict
        if (m, n) == ('torch._utils', '_rebuild_tensor_v2'): return lambda s, off, size, stride, *a: np.lib.stride_tricks.as_strided(s[off:], size, [k * s.itemsize for k in stride]).copy()
        if m == 'torch' and n in ('FloatStorage', 'HalfStorage'): return {'FloatStorage': '<f4', 'HalfStorage': '<f2'}[n]
        raise pickle.UnpicklingError(f'{m}.{n}')
    def persistent_load(self, pid): return np.frombuffer(z.read(f'{root}/data/{pid[2]}'), pid[1])
d = U(z.open(f'{root}/data.pkl')).load(); d = d.get('params', d); print(len(d), list(d)[:4], list(d)[-1], d[list(d)[-2]].shape)
n = max(int(k.split('.')[1]) for k in d); nodes, init, x = [], [], 'image'
for i in range(n + 1):
    w = d[f'body.{i}.weight'].astype('f4'); y = f'x{i}'
    if w.ndim == 4:
        init += [N.from_array(w, f'w{i}'), N.from_array(d[f'body.{i}.bias'].astype('f4'), f'b{i}')]; nodes.append(H.make_node('Conv', [x, f'w{i}', f'b{i}'], [y], pads=[1] * 4, kernel_shape=[3, 3]))
    else: init.append(N.from_array(w.reshape(-1, 1, 1), f'w{i}')); nodes.append(H.make_node('PRelu', [x, f'w{i}'], [y]))
    x = y
init.append(N.from_array(np.array([1, 1, 4, 4], 'f4'), 'four'))
nodes += [H.make_node('DepthToSpace', [x], ['up'], blocksize=4, mode='CRD'), H.make_node('Resize', ['image', '', 'four'], ['near'], mode='nearest', coordinate_transformation_mode='asymmetric', nearest_mode='floor'), H.make_node('Add', ['up', 'near'], ['large'])]
g = H.make_graph(nodes, 'realesr-animevideov3', [H.make_tensor_value_info('image', T.FLOAT, [1, 3, 'h', 'w'])], [H.make_tensor_value_info('large', T.FLOAT, [1, 3, 'H', 'W'])], init)
m = H.make_model(g, opset_imports=[H.make_opsetid('', 17)], producer_name='tachie-kobo'); m.ir_version = 9; onnx.checker.check_model(m); onnx.save(m, dst)
