import * as THREE from '../vendor/three/three.module.js';

/**
 * Lightweight, 100% offline BufferGeometry merger & static-group batching utility.
 * Preserves 100% visual fidelity: groups strictly by (material.uuid, castShadow, receiveShadow, renderOrder)
 * and never mutates or disposes shared source geometries.
 */

/**
 * Merge an array of BufferGeometries into a single BufferGeometry.
 * Handles mixed indexed / non-indexed inputs and missing normal/uv attributes gracefully.
 * @param {THREE.BufferGeometry[]} geometries
 * @returns {THREE.BufferGeometry|null}
 */
export function mergeBufferGeometries(geometries) {
    if (!geometries || geometries.length === 0) return null;
    if (geometries.length === 1) return geometries[0].clone();

    // Check if all geometries are indexed and have compatible attributes
    let allIndexed = true;
    let hasUV = false;
    let hasColor = false;
    let allHaveColor = true;
    let colorItemSize = 3;

    const prepared = [];
    for (let i = 0; i < geometries.length; i++) {
        const src = geometries[i];
        if (!src || !src.attributes || !src.attributes.position) continue;
        if (src.attributes.position.count === 0) continue;
        if (!src.index) allIndexed = false;
        if (src.attributes.uv) hasUV = true;
        if (src.attributes.color) {
            hasColor = true;
            colorItemSize = src.attributes.color.itemSize || 3;
        } else {
            allHaveColor = false;
        }
        prepared.push(src);
    }

    if (prepared.length === 0) return null;
    if (prepared.length === 1) return prepared[0].clone();

    // Convert mixed indexed/non-indexed to non-indexed for safe merging
    const working = [];
    let totalVerts = 0;
    let totalIndices = 0;

    for (let i = 0; i < prepared.length; i++) {
        let g = prepared[i];
        if (!allIndexed && g.index) {
            g = g.toNonIndexed();
        }
        if (!g.attributes.normal) {
            g = g === prepared[i] ? g.clone() : g;
            g.computeVertexNormals();
        }
        const vCount = g.attributes.position.count;
        totalVerts += vCount;
        if (allIndexed && g.index) {
            totalIndices += g.index.count;
        }
        working.push(g);
    }

    const positions = new Float32Array(totalVerts * 3);
    const normals = new Float32Array(totalVerts * 3);
    const uvs = hasUV ? new Float32Array(totalVerts * 2) : null;
    const colors = (hasColor && allHaveColor) ? new Float32Array(totalVerts * colorItemSize) : null;
    const indices = allIndexed
        ? (totalVerts > 65535 ? new Uint32Array(totalIndices) : new Uint16Array(totalIndices))
        : null;

    let vOffset = 0;
    let iOffset = 0;

    for (let i = 0; i < working.length; i++) {
        const g = working[i];
        const posAttr = g.attributes.position;
        const normAttr = g.attributes.normal;
        const uvAttr = g.attributes.uv;
        const colAttr = g.attributes.color;
        const count = posAttr.count;

        for (let v = 0; v < count; v++) {
            const p3 = (vOffset + v) * 3;
            positions[p3] = posAttr.getX(v);
            positions[p3 + 1] = posAttr.getY(v);
            positions[p3 + 2] = posAttr.getZ(v);

            normals[p3] = normAttr.getX(v);
            normals[p3 + 1] = normAttr.getY(v);
            normals[p3 + 2] = normAttr.getZ(v);

            if (uvs) {
                const p2 = (vOffset + v) * 2;
                if (uvAttr) {
                    uvs[p2] = uvAttr.getX(v);
                    uvs[p2 + 1] = uvAttr.getY(v);
                }
            }
            if (colors && colAttr) {
                const pc = (vOffset + v) * colorItemSize;
                colors[pc] = colAttr.getX(v);
                colors[pc + 1] = colAttr.getY(v);
                colors[pc + 2] = colAttr.getZ(v);
                if (colorItemSize === 4) {
                    colors[pc + 3] = colAttr.getW(v);
                }
            }
        }

        if (indices && g.index) {
            const idxAttr = g.index;
            const iCount = idxAttr.count;
            for (let k = 0; k < iCount; k++) {
                indices[iOffset + k] = idxAttr.getX(k) + vOffset;
            }
            iOffset += iCount;
        }

        // Clean up temporary non-indexed / normal-computed clones
        if (g !== prepared[i]) {
            g.dispose();
        }
        vOffset += count;
    }

    const merged = new THREE.BufferGeometry();
    merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    if (uvs) merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    if (colors) merged.setAttribute('color', new THREE.BufferAttribute(colors, colorItemSize));
    if (indices) merged.setIndex(new THREE.BufferAttribute(indices, 1));

    merged.computeBoundingBox();
    merged.computeBoundingSphere();
    return merged;
}

/**
 * Merges static leaf THREE.Mesh descendants inside `rootGroup` by
 * (material.uuid, castShadow, receiveShadow, renderOrder).
 *
 * Options:
 *  - exclude: Set<THREE.Object3D> | Array<THREE.Object3D> (objects and their subtrees to leave untouched)
 *  - recursive: boolean (default false — only direct static leaf Mesh children; if true, walks static child Groups)
 *  - minGroupSize: number (default 2 — only merges buckets with >= minGroupSize meshes)
 *
 * @param {THREE.Object3D} rootGroup
 * @param {{ exclude?: Set<THREE.Object3D>|THREE.Object3D[], recursive?: boolean, minGroupSize?: number }} [opts]
 * @returns {{ mergedMeshes: number, drawCallsSaved: number }}
 */
export function mergeStaticMeshesInGroup(rootGroup, opts = {}) {
    if (!rootGroup) return { mergedMeshes: 0, drawCallsSaved: 0 };

    const excludeSet = opts.exclude instanceof Set
        ? opts.exclude
        : new Set(Array.isArray(opts.exclude) ? opts.exclude : []);
    const recursive = !!opts.recursive;
    const minGroupSize = opts.minGroupSize || 2;

    rootGroup.updateMatrixWorld(true);
    const invRoot = new THREE.Matrix4().copy(rootGroup.matrixWorld).invert();
    const relMat = new THREE.Matrix4();

    /** @type {Map<string, { material: THREE.Material, castShadow: boolean, receiveShadow: boolean, renderOrder: number, meshes: THREE.Mesh[] }>} */
    const buckets = new Map();

    const collect = (parent) => {
        const children = parent.children;
        for (let i = 0; i < children.length; i++) {
            const child = children[i];
            if (!child || excludeSet.has(child)) continue;
            if (child.userData && child.userData.noMerge) continue;

            if (child.isMesh && !child.isSkinnedMesh && !child.isInstancedMesh) {
                // Only merge pure static leaf meshes with a single material
                if (child.children.length > 0) continue;
                if (!child.visible) continue;
                if (!child.geometry || !child.material || Array.isArray(child.material)) continue;

                const key = `${child.material.uuid}|${child.castShadow ? 1 : 0}|${child.receiveShadow ? 1 : 0}|${child.renderOrder || 0}`;
                let bucket = buckets.get(key);
                if (!bucket) {
                    bucket = {
                        material: child.material,
                        castShadow: !!child.castShadow,
                        receiveShadow: !!child.receiveShadow,
                        renderOrder: child.renderOrder || 0,
                        meshes: [],
                    };
                    buckets.set(key, bucket);
                }
                bucket.meshes.push(child);
            } else if (recursive && child.isGroup && !child.isBone) {
                collect(child);
            }
        }
    };

    collect(rootGroup);

    let mergedMeshes = 0;
    let drawCallsSaved = 0;

    for (const bucket of buckets.values()) {
        if (bucket.meshes.length < minGroupSize) continue;

        const transformedGeos = [];
        for (let i = 0; i < bucket.meshes.length; i++) {
            const m = bucket.meshes[i];
            relMat.multiplyMatrices(invRoot, m.matrixWorld);
            const g = m.geometry.clone();
            g.applyMatrix4(relMat);
            // If determinant < 0 (mirrored scale), flip winding order so normals/FrontSide stay identical
            if (relMat.determinant() < 0) {
                if (g.index) {
                    const arr = g.index.array;
                    for (let k = 0; k < arr.length; k += 3) {
                        const tmp = arr[k + 1];
                        arr[k + 1] = arr[k + 2];
                        arr[k + 2] = tmp;
                    }
                    g.index.needsUpdate = true;
                } else {
                    const pos = g.attributes.position;
                    for (let k = 0; k < pos.count; k += 3) {
                        for (const attrName in g.attributes) {
                            const attr = g.attributes[attrName];
                            const sz = attr.itemSize;
                            for (let c = 0; c < sz; c++) {
                                const i1 = (k + 1) * sz + c;
                                const i2 = (k + 2) * sz + c;
                                const tmp = attr.array[i1];
                                attr.array[i1] = attr.array[i2];
                                attr.array[i2] = tmp;
                            }
                        }
                    }
                }
                if (g.attributes.normal) {
                    const n = g.attributes.normal;
                    for (let k = 0; k < n.count; k++) {
                        n.setXYZ(k, -n.getX(k), -n.getY(k), -n.getZ(k));
                    }
                    n.needsUpdate = true;
                }
            }
            transformedGeos.push(g);
        }

        const mergedGeo = mergeBufferGeometries(transformedGeos);
        for (let i = 0; i < transformedGeos.length; i++) {
            transformedGeos[i].dispose();
        }
        if (!mergedGeo) continue;

        const mergedMesh = new THREE.Mesh(mergedGeo, bucket.material);
        mergedMesh.castShadow = bucket.castShadow;
        mergedMesh.receiveShadow = bucket.receiveShadow;
        mergedMesh.renderOrder = bucket.renderOrder;
        mergedMesh.name = `merged_${bucket.material.name || 'static'}`;
        rootGroup.add(mergedMesh);

        for (let i = 0; i < bucket.meshes.length; i++) {
            const m = bucket.meshes[i];
            if (m.parent) m.parent.remove(m);
        }

        mergedMeshes += 1;
        drawCallsSaved += bucket.meshes.length - 1;
    }

    return { mergedMeshes, drawCallsSaved };
}
