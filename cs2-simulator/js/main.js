(() => {
    const { dom, state: s, CONSTANTS } = CS2;

    document.oncontextmenu = () => false;

    function showOverlay() {
        dom.buyMenuUI.style.display = 'none';
        dom.editorUI.style.display = 'none';
        dom.overlay.style.display = 'flex';
    }

    async function lockPointer() {
        try {
            const promise = dom.glCanvas.requestPointerLock({ unadjustedMovement: true });
            if (promise) await promise;
        } catch (err) {
            if (err.name === 'NotSupportedError') {
                try {
                    const fallback = dom.glCanvas.requestPointerLock();
                    if (fallback) await fallback;
                } catch (e) {
                    showOverlay();
                }
            } else {
                showOverlay();
            }
        }
    }

    function closeBuyMenu() {
        dom.buyMenuUI.style.display = 'none';
        lockPointer();
    }

    function setModelStatus(text, color) {
        if (!dom.modelStatus) return;
        dom.modelStatus.innerText = text;
        dom.modelStatus.style.color = color;
    }

    CS2.engine.setUiCallbacks({ closeBuyMenu });

    async function init() {
        // 1. 等待外部 Three.js 模組載入完成
        try {
            const libs = await window.CS2_THREE_READY;
            CS2.THREE = libs.THREE;
            CS2.GLTFLoader = libs.GLTFLoader;
            CS2.SkeletonUtils = libs.SkeletonUtils;
            CS2.BufferGeometryUtils = libs.BufferGeometryUtils;
            CS2.RoomEnvironment = libs.RoomEnvironment;
        } catch (err) {
            setModelStatus('❌ Three.js 載入失敗，請確認網路連線', '#ff4444');
            console.error(err);
            return;
        }

        // 2. 初始化 3D 場景並載入內建的 assets/models/ct.glb（若有手動更換則優先使用）
        CS2.scene3d.initScene3D();

        let modelRes = { ok: false };
        const savedGlb = await CS2.db.load('ctModelBuffer');
        if (savedGlb && savedGlb.byteLength > 0) {
            modelRes = await CS2.modelLoader.loadCTModelFromBuffer(savedGlb.slice(0));
            if (modelRes.ok) {
                setModelStatus(`✅ 已載入自訂 CT 模型（${modelRes.proceduralRig ? '17 關節動態骨架 / ' : ''}${modelRes.meshCount} 批次）`, '#00ff88');
            }
        }

        if (!modelRes.ok) {
            modelRes = await CS2.modelLoader.loadCTModel();
            if (modelRes.ok) {
                setModelStatus(`✅ CT SAS 模型載入成功（已自動綁定 17 關節骨架 / ${modelRes.meshCount} 批次）`, '#00ff88');
            } else {
                setModelStatus('⚠️ 無法自動讀取 assets/models/ct.glb（請點右側「更換 .glb」手動載入）', '#ffb833');
            }
        }

        // 手動選擇本機 .glb 並存入 IndexedDB
        const glbInput = document.getElementById('input-ct-glb');
        if (glbInput) {
            glbInput.onchange = async (e) => {
                const file = e.target.files && e.target.files[0];
                if (!file) return;
                setModelStatus('正在解析並最佳化模型...', '#ccc');
                try {
                    const buf = await file.arrayBuffer();
                    const res = await CS2.modelLoader.loadCTModelFromBuffer(buf.slice(0));
                    if (res.ok) {
                        CS2.db.save('ctModelBuffer', buf);
                        CS2.scene3d.rebuildAllEnemies();
                        setModelStatus(`✅ 已載入 ${file.name}（${res.proceduralRig ? '17 關節動態骨架 / ' : ''}${res.meshCount} 批次）`, '#00ff88');
                    } else {
                        setModelStatus('❌ 模型解析失敗，請確認為有效的 .glb 檔案', '#ff4444');
                    }
                } catch (err) {
                    setModelStatus('❌ 讀取模型失敗', '#ff4444');
                    console.error(err);
                }
                e.target.value = '';
            };
        }

        // 3. 載入設定檔
        const savedSettings = await CS2.db.load('settings');
        if (savedSettings) {
            if (savedSettings.sensitivity) s.sensitivity = savedSettings.sensitivity;
            if (savedSettings.enemySpeed !== undefined) s.enemySpeedMultiplier = savedSettings.enemySpeed;
            if (savedSettings.showHitboxes !== undefined) s.showHitboxes = !!savedSettings.showHitboxes;
            if (savedSettings.crosshair) s.crosshair = savedSettings.crosshair;
        }

        document.getElementById('input-sens').value = s.sensitivity;
        document.getElementById('input-enemy-speed').value = s.enemySpeedMultiplier;
        document.getElementById('chk-hitbox').checked = s.showHitboxes;
        document.getElementById('ch-len').value = s.crosshair.len;
        document.getElementById('ch-thick').value = s.crosshair.thick;
        document.getElementById('ch-gap').value = s.crosshair.gap;
        document.getElementById('ch-color').value = s.crosshair.color;
        document.getElementById('ch-dot').checked = s.crosshair.dot;
        document.getElementById('ch-dynamic').checked = s.crosshair.dynamic;
        CS2.scene3d.updateHitboxMaterialVisibility();

        function saveSettings() {
            CS2.db.save('settings', {
                sensitivity: s.sensitivity,
                enemySpeed: s.enemySpeedMultiplier,
                showHitboxes: s.showHitboxes,
                crosshair: s.crosshair
            });
        }

        document.getElementById('input-sens').onchange = (e) => {
            const v = parseFloat(e.target.value);
            if (v > 0) { s.sensitivity = v; saveSettings(); }
        };
        document.getElementById('input-enemy-speed').onchange = (e) => {
            const v = parseFloat(e.target.value);
            if (v >= 0) { s.enemySpeedMultiplier = v; saveSettings(); }
        };
        document.getElementById('chk-hitbox').onchange = (e) => {
            s.showHitboxes = e.target.checked;
            CS2.scene3d.updateHitboxMaterialVisibility();
            saveSettings();
        };
        document.getElementById('ch-len').onchange = (e) => { s.crosshair.len = parseFloat(e.target.value); saveSettings(); };
        document.getElementById('ch-thick').onchange = (e) => { s.crosshair.thick = parseFloat(e.target.value); saveSettings(); };
        document.getElementById('ch-gap').onchange = (e) => { s.crosshair.gap = parseFloat(e.target.value); saveSettings(); };
        document.getElementById('ch-color').onchange = (e) => { s.crosshair.color = e.target.value; saveSettings(); };
        document.getElementById('ch-dot').onchange = (e) => { s.crosshair.dot = e.target.checked; saveSettings(); };
        document.getElementById('ch-dynamic').onchange = (e) => { s.crosshair.dynamic = e.target.checked; saveSettings(); };

        // 4. 載入地圖狀態並建立 3D 場景物件（含舊存檔格式驗證與防呆）
        const savedMap = await CS2.db.load('mapState');
        const rawMapData = savedMap && (savedMap.mapData || savedMap.map);
        const rawW = savedMap ? (savedMap.w !== undefined ? savedMap.w : savedMap.width) : null;
        const rawH = savedMap ? (savedMap.h !== undefined ? savedMap.h : savedMap.height) : null;
        const rawEnemies = (savedMap && Array.isArray(savedMap.enemyData))
            ? savedMap.enemyData
            : ((savedMap && Array.isArray(savedMap.enemies)) ? savedMap.enemies : []);

        const hasValidSavedMap =
            Number.isInteger(rawW) && rawW >= 5 &&
            Number.isInteger(rawH) && rawH >= 5 &&
            Array.isArray(rawMapData) &&
            rawMapData.length === rawH &&
            rawMapData.every(row => Array.isArray(row) && row.length === rawW);

        if (hasValidSavedMap) {
            s.mapWidth = rawW;
            s.mapHeight = rawH;
            s.map = rawMapData;
            s.enemies = rawEnemies
                .filter(e => e && Number.isFinite(e.x) && Number.isFinite(e.y))
                .map(e => CS2.editor.createEnemy(e.x, e.y, e.team === 'ct' ? 'ct' : 't'));
        } else {
            s.mapWidth = 16;
            s.mapHeight = 16;
            s.map = CS2.editor.generateMap(s.mapWidth, s.mapHeight);
            s.map[5][7] = 5;
            s.map[5][8] = 6;
            s.enemies = [
                CS2.editor.createEnemy(7.2, 9.5, 'ct'),
                CS2.editor.createEnemy(3.5, 6.5, 't'),
                CS2.editor.createEnemy(12.5, 12.5, 'ct')
            ];
            if (savedMap) CS2.editor.saveMapState();
        }

        if (s.mapWidth > 7 && !hasValidSavedMap) {
            s.player.x = 7.5; s.player.y = 2.5;
            s.player.prevX = 7.5; s.player.prevY = 2.5;
        }

        document.getElementById('input-w').value = s.mapWidth;
        document.getElementById('input-h').value = s.mapHeight;

        CS2.scene3d.rebuildMap();
        CS2.scene3d.syncEnemies();

        // 5. 綁定選單、編輯器與滑鼠鍵盤事件
        CS2.editor.bindEditorEvents();

        document.getElementById('btn-play').onclick = lockPointer;
        document.getElementById('btn-close-buy').onclick = closeBuyMenu;
        document.querySelectorAll('[data-buy]').forEach(btn => {
            btn.onclick = () => CS2.engine.buyWeapon(btn.dataset.buy);
        });

        dom.glCanvas.addEventListener('mousedown', () => {
            if (!s.isLocked &&
                dom.overlay.style.display === 'none' &&
                dom.buyMenuUI.style.display === 'none' &&
                dom.editorUI.style.display === 'none') {
                lockPointer();
            }
        });

        document.onpointerlockchange = () => {
            s.isLocked = (document.pointerLockElement === dom.glCanvas);
            if (!s.isLocked && dom.buyMenuUI.style.display !== 'flex') dom.overlay.style.display = 'flex';
            else dom.overlay.style.display = 'none';
            dom.editorUI.style.display = 'none';
            dom.hud.style.display = s.isLocked ? 'block' : 'none';
            if (!s.isLocked) s.isMouseDown = false;
        };

        window.onkeydown = (e) => {
            const k = e.key === ' ' ? ' ' : e.key.toLowerCase();
            if (Object.prototype.hasOwnProperty.call(s.keys, k)) s.keys[k] = true;

            if (s.isLocked) {
                if (k === '1' && s.inventory.primary) CS2.engine.switchWeapon(s.inventory.primary);
                if (k === '2' && s.inventory.secondary) CS2.engine.switchWeapon(s.inventory.secondary);
                if (k === '3' && s.inventory.melee) CS2.engine.switchWeapon(s.inventory.melee);
            }

            if (k === 'b') {
                if (s.isLocked) {
                    document.exitPointerLock();
                    dom.buyMenuUI.style.display = 'flex';
                    CS2.engine.updateMoneyDisplay();
                } else if (dom.buyMenuUI.style.display === 'flex') {
                    closeBuyMenu();
                }
            }
        };

        window.onkeyup = (e) => {
            const k = e.key === ' ' ? ' ' : e.key.toLowerCase();
            if (Object.prototype.hasOwnProperty.call(s.keys, k)) s.keys[k] = false;
        };

        // 真實 1:1 CS2 球面靈敏度（X/Y 軸皆採用 0.022 度/dot + 開鏡焦距縮放）
        document.onmousemove = (e) => {
            if (s.isLocked) {
                const zoomRatio = 1 / CS2.scene3d.getZoomScale();
                const radPerDot = s.sensitivity * 0.022 * (Math.PI / 180) * zoomRatio;
                s.player.dir += e.movementX * radPerDot;
                s.player.pitch -= e.movementY * radPerDot;
                s.player.pitch = Math.max(-Math.PI / 2 + 0.05, Math.min(Math.PI / 2 - 0.05, s.player.pitch));
            }
        };

        document.onmousedown = (e) => {
            if (s.isLocked) {
                if (e.button === 0) {
                    s.isMouseDown = true;
                } else if (e.button === 2 && s.currentWeapon.isSniper) {
                    s.queuedZoomState = 0;
                    s.zoomState = (s.zoomState + 1) % 3;
                }
            }
        };

        document.onmouseup = (e) => {
            if (e.button === 0) s.isMouseDown = false;
        };

        // 6. 啟動主迴圈
        CS2.engine.updateMoneyDisplay();
        let lastTime = performance.now();
        let accumulator = 0;

        function gameLoop() {
            const now = performance.now();
            const dt = Math.min(100, now - lastTime);
            lastTime = now;

            if (s.isLocked) {
                accumulator += dt;
                while (accumulator >= CONSTANTS.TIME_STEP) {
                    CS2.engine.fixedUpdate();
                    accumulator -= CONSTANTS.TIME_STEP;
                }
            }

            const alpha = s.isLocked ? (accumulator / CONSTANTS.TIME_STEP) : 0;
            CS2.scene3d.updateAndRender3D(alpha, dt / 1000);
            CS2.renderer.renderHUD();
            requestAnimationFrame(gameLoop);
        }

        requestAnimationFrame(gameLoop);
    }

    init();
})();
