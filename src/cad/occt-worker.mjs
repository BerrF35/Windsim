/**
 * WindSim v3.0 — Lazy-Loaded Open CASCADE (occt-import-js) WebAssembly CAD Worker
 *
 * Tessellates real industrial B-Rep CAD files (.stp, .step, .igs, .iges, .brep)
 * directly in the browser without any cloud upload or backend server.
 */

let occtPromise = null;

async function getOcct(baseUrl) {
  if (occtPromise) return occtPromise;
  occtPromise = (async () => {
    const cleanBase = String(baseUrl || '../assets/occt/').replace(/\/?$/, '/');
    const cdnBase = 'https://cdn.jsdelivr.net/npm/occt-import-js@0.0.23/dist/';

    let activeBase = cleanBase;
    let resp = await fetch(cleanBase + 'occt-import-js.js').catch(() => null);
    if (!resp || !resp.ok) {
      activeBase = cdnBase;
      resp = await fetch(cdnBase + 'occt-import-js.js');
    }
    if (!resp.ok) throw new Error(`Failed to fetch OCCT runtime (${resp.status})`);
    const code = await resp.text();
    const factory = new Function(`${code}\nreturn typeof occtimportjs !== 'undefined' ? occtimportjs : null;`)();
    if (typeof factory !== 'function') {
      throw new Error('occt-import-js factory not found');
    }
    const wasmUrl = activeBase + 'occt-import-js.wasm';
    return factory({
      locateFile: (file) => (file.endsWith('.wasm') ? wasmUrl : activeBase + file)
    });
  })();
  return occtPromise;
}

self.onmessage = async (event) => {
  const { id, ext, buffer, occtBaseUrl, linearDeflection } = event.data || {};
  try {
    const occt = await getOcct(occtBaseUrl);
    const fileBytes = new Uint8Array(buffer);
    const params = {
      linearUnit: 'meter',
      linearDeflectionType: 'bounding_box_ratio',
      linearDeflection: linearDeflection || 0.0025,
      angularDeflection: 0.35
    };

    let result;
    const lower = String(ext || '').toLowerCase();
    if (lower === 'step' || lower === 'stp') {
      result = occt.ReadStepFile(fileBytes, params);
    } else if (lower === 'iges' || lower === 'igs') {
      result = occt.ReadIgesFile(fileBytes, params);
    } else if (lower === 'brep' || lower === 'brp') {
      result = occt.ReadBrepFile(fileBytes, params);
    } else {
      throw new Error(`Unsupported B-Rep CAD format: .${lower}`);
    }

    if (!result || !result.success || !Array.isArray(result.meshes) || result.meshes.length === 0) {
      throw new Error('CAD file contained no tessellatable solid or surface bodies.');
    }

    // Merge all B-Rep bodies into unified indexed buffers + retain part metadata
    let totalVerts = 0;
    let totalIndices = 0;
    const parts = [];
    for (const m of result.meshes) {
      const pos = m.attributes?.position?.array;
      const idx = m.index?.array;
      if (!pos || pos.length < 9) continue;
      const vCount = pos.length / 3;
      const iCount = idx ? idx.length : vCount;
      parts.push({ name: m.name || `Body_${parts.length + 1}`, vertexOffset: totalVerts, vertexCount: vCount });
      totalVerts += vCount;
      totalIndices += iCount;
    }

    if (totalVerts < 3 || totalIndices < 3) {
      throw new Error('CAD tessellation produced an empty mesh.');
    }

    const positions = new Float32Array(totalVerts * 3);
    const normals = new Float32Array(totalVerts * 3);
    const indices = new Uint32Array(totalIndices);

    let vOff = 0;
    let iOff = 0;
    for (const m of result.meshes) {
      const pos = m.attributes?.position?.array;
      const nrm = m.attributes?.normal?.array;
      const idx = m.index?.array;
      if (!pos || pos.length < 9) continue;
      const vCount = pos.length / 3;
      positions.set(pos, vOff * 3);
      if (nrm && nrm.length === pos.length) {
        normals.set(nrm, vOff * 3);
      }
      if (idx) {
        for (let k = 0; k < idx.length; k++) {
          indices[iOff + k] = idx[k] + vOff;
        }
        iOff += idx.length;
      } else {
        for (let k = 0; k < vCount; k++) {
          indices[iOff + k] = vOff + k;
        }
        iOff += vCount;
      }
      vOff += vCount;
    }

    self.postMessage(
      { id, ok: true, positions, normals, indices, parts },
      [positions.buffer, normals.buffer, indices.buffer]
    );
  } catch (err) {
    self.postMessage({ id, ok: false, error: err && err.message ? err.message : String(err) });
  }
};
