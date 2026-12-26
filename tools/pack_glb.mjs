/** Compress the Blender export: weld, quantise, meshopt.  node tools/pack_glb.mjs in.glb out.glb */
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { weld, quantize, meshopt, prune } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';
const [, , src, out] = process.argv;
await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(src);
// quantisation writes its scale into the node that holds the mesh: keep name and axis of each part in a parent
for (const n of doc.getRoot().listNodes()) { const body = doc.createNode().setMesh(n.getMesh()); n.setMesh(null).addChild(body); }
await doc.transform(prune(), weld(), quantize({ quantizePosition: 14, quantizeNormal: 10 }), meshopt({ encoder: MeshoptEncoder, level: 'high' }));
await io.write(out, doc);
