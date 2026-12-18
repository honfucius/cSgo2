(() => {
    const s = CS2.state;
    const { overlay, editorUI, buyMenuUI, gridUI } = CS2.dom;

    function generateMap(w, h) {
        const newMap = [];
        for (let y = 0; y < h; y++) {
            const row = [];
            for (let x = 0; x < w; x++) {
                row.push((x === 0 || x === w - 1 || y === 0 || y === h - 1) ? 1 : 0);
            }
            newMap.push(row);
        }
        return newMap;
    }

    function pickEnemySpeedUnit() {
        // 40% 機率自然步行 (68~110)，60% 機率戰術小跑/衝刺 (155~240)
        return Math.random() < 0.4
            ? (68 + Math.random() * 42)
            : (155 + Math.random() * 85);
    }

    function createEnemy(x, y, team = 't') {
        const moveAngle = Math.random() * Math.PI * 2;
        return {
            x, y, z: 0, prevX: x, prevY: y, vx: 0, vy: 0, vVel: 0,
            alive: true, hp: 100, team,
            moveAngle,
            facingYaw: Math.atan2(Math.cos(moveAngle), Math.sin(moveAngle)),
            timer: Math.floor(Math.random() * 80) + 50,
            pauseTimer: 0,
            isMoving: true,
            actualSpeed: 0,
            speedUnit: pickEnemySpeedUnit()
        };
    }

    function getBlockHeight(mx, my) {
        if (mx < 0 || mx >= s.mapWidth || my < 0 || my >= s.mapHeight) return 1.0;
        const row = s.map && s.map[my];
        if (!row) return 1.0;
        const t = row[mx];
        if (t === 1 || (t >= 5 && t <= 8)) return 1.0;
        return 0.0;
    }

    function saveMapState() {
        const enemyData = s.enemies.map(e => ({ x: e.x, y: e.y, team: e.team }));
        CS2.db.save('mapState', { w: s.mapWidth, h: s.mapHeight, mapData: s.map, enemyData });
    }

    function removeEnemyAt(x, y) {
        s.enemies = s.enemies.filter(e => !(Math.floor(e.x) === x && Math.floor(e.y) === y));
    }

    function openEditor() {
        document.exitPointerLock();
        overlay.style.display = 'none';
        buyMenuUI.style.display = 'none';
        editorUI.style.display = 'flex';
        gridUI.style.gridTemplateColumns = `repeat(${s.mapWidth}, 25px)`;
        gridUI.innerHTML = '';

        for (let y = 0; y < s.mapHeight; y++) {
            for (let x = 0; x < s.mapWidth; x++) {
                const cell = document.createElement('div');
                const val = (s.map && s.map[y] && s.map[y][x]) || 0;
                cell.className = 'cell';

                if (val === 1) cell.classList.add('wall');
                else if (val === 5 || val === 6) cell.classList.add('door', 'door-h');
                else if (val === 7 || val === 8) cell.classList.add('door', 'door-v');
                else if (Math.floor(s.player.x) === x && Math.floor(s.player.y) === y) cell.classList.add('player');

                const enemy = s.enemies.find(e => Math.floor(e.x) === x && Math.floor(e.y) === y);
                if (enemy) cell.classList.add(`enemy-${enemy.team}`);

                cell.onmousedown = (e) => handleCellInteraction(e, x, y, cell);
                cell.onmouseenter = (e) => { if (e.buttons > 0) handleCellInteraction(e, x, y, cell); };
                gridUI.appendChild(cell);
            }
        }
    }

    function handleCellInteraction(e, x, y, cell) {
        if (x === 0 || x === s.mapWidth - 1 || y === 0 || y === s.mapHeight - 1 ||
            (Math.floor(s.player.x) === x && Math.floor(s.player.y) === y)) return;

        let modified = false;

        if (e.buttons === 2 || (e.buttons === 1 && s.currentTool === 'eraser')) {
            const oldVal = s.map[y][x];
            if (oldVal === 5 && x < s.mapWidth - 1 && s.map[y][x + 1] === 6) s.map[y][x + 1] = 0;
            if (oldVal === 6 && x > 0 && s.map[y][x - 1] === 5) s.map[y][x - 1] = 0;
            if (oldVal === 7 && y < s.mapHeight - 1 && s.map[y + 1][x] === 8) s.map[y + 1][x] = 0;
            if (oldVal === 8 && y > 0 && s.map[y - 1][x] === 7) s.map[y - 1][x] = 0;

            s.map[y][x] = 0;
            removeEnemyAt(x, y);
            cell.className = 'cell';
            if (oldVal >= 5 && oldVal <= 8) openEditor();
            modified = true;
        } else if (e.buttons === 1) {
            removeEnemyAt(x, y);
            if (s.currentTool === 'wall') {
                s.map[y][x] = 1;
                cell.className = 'cell wall';
                modified = true;
            } else if (s.currentTool === 'door-h') {
                if (x < s.mapWidth - 1 && ![1, 5, 6, 7, 8].includes(s.map[y][x + 1])) {
                    s.map[y][x] = 5;
                    s.map[y][x + 1] = 6;
                    openEditor();
                } else {
                    s.map[y][x] = 5;
                    cell.className = 'cell door door-h';
                }
                modified = true;
            } else if (s.currentTool === 'door-v') {
                if (y < s.mapHeight - 1 && ![1, 5, 6, 7, 8].includes(s.map[y + 1][x])) {
                    s.map[y][x] = 7;
                    s.map[y + 1][x] = 8;
                    openEditor();
                } else {
                    s.map[y][x] = 7;
                    cell.className = 'cell door door-v';
                }
                modified = true;
            } else if (s.currentTool === 'ct' || s.currentTool === 't') {
                s.map[y][x] = 0;
                s.enemies.push(createEnemy(x + 0.5, y + 0.5, s.currentTool));
                cell.className = `cell enemy-${s.currentTool}`;
                modified = true;
            }
        }

        if (modified) {
            saveMapState();
            CS2.scene3d.rebuildMap();
            CS2.scene3d.syncEnemies();
        }
    }

    function bindEditorEvents() {
        document.querySelectorAll('input[name="tool"]').forEach(radio => {
            radio.onchange = (e) => { s.currentTool = e.target.value; };
        });

        document.getElementById('btn-edit').onclick = () => {
            document.getElementById('input-w').value = s.mapWidth;
            document.getElementById('input-h').value = s.mapHeight;
            openEditor();
        };

        document.getElementById('btn-save').onclick = () => {
            editorUI.style.display = 'none';
            overlay.style.display = 'flex';
            saveMapState();
            CS2.scene3d.rebuildMap();
            CS2.scene3d.syncEnemies();
        };

        document.getElementById('btn-clear').onclick = () => {
            for (let y = 1; y < s.mapHeight - 1; y++) {
                for (let x = 1; x < s.mapWidth - 1; x++) s.map[y][x] = 0;
            }
            s.enemies = [];
            openEditor();
            saveMapState();
            CS2.scene3d.rebuildMap();
            CS2.scene3d.syncEnemies();
        };

        document.getElementById('btn-resize').onclick = () => {
            const w = parseInt(document.getElementById('input-w').value, 10);
            const h = parseInt(document.getElementById('input-h').value, 10);
            if (!isNaN(w) && !isNaN(h) && w >= 5 && w <= 32 && h >= 5 && h <= 32) {
                s.mapWidth = w;
                s.mapHeight = h;
                s.map = generateMap(w, h);
                s.player.x = 1.5; s.player.y = 1.5; s.player.z = 0;
                s.player.prevX = 1.5; s.player.prevY = 1.5; s.player.prevZ = 0;
                s.enemies = s.enemies.filter(e => e.x < w - 1 && e.y < h - 1);
                openEditor();
                saveMapState();
                CS2.scene3d.rebuildMap();
                CS2.scene3d.syncEnemies();
            } else {
                alert("請輸入有效尺寸！(5-32)");
            }
        };
    }

    CS2.editor = {
        generateMap,
        createEnemy,
        getBlockHeight,
        saveMapState,
        openEditor,
        bindEditorEvents
    };
})();
