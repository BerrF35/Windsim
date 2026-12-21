(function (root) {
    'use strict';

    class ObservabilityManager {
        constructor(runId) {
            this.runId = runId || this.generateRunId();
            this.logs = [];
            this.maxLogs = 500;
            this.dbName = 'WindSimCFD';
            this.storeName = 'sessions';
            this._dbPromise = this._initDB().catch(() => null);
        }

        async _initDB() {
            if (typeof indexedDB === 'undefined') return null;
            return new Promise((resolve, reject) => {
                try {
                    const request = indexedDB.open(this.dbName, 1);
                    request.onupgradeneeded = (e) => {
                        const db = e.target.result;
                        if (!db.objectStoreNames.contains(this.storeName)) {
                            db.createObjectStore(this.storeName);
                        }
                    };
                    request.onsuccess = () => resolve(request.result);
                    request.onerror = () => reject(request.error || new Error('IndexedDB open failed'));
                    request.onblocked = () => reject(new Error('IndexedDB open blocked'));
                } catch (err) {
                    reject(err);
                }
            });
        }

        generateRunId() {
            const rand = Math.random().toString(36).slice(2, 7);
            return 'run_' + Date.now().toString(36) + '_' + rand;
        }

        log(entry) {
            const logEntry = {
                timestamp: Date.now(),
                runId: this.runId,
                ...entry
            };
            this.logs.push(logEntry);
            if (this.logs.length > this.maxLogs) this.logs.shift();

            if (root.CFDEngine && root.CFDEngine.state && root.CFDEngine.state.diagnosticMode) {
                const mode = entry.mode || 'unknown';
                const clamps = Number.isFinite(entry.tauClampCount) ? entry.tauClampCount : 0;
                const re = Number.isFinite(entry.Re_actual) ? entry.Re_actual.toFixed(1) : 'n/a';
                const regime = entry.regime ? entry.regime.classification : 'unknown';
                console.log(`[CFD-LOG] Iter:${entry.iter} Mode:${mode} Regime:${regime} MassDrift:${(entry.drift * 100).toFixed(4)}% TauClamps:${clamps} Re_actual:${re}`);
            }
        }

        /**
         * Persists the entire simulation state (including custom mesh buffers) to IndexedDB,
         * awaiting transaction.oncomplete cleanly.
         */
        async saveSession(engineState, solverOrSnapshot, customMeshData = null) {
            let db = null;
            try {
                db = await this._dbPromise;
            } catch (_err) {
                return false;
            }
            if (!db) return false;

            let solverState = null;
            if (solverOrSnapshot) {
                solverState = typeof solverOrSnapshot.getStateSnapshot === 'function'
                    ? solverOrSnapshot.getStateSnapshot()
                    : solverOrSnapshot;
            }

            const meshData = customMeshData && customMeshData.positions && customMeshData.indices
                ? {
                    name: customMeshData.name || 'Custom Mesh',
                    positions: customMeshData.positions instanceof Float32Array
                        ? customMeshData.positions.slice()
                        : new Float32Array(customMeshData.positions),
                    indices: customMeshData.indices instanceof Int32Array
                        ? customMeshData.indices.slice()
                        : new Int32Array(customMeshData.indices)
                }
                : null;

            const snapshot = {
                runId: this.runId,
                timestamp: Date.now(),
                engine: {
                    solver: { ...engineState.solver },
                    workflow: { ...engineState.workflow },
                    domain: { ...engineState.domain },
                    mesh: {
                        active: engineState.mesh.active,
                        customName: engineState.mesh.customName || '',
                        customData: meshData
                    },
                    results: { ...engineState.results },
                    voxelHash: engineState.voxelHash
                },
                regime: engineState.regime,
                capability: engineState.capability,
                solverState,
                logs: this.logs.slice(-100)
            };

            return new Promise((resolve) => {
                try {
                    const transaction = db.transaction([this.storeName], 'readwrite');
                    const store = transaction.objectStore(this.storeName);
                    store.put(snapshot, 'current_session');

                    transaction.oncomplete = () => {
                        if (root.CFDEngine && root.CFDEngine.state) {
                            root.CFDEngine.state.isSaving = false;
                        }
                        resolve(true);
                    };
                    transaction.onerror = () => {
                        if (root.CFDEngine && root.CFDEngine.state) {
                            root.CFDEngine.state.isSaving = false;
                        }
                        resolve(false);
                    };
                    transaction.onabort = () => {
                        if (root.CFDEngine && root.CFDEngine.state) {
                            root.CFDEngine.state.isSaving = false;
                        }
                        resolve(false);
                    };
                } catch (_err) {
                    if (root.CFDEngine && root.CFDEngine.state) {
                        root.CFDEngine.state.isSaving = false;
                    }
                    resolve(false);
                }
            });
        }

        async loadSession() {
            let db = null;
            try {
                db = await this._dbPromise;
            } catch (_err) {
                return null;
            }
            if (!db) return null;

            return new Promise((resolve) => {
                try {
                    const transaction = db.transaction([this.storeName], 'readonly');
                    const store = transaction.objectStore(this.storeName);
                    const request = store.get('current_session');

                    request.onsuccess = () => {
                        const snapshot = request.result || null;
                        if (snapshot) {
                            this.runId = snapshot.runId || this.runId;
                            this.logs = Array.isArray(snapshot.logs) ? snapshot.logs : [];
                        }
                        resolve(snapshot);
                    };
                    request.onerror = () => resolve(null);
                    transaction.onerror = () => resolve(null);
                    transaction.onabort = () => resolve(null);
                } catch (_err) {
                    resolve(null);
                }
            });
        }

        async clearSession() {
            let db = null;
            try {
                db = await this._dbPromise;
            } catch (_err) {
                return false;
            }
            if (!db) return false;

            return new Promise((resolve) => {
                try {
                    const transaction = db.transaction([this.storeName], 'readwrite');
                    transaction.objectStore(this.storeName).delete('current_session');
                    transaction.oncomplete = () => resolve(true);
                    transaction.onerror = () => resolve(false);
                    transaction.onabort = () => resolve(false);
                } catch (_err) {
                    resolve(false);
                }
            });
        }

        exportLogAsJSON() {
            const data = {
                runId: this.runId,
                exportedAt: new Date().toISOString(),
                logs: this.logs
            };
            const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
            return URL.createObjectURL(blob);
        }
    }

    const api = { ObservabilityManager };
    root.WindSimObservability = api;
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : self));
