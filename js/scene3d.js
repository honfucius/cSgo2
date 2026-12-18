(() => {
    const s = CS2.state;
    const { dom, CONSTANTS } = CS2;

    let renderer, scene, camera;
    let mapGroup, enemyGroup, decalGroup;
    let raycaster, headHitboxMat, bodyHitboxMat, wallMat, doorMat, floorMat, decalMat;
    let wallMeshes = [];
    const enemyEntries = new Map();
    const bulletImpacts = [];

    function getCurrentVFov() {
        if (s.zoomState === 1) return CONSTANTS.ZOOM1_VFOV;
        if (s.zoomState === 2) return CONSTANTS.ZOOM2_VFOV;
        return CONSTANTS.BASE_VFOV;
    }

    function getZoomScale() {
        const baseRad = (CONSTANTS.BASE_VFOV / 2) * (Math.PI / 180);
        const curRad = (getCurrentVFov() / 2) * (Math.PI / 180);
        return Math.tan(baseRad) / Math.tan(curRad);
    }

    function lerp(a, b, t) {
        return a + (b - a) * t;
    }

    function smoothstep(edge0, edge1, x) {
        const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
        return t * t * (3 - 2 * t);
    }

    function wrapAngle(a) {
        let d = (a + Math.PI) % (Math.PI * 2);
        if (d < 0) d += Math.PI * 2;
        return d - Math.PI;
    }

    function shortestAngleDelta(from, to) {
        return wrapAngle(to - from);
    }

    // 原始人形腿部幾何參數（公尺，乘上模型縮放比後可精算腳底離地高度）
    const RAW_HIP_Y = 0.840;
    const RAW_L_THIGH = 0.360; // 0.840 -> 0.480
    const RAW_L_SHIN = 0.385;  // 0.480 -> 0.095
    const RAW_L_FOOT_Y = 0.095;
    const RAW_L_TOE_Z = 0.14;
    const RAW_L_HEEL_Z = -0.07;

    // 單腳真實生物力學曲線（雙重屈膝 + 腳跟觸地/腳尖蹬地滾動 + 走路與奔跑無縫混合）
    function evaluateLegKinematics(phi, runBlend, amp) {
        const TWO_PI = Math.PI * 2;
        let p = phi % TWO_PI;
        if (p < 0) p += TWO_PI;

        // 1. 髖關節前後擺動 (thigh.rotation.x: 負=往前邁步, 正=往後蹬腿)
        const walkHip = -0.42 * Math.cos(p) + 0.03 * Math.sin(2 * p) + 0.02;
        const runHip = -0.72 * Math.cos(p - 0.10) - 0.08 + 0.08 * Math.sin(2 * p);
        const hip = lerp(walkHip, runHip, runBlend) * amp;

        // 2. 膝關節雙重屈膝（支撐期吸震微彎 + 擺動期高抬腿後摺 + 落地緩衝不僵直）
        const dStance = wrapAngle(p - 0.28 * Math.PI);
        const stanceBump = Math.exp(-((dStance / (0.24 * Math.PI)) ** 2));

        const dSwing = wrapAngle(p - 1.28 * Math.PI);
        const swingTuck = Math.exp(-((dSwing / (0.34 * Math.PI)) ** 2));

        const dContact = wrapAngle(p);
        const contactSoft = Math.exp(-((dContact / (0.22 * Math.PI)) ** 2));

        const walkKnee = 0.05 + (0.20 * stanceBump + 0.92 * swingTuck + 0.06 * contactSoft) * amp;
        const runKnee = 0.08 + (0.48 * stanceBump + 1.48 * swingTuck + 0.24 * contactSoft) * amp;
        const knee = lerp(walkKnee, runKnee, runBlend);

        // 3. 腳踝滾動 (foot.rotation.x: 負=勾腳尖, 正=壓腳背蹬地)
        const dHeel = wrapAngle(p - 0.02 * Math.PI);
        const heelUp = Math.exp(-((dHeel / (0.18 * Math.PI)) ** 2));

        const dToe = wrapAngle(p - 0.92 * Math.PI);
        const toePush = Math.exp(-((dToe / (0.22 * Math.PI)) ** 2));

        const dClear = wrapAngle(p - 1.48 * Math.PI);
        const swingUp = Math.exp(-((dClear / (0.25 * Math.PI)) ** 2));

        const walkAnkle = (-0.20 * heelUp + 0.34 * toePush - 0.16 * swingUp) * amp;
        const runAnkle = (-0.08 * heelUp + 0.45 * toePush - 0.22 * swingUp) * amp;
        const ankle = lerp(walkAnkle, runAnkle, runBlend);

        return { hip, knee, ankle };
    }

    // 精算在骨盆未升降時，鞋跟與鞋尖兩點的最低高度（用來反推真實貼地骨盆起伏，杜絕浮空與穿地）
    function computeRawFootMinY(hip, knee, ankle) {
        const kneeY = RAW_HIP_Y - RAW_L_THIGH * Math.cos(hip);
        const ankleY = kneeY - RAW_L_SHIN * Math.cos(hip + knee);
        const footAngle = hip + knee + ankle;
        const cosF = Math.cos(footAngle);
        const sinF = Math.sin(footAngle);
        const heelY = ankleY - RAW_L_FOOT_Y * cosF - RAW_L_HEEL_Z * sinF;
        const toeY = ankleY - RAW_L_FOOT_Y * cosF - RAW_L_TOE_Z * sinF;
        return Math.min(heelY, toeY);
    }

    function updateHitboxMaterialVisibility() {
        if (!headHitboxMat || !bodyHitboxMat) return;
        const show = !!s.showHitboxes;
        headHitboxMat.colorWrite = show;
        bodyHitboxMat.colorWrite = show;
        headHitboxMat.needsUpdate = true;
        bodyHitboxMat.needsUpdate = true;
    }

    function initScene3D() {
        const THREE = CS2.THREE;

        raycaster = new THREE.Raycaster();
        headHitboxMat = new THREE.MeshBasicMaterial({
            color: 0xff2222, wireframe: true, transparent: true, opacity: 0.75,
            colorWrite: false, depthWrite: false
        });
        bodyHitboxMat = new THREE.MeshBasicMaterial({
            color: 0x00ff66, wireframe: true, transparent: true, opacity: 0.55,
            colorWrite: false, depthWrite: false
        });
        wallMat = new THREE.MeshStandardMaterial({ color: 0x8c8c8c, roughness: 0.85 });
        doorMat = new THREE.MeshStandardMaterial({ color: 0xc29b6b, roughness: 0.75 });
        floorMat = new THREE.MeshStandardMaterial({ color: 0xC2B280, roughness: 0.95 });
        decalMat = new THREE.MeshBasicMaterial({
            color: 0x1a1a1a, side: THREE.DoubleSide,
            polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2
        });

        renderer = new THREE.WebGLRenderer({ canvas: dom.glCanvas, antialias: true });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.1;

        scene = new THREE.Scene();
        scene.background = new THREE.Color(0x87CEEB);
        scene.fog = new THREE.Fog(0x87CEEB, 16, 40);

        if (CS2.RoomEnvironment) {
            const pmremGenerator = new THREE.PMREMGenerator(renderer);
            scene.environment = pmremGenerator.fromScene(new CS2.RoomEnvironment(), 0.04).texture;
            pmremGenerator.dispose();
        }

        camera = new THREE.PerspectiveCamera(CONSTANTS.BASE_VFOV, 16 / 9, 0.05, 60);
        camera.rotation.order = 'YXZ';

        const hemiLight = new THREE.HemisphereLight(0xffffff, 0x776655, 1.2);
        scene.add(hemiLight);

        const dirLight = new THREE.DirectionalLight(0xfff5e6, 1.45);
        dirLight.position.set(12, 22, 8);
        scene.add(dirLight);

        const fillLight = new THREE.DirectionalLight(0xbbe0ff, 0.55);
        fillLight.position.set(-10, 10, -12);
        scene.add(fillLight);

        mapGroup = new THREE.Group();
        enemyGroup = new THREE.Group();
        decalGroup = new THREE.Group();
        scene.add(mapGroup, enemyGroup, decalGroup);

        updateHitboxMaterialVisibility();
        handleResize();
        window.addEventListener('resize', handleResize);
    }

    function handleResize() {
        if (!renderer || !camera) return;
        const w = dom.wrapper.clientWidth || window.innerWidth;
        const h = dom.wrapper.clientHeight || window.innerHeight;
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
    }

    function rebuildMap() {
        if (!mapGroup) return;
        const THREE = CS2.THREE;

        const disposedGeos = new Set();
        while (mapGroup.children.length > 0) {
            const child = mapGroup.children[0];
            if (child.geometry && !disposedGeos.has(child.geometry)) {
                child.geometry.dispose();
                disposedGeos.add(child.geometry);
            }
            mapGroup.remove(child);
        }
        wallMeshes = [];

        const floor = new THREE.Mesh(
            new THREE.PlaneGeometry(s.mapWidth, s.mapHeight),
            floorMat
        );
        floor.rotation.x = -Math.PI / 2;
        floor.position.set(s.mapWidth / 2, 0, s.mapHeight / 2);
        mapGroup.add(floor);
        wallMeshes.push(floor);

        const wallGeo = new THREE.BoxGeometry(1, CONSTANTS.WALL_HEIGHT, 1);
        const doorHGeo = new THREE.BoxGeometry(0.85, CONSTANTS.WALL_HEIGHT, 0.18);
        const doorVGeo = new THREE.BoxGeometry(0.18, CONSTANTS.WALL_HEIGHT, 0.85);

        for (let y = 0; y < s.mapHeight; y++) {
            const row = s.map && s.map[y];
            if (!Array.isArray(row)) continue;
            for (let x = 0; x < s.mapWidth; x++) {
                const t = row[x];
                if (!t) continue;

                let mesh = null;
                if (t === 1) {
                    mesh = new THREE.Mesh(wallGeo, wallMat);
                    mesh.position.set(x + 0.5, CONSTANTS.WALL_HEIGHT / 2, y + 0.5);
                } else if (t === 5) {
                    mesh = new THREE.Mesh(doorHGeo, doorMat);
                    mesh.position.set(x + 0.425, CONSTANTS.WALL_HEIGHT / 2, y + 0.5);
                } else if (t === 6) {
                    mesh = new THREE.Mesh(doorHGeo, doorMat);
                    mesh.position.set(x + 0.575, CONSTANTS.WALL_HEIGHT / 2, y + 0.5);
                } else if (t === 7) {
                    mesh = new THREE.Mesh(doorVGeo, doorMat);
                    mesh.position.set(x + 0.5, CONSTANTS.WALL_HEIGHT / 2, y + 0.425);
                } else if (t === 8) {
                    mesh = new THREE.Mesh(doorVGeo, doorMat);
                    mesh.position.set(x + 0.5, CONSTANTS.WALL_HEIGHT / 2, y + 0.575);
                }

                if (mesh) {
                    mesh.userData = { type: 'wall' };
                    mapGroup.add(mesh);
                    wallMeshes.push(mesh);
                }
            }
        }
    }

    function syncEnemies() {
        if (!enemyGroup) return;
        const THREE = CS2.THREE;

        for (const [enemy, entry] of enemyEntries.entries()) {
            if (!s.enemies.includes(enemy)) {
                enemyGroup.remove(entry.root);
                enemyEntries.delete(enemy);
            }
        }

        for (const enemy of s.enemies) {
            if (enemyEntries.has(enemy)) continue;

            const root = new THREE.Group();
            const res = (enemy.team === 'ct')
                ? CS2.modelLoader.createCTVisual()
                : CS2.modelLoader.createTVisual();
            root.add(res.mesh);

            const hitboxes = [];

            if (res.bones) {
                // 將命中盒直接綁在 17 關節動態骨骼上，確保走路、轉頭與受擊抖動時判定 100% 貼合
                const headHitbox = new THREE.Mesh(new THREE.SphereGeometry(0.064, 12, 12), headHitboxMat);
                headHitbox.position.set(0, 0.036, 0.005);
                headHitbox.userData = { type: 'enemy', part: 'head', enemy };
                res.bones.head.add(headHitbox);

                const torsoHitbox = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.11, 0.28, 10), bodyHitboxMat);
                torsoHitbox.position.set(0, 0.02, 0);
                torsoHitbox.userData = { type: 'enemy', part: 'body', enemy };
                (res.bones.chest || res.bones.spine).add(torsoHitbox);

                const legLHitbox = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.052, 0.34, 8), bodyHitboxMat);
                legLHitbox.position.set(0, -0.17, 0);
                legLHitbox.userData = { type: 'enemy', part: 'body', enemy };
                res.bones.thighL.add(legLHitbox);

                const legRHitbox = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.052, 0.34, 8), bodyHitboxMat);
                legRHitbox.position.set(0, -0.17, 0);
                legRHitbox.userData = { type: 'enemy', part: 'body', enemy };
                res.bones.thighR.add(legRHitbox);

                hitboxes.push(headHitbox, torsoHitbox, legLHitbox, legRHitbox);
            } else {
                const headHitbox = new THREE.Mesh(new THREE.SphereGeometry(0.064, 12, 12), headHitboxMat);
                headHitbox.position.y = 0.695;
                headHitbox.userData = { type: 'enemy', part: 'head', enemy };

                const torsoHitbox = new THREE.Mesh(new THREE.CylinderGeometry(0.125, 0.115, 0.30, 10), bodyHitboxMat);
                torsoHitbox.position.y = 0.49;
                torsoHitbox.userData = { type: 'enemy', part: 'body', enemy };

                const legsHitbox = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.105, 0.34, 10), bodyHitboxMat);
                legsHitbox.position.y = 0.17;
                legsHitbox.userData = { type: 'enemy', part: 'body', enemy };

                root.add(headHitbox, torsoHitbox, legsHitbox);
                hitboxes.push(headHitbox, torsoHitbox, legsHitbox);
            }

            enemyGroup.add(root);
            const initYaw = Number.isFinite(enemy.facingYaw) ? enemy.facingYaw : 0;
            root.rotation.y = initYaw;
            enemyEntries.set(enemy, {
                root,
                visual: res.mesh,
                bones: res.bones,
                restPelvisY: res.restPelvisY,
                modelScale: res.scale || (CONSTANTS.ENEMY_HEIGHT / 1.781),
                mixer: res.mixer,
                hitboxes,
                walkPhase: Math.random() * Math.PI * 2,
                idlePhase: Math.random() * Math.PI * 2,
                currentYaw: initYaw,
                smoothSpeed: 0,
                smoothAccel: 0,
                scanYaw: 0,
                scanTarget: 0,
                scanTimer: 0.6 + Math.random() * 1.6,
                stanceSide: Math.random() < 0.5 ? 1 : -1,
                personality: {
                    leanBias: (Math.random() - 0.5) * 0.03,
                    armBias: 0.92 + Math.random() * 0.16,
                    strideBias: 0.94 + Math.random() * 0.12,
                    breathRate: 1.85 + Math.random() * 0.5
                },
                deathRoll: 0,
                deathProgress: 0,
                bobY: 0
            });
        }
    }

    function rebuildAllEnemies() {
        if (!enemyGroup) return;
        for (const [, entry] of enemyEntries.entries()) {
            enemyGroup.remove(entry.root);
        }
        enemyEntries.clear();
        syncEnemies();
    }

    function spawnBulletHole3D(point, normal, targetObject) {
        if (!decalGroup) return;
        const THREE = CS2.THREE;
        const worldNormal = normal.clone();
        if (targetObject) {
            worldNormal.transformDirection(targetObject.matrixWorld).normalize();
        }
        const disc = new THREE.Mesh(new THREE.CircleGeometry(0.024, 12), decalMat);
        disc.position.copy(point).addScaledVector(worldNormal, 0.004);
        disc.lookAt(disc.position.clone().add(worldNormal));
        decalGroup.add(disc);
        bulletImpacts.push({ mesh: disc, time: performance.now() });

        if (bulletImpacts.length > 40) {
            const old = bulletImpacts.shift();
            decalGroup.remove(old.mesh);
            old.mesh.geometry.dispose();
        }
    }

    function clearBulletHoles3D() {
        if (!decalGroup) return;
        while (bulletImpacts.length > 0) {
            const item = bulletImpacts.shift();
            decalGroup.remove(item.mesh);
            item.mesh.geometry.dispose();
        }
    }

    function raycastShot(ndcX, ndcY, maxDist = 50) {
        if (!camera || !raycaster) return null;
        const THREE = CS2.THREE;
        const p = s.player;

        camera.position.set(p.x, p.z + CONSTANTS.EYE_HEIGHT - p.crouchVal * 0.35, p.y);
        camera.rotation.y = -p.dir - Math.PI / 2;
        camera.rotation.x = p.pitch;
        camera.fov = getCurrentVFov();
        camera.updateProjectionMatrix();
        camera.updateMatrixWorld();

        raycaster.far = maxDist;
        raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);

        const targets = [...wallMeshes];
        for (const [enemy, entry] of enemyEntries.entries()) {
            if (enemy.alive) {
                entry.root.position.set(enemy.x, enemy.z + (entry.bones ? 0 : (entry.bobY || 0)), enemy.y);
                entry.root.updateMatrixWorld(true);
                for (const hb of entry.hitboxes) targets.push(hb);
            }
        }

        const hits = raycaster.intersectObjects(targets, false);
        return hits.length > 0 ? hits[0] : null;
    }

    // 驅動 17 關節的細膩自然動畫：分層脊柱扭轉、手腕慣性甩動、起跑急停緩衝、停頓張望與重心微換、受擊抖動
    function animateRiggedEnemy(enemy, entry, dtSec, ex, ey, playerX, playerY) {
        const b = entry.bones;
        const pers = entry.personality;
        const safeDt = Math.max(0.001, Math.min(0.05, dtSec));
        const smooth = 1 - Math.exp(-15 * safeDt);
        const turnSmooth = 1 - Math.exp(-8.5 * safeDt);

        if (enemy.alive) {
            entry.deathProgress = 0;

            // 1. 速度與加速度平滑追蹤（用來驅動起跑前傾、急停後仰煞車與步頻鎖定）
            const rawWorldSpeed = Number.isFinite(enemy.actualSpeed) ? enemy.actualSpeed : 0;
            const prevSmoothSpeed = entry.smoothSpeed;
            if (s.isLocked) {
                entry.smoothSpeed = lerp(entry.smoothSpeed, rawWorldSpeed, 1 - Math.exp(-18 * safeDt));
                const instAccel = (entry.smoothSpeed - prevSmoothSpeed) / safeDt;
                entry.smoothAccel = lerp(entry.smoothAccel, Math.max(-4.5, Math.min(4.5, instAccel)), 1 - Math.exp(-7 * safeDt));
            }
            const worldSpeed = s.isLocked ? entry.smoothSpeed : 0;
            const accel = s.isLocked ? entry.smoothAccel : 0;

            const moveAmp = smoothstep(0.06, 0.72, worldSpeed);
            const runBlend = smoothstep(0.95, 1.85, worldSpeed);
            const idleWeight = 1 - moveAmp;

            // 2. 平滑轉身面向前進方向（保留轉彎側傾與視線先行）
            const targetYaw = Number.isFinite(enemy.facingYaw) ? enemy.facingYaw : entry.currentYaw;
            const deltaYaw = shortestAngleDelta(entry.currentYaw, targetYaw);
            if (s.isLocked) {
                entry.currentYaw += deltaYaw * turnSmooth;
            }
            const turnBank = Math.max(-0.15, Math.min(0.15, deltaYaw * 0.30)) * moveAmp;

            // 3. 精準零滑步相位推進：依腿長與支撐期腳掌實際位移量鎖定步距，徹底消除跑步滑步
            if (s.isLocked && moveAmp > 0.02) {
                // 依模型縮放後鞋底支撐期實際位移精算的步距（步行 ~0.48、奔跑 ~0.72），並放寬上限讓快跑步頻跟上
                const fullCycleDist = lerp(0.48, 0.72, runBlend) * pers.strideBias;
                const dPhase = Math.min(safeDt * 48.0, (worldSpeed * safeDt / fullCycleDist) * Math.PI * 2);
                entry.walkPhase = (entry.walkPhase + dPhase) % (Math.PI * 2);
            } else if (s.isLocked) {
                entry.idlePhase += safeDt * pers.breathRate;
                if (Math.abs(deltaYaw) > 0.18) {
                    entry.walkPhase = (entry.walkPhase + Math.abs(deltaYaw) * safeDt * 2.5) % (Math.PI * 2);
                }
            }

            // 4. 主動頭部轉動與戰術警戒張望（走路、跑步與停頓皆會明顯左右轉頭觀察，偶爾瞄向玩家）
            if (s.isLocked) {
                entry.scanTimer -= safeDt;
                if (entry.scanTimer <= 0) {
                    const dxP = playerX - ex;
                    const dyP = playerY - ey;
                    const distToPlayer = Math.sqrt(dxP * dxP + dyP * dyP);
                    const angleToPlayer = Math.atan2(dxP, dyP);
                    const relPlayerYaw = shortestAngleDelta(entry.currentYaw, angleToPlayer);

                    if (distToPlayer < 14 && Math.abs(relPlayerYaw) < 1.12 && Math.random() < 0.28) {
                        entry.scanTarget = Math.max(-0.92, Math.min(0.92, relPlayerYaw));
                        entry.scanPitchTarget = (Math.random() - 0.5) * 0.10;
                        entry.scanTimer = 0.55 + Math.random() * 0.75;
                    } else if (idleWeight > 0.35) {
                        const roll = Math.random();
                        if (roll < 0.42) entry.scanTarget = -(0.60 + Math.random() * 0.42);
                        else if (roll < 0.84) entry.scanTarget = (0.60 + Math.random() * 0.42);
                        else entry.scanTarget = 0;
                        entry.scanPitchTarget = (Math.random() - 0.5) * 0.14;
                        entry.scanTimer = 0.65 + Math.random() * 1.05;
                    } else {
                        const roll = Math.random();
                        if (roll < 0.38) entry.scanTarget = -(0.44 + Math.random() * 0.36);
                        else if (roll < 0.76) entry.scanTarget = (0.44 + Math.random() * 0.36);
                        else entry.scanTarget = 0;
                        entry.scanPitchTarget = (Math.random() - 0.5) * 0.10;
                        entry.scanTimer = 0.60 + Math.random() * 0.95;
                    }
                }
                entry.scanYaw = lerp(entry.scanYaw, entry.scanTarget, 1 - Math.exp(-6.2 * safeDt));
                entry.scanPitch = lerp(entry.scanPitch || 0, entry.scanPitchTarget || 0, 1 - Math.exp(-5.0 * safeDt));
            }

            // 5. 中彈受擊抖動衰減（0.24 秒快速彈回）
            if (enemy.hitFlinch > 0) {
                enemy.hitFlinch = Math.max(0, enemy.hitFlinch - safeDt * 4.2);
            }
            const flinch = enemy.hitFlinch ? Math.sin(enemy.hitFlinch * Math.PI) * enemy.hitFlinch : 0;
            const flinchDir = enemy.hitFlinchDir || 1;
            const flinchHeadBoost = enemy.hitFlinchHead ? 1.65 : 0.85;

            const phi = entry.walkPhase;
            const sinP = Math.sin(phi);
            const cosP = Math.cos(phi);
            const breath = Math.sin(entry.idlePhase);
            const weightShift = Math.sin(entry.idlePhase * 0.42); // 緩慢重心轉移

            // 6. 雙腿步態計算 + 待命時自然微錯步站姿（一腳略前、微屈膝放鬆，不再平行立正）
            const legL = evaluateLegKinematics(phi, runBlend, moveAmp);
            const legR = evaluateLegKinematics(phi + Math.PI, runBlend, moveAmp);

            // 急停煞車時膝蓋略深彎吸震
            const brakeKnee = Math.max(0, -accel) * 0.055 * moveAmp;
            const st = entry.stanceSide;
            const idleHipL = (-0.06 * st + weightShift * 0.025) * idleWeight;
            const idleHipR = (0.06 * st - weightShift * 0.025) * idleWeight;
            const idleKneeL = (0.06 + Math.max(0, -weightShift) * 0.07 + (st > 0 ? 0.03 : 0)) * idleWeight;
            const idleKneeR = (0.06 + Math.max(0, weightShift) * 0.07 + (st < 0 ? 0.03 : 0)) * idleWeight;

            const hipL = legL.hip + idleHipL;
            const hipR = legR.hip + idleHipR;
            const kneeL = legL.knee + idleKneeL + brakeKnee;
            const kneeR = legR.knee + idleKneeR + brakeKnee;
            const ankleL = legL.ankle - idleHipL * 0.5;
            const ankleR = legR.ankle - idleHipR * 0.5;

            // 7. 精準貼地骨盆高度演算（走路精準貼地、奔跑自然微騰空）
            const rawMinYL = computeRawFootMinY(hipL, kneeL, ankleL);
            const rawMinYR = computeRawFootMinY(hipR, kneeR, ankleR);
            const rawMinFootY = Math.min(rawMinYL, rawMinYR);
            const flightWave = Math.max(0, Math.cos(2 * (phi - 0.95 * Math.PI)));
            const rawFlightLift = (flightWave * flightWave) * 0.052 * runBlend * moveAmp;
            const pelvisY = entry.restPelvisY + (-rawMinFootY + rawFlightLift) * entry.modelScale;

            // 8. 骨盆重心側移 + Trendelenburg 髖部自然傾落 + 扭轉
            const lateralShiftAmp = lerp(0.026, 0.012, runBlend) * entry.modelScale * moveAmp;
            const pelvisX = sinP * lateralShiftAmp + idleWeight * weightShift * 0.011;
            const pelvisRotY = -cosP * lerp(0.10, 0.18, runBlend) * moveAmp + idleWeight * st * 0.06;
            const pelvisRotZ = sinP * lerp(0.052, 0.034, runBlend) * moveAmp
                + idleWeight * weightShift * 0.028
                - turnBank * 0.35;

            // 9. 分層脊柱連動：下腰 (spine) 與上胸 (chest) 採不同相位與幅度，產生自然 S 型扭轉
            const accelLean = Math.max(-0.08, Math.min(0.11, accel * 0.035));
            const totalForwardLean = lerp(0.035 + pers.leanBias, lerp(0.068, 0.215, runBlend) + pers.leanBias, moveAmp) + accelLean;

            const spineRotX = totalForwardLean * 0.45 + breath * 0.008 * idleWeight - flinch * 0.14;
            const spineRotY = Math.cos(phi - 0.10) * lerp(0.07, 0.15, runBlend) * moveAmp + entry.scanYaw * 0.08 * idleWeight;
            const spineRotZ = -pelvisRotZ * 0.52 - turnBank * 0.25 + flinch * flinchDir * 0.06;

            const chestRotX = totalForwardLean * 0.55 + breath * 0.020 * (0.4 + 0.6 * idleWeight) - flinch * 0.24;
            const chestRotY = Math.cos(phi - 0.22) * lerp(0.09, 0.19, runBlend) * moveAmp
                + entry.scanYaw * 0.20 * idleWeight
                + flinch * flinchDir * 0.18;
            const chestRotZ = -pelvisRotZ * 0.38 - turnBank * 0.28 + flinch * flinchDir * 0.09;

            // 10. 雙臂自然擺動 + 加速泵臂 + 急停前帶慣性 + 手腕二次延遲甩動 (Wrist Follow-Through)
            const armPhase = phi - 0.18;
            const armSwing = Math.cos(armPhase);
            const armSwingAmp = lerp(0.32, 0.74, runBlend) * moveAmp * pers.armBias * (1 + Math.max(0, accel) * 0.06);
            const armBaseFwd = lerp(0.06, 0.22, runBlend) * moveAmp + Math.max(0, -accel) * 0.04;

            // 呼吸時雙肩極輕微外展與起伏
            const breathShoulder = breath * 0.015 * idleWeight;

            const armLX = lerp(-0.07 - breathShoulder, armSwing * armSwingAmp - armBaseFwd, moveAmp) - flinch * 0.18;
            const armRX = lerp(-0.07 - breathShoulder, -armSwing * armSwingAmp - armBaseFwd, moveAmp) - flinch * 0.18;

            const armTuck = lerp(0.16, 0.20, runBlend);
            const armLZ = -armTuck - Math.max(0, -armLX) * 0.06 - breathShoulder - flinch * 0.16;
            const armRZ = armTuck + Math.max(0, -armRX) * 0.06 + breathShoulder + flinch * 0.16;

            const armLY = -lerp(0.06, 0.23, runBlend) * moveAmp - Math.max(0, -armLX) * 0.22;
            const armRY = lerp(0.06, 0.23, runBlend) * moveAmp + Math.max(0, -armRX) * 0.22;

            // 手肘屈曲帶慣性延遲
            const elbowWaveL = Math.cos(phi - 0.48);
            const elbowWaveR = -elbowWaveL;
            const walkElbowL = -0.22 - Math.max(0, -elbowWaveL) * 0.44 - 0.08;
            const runElbowL = -0.84 - Math.max(0, -elbowWaveL) * 0.72;
            const forearmLX = lerp(-0.24 - breath * 0.022, lerp(walkElbowL, runElbowL, runBlend), moveAmp) - flinch * 0.22;

            const walkElbowR = -0.22 - Math.max(0, -elbowWaveR) * 0.44 - 0.08;
            const runElbowR = -0.84 - Math.max(0, -elbowWaveR) * 0.72;
            const forearmRX = lerp(-0.26 - breath * 0.022, lerp(walkElbowR, runElbowR, runBlend), moveAmp) - flinch * 0.22;

            // 手腕二次跟隨甩動（相較前臂再延遲 0.45 rad，產生真實手掌鬆弛拖尾感）
            const wristLagL = Math.cos(phi - 0.92);
            const wristLagR = -wristLagL;
            const handLX = lerp(0.06 + breath * 0.02, wristLagL * lerp(0.14, 0.22, runBlend) * moveAmp + 0.05, moveAmp);
            const handRX = lerp(0.06 + breath * 0.02, wristLagR * lerp(0.14, 0.22, runBlend) * moveAmp + 0.05, moveAmp);
            const handLZ = lerp(0.06, 0.12, runBlend);
            const handRZ = -lerp(0.06, 0.12, runBlend);

            // 11. 頸部 + 頭部兩段式分工（42% 頸部 + 58% 頭部）：轉彎視線先行、主動左右轉頭搜點與頭部微點穩像
            const turnLeadYaw = Math.max(-0.52, Math.min(0.52, deltaYaw * 0.62));
            const headLookYaw = Math.max(-1.05, Math.min(1.05, turnLeadYaw + entry.scanYaw));
            const totalHeadYaw = -(pelvisRotY + spineRotY + chestRotY) * 0.82 + headLookYaw;
            const headBobPitch = (moveAmp > 0.05)
                ? Math.sin(phi * 2 + 0.55) * lerp(0.016, 0.036, runBlend) * moveAmp
                : -breath * 0.014;
            const totalHeadPitch = -(spineRotX + chestRotX) * 0.78 + headBobPitch + (entry.scanPitch || 0) - flinch * 0.28 * flinchHeadBoost;
            const totalHeadRoll = -(pelvisRotZ + spineRotZ + chestRotZ) * 0.68 + entry.scanYaw * 0.10;

            // 12. 平滑寫入 17 根關節
            b.pelvis.position.x = lerp(b.pelvis.position.x, pelvisX, smooth);
            b.pelvis.position.y = lerp(b.pelvis.position.y, pelvisY, smooth);
            b.pelvis.rotation.x = lerp(b.pelvis.rotation.x, 0, smooth);
            b.pelvis.rotation.y = lerp(b.pelvis.rotation.y, pelvisRotY, smooth);
            b.pelvis.rotation.z = lerp(b.pelvis.rotation.z, pelvisRotZ, smooth);

            b.spine.rotation.x = lerp(b.spine.rotation.x, spineRotX, smooth);
            b.spine.rotation.y = lerp(b.spine.rotation.y, spineRotY, smooth);
            b.spine.rotation.z = lerp(b.spine.rotation.z, spineRotZ, smooth);

            if (b.chest) {
                b.chest.rotation.x = lerp(b.chest.rotation.x, chestRotX, smooth);
                b.chest.rotation.y = lerp(b.chest.rotation.y, chestRotY, smooth);
                b.chest.rotation.z = lerp(b.chest.rotation.z, chestRotZ, smooth);
            }

            if (b.neck) {
                b.neck.rotation.x = lerp(b.neck.rotation.x, totalHeadPitch * 0.42, smooth);
                b.neck.rotation.y = lerp(b.neck.rotation.y, totalHeadYaw * 0.42, smooth);
                b.neck.rotation.z = lerp(b.neck.rotation.z, totalHeadRoll * 0.42, smooth);
                b.head.rotation.x = lerp(b.head.rotation.x, totalHeadPitch * 0.58, smooth);
                b.head.rotation.y = lerp(b.head.rotation.y, totalHeadYaw * 0.58, smooth);
                b.head.rotation.z = lerp(b.head.rotation.z, totalHeadRoll * 0.58, smooth);
            } else {
                b.head.rotation.x = lerp(b.head.rotation.x, totalHeadPitch, smooth);
                b.head.rotation.y = lerp(b.head.rotation.y, totalHeadYaw, smooth);
                b.head.rotation.z = lerp(b.head.rotation.z, totalHeadRoll, smooth);
            }

            // 雙腿與自然外八腳掌（toe-out ±0.10 rad 約 6°）
            b.thighL.rotation.x = lerp(b.thighL.rotation.x, hipL, smooth);
            b.thighL.rotation.y = lerp(b.thighL.rotation.y, 0.04, smooth);
            b.thighL.rotation.z = lerp(b.thighL.rotation.z, 0.018, smooth);
            b.shinL.rotation.x = lerp(b.shinL.rotation.x, kneeL, smooth);
            if (b.footL) {
                b.footL.rotation.x = lerp(b.footL.rotation.x, ankleL, smooth);
                b.footL.rotation.y = lerp(b.footL.rotation.y, 0.075, smooth);
            }

            b.thighR.rotation.x = lerp(b.thighR.rotation.x, hipR, smooth);
            b.thighR.rotation.y = lerp(b.thighR.rotation.y, -0.04, smooth);
            b.thighR.rotation.z = lerp(b.thighR.rotation.z, -0.018, smooth);
            b.shinR.rotation.x = lerp(b.shinR.rotation.x, kneeR, smooth);
            if (b.footR) {
                b.footR.rotation.x = lerp(b.footR.rotation.x, ankleR, smooth);
                b.footR.rotation.y = lerp(b.footR.rotation.y, -0.075, smooth);
            }

            b.upperArmL.rotation.x = lerp(b.upperArmL.rotation.x, armLX, smooth);
            b.upperArmL.rotation.y = lerp(b.upperArmL.rotation.y, armLY, smooth);
            b.upperArmL.rotation.z = lerp(b.upperArmL.rotation.z, armLZ, smooth);
            b.forearmL.rotation.x = lerp(b.forearmL.rotation.x, forearmLX, smooth);
            if (b.handL) {
                b.handL.rotation.x = lerp(b.handL.rotation.x, handLX, smooth);
                b.handL.rotation.z = lerp(b.handL.rotation.z, handLZ, smooth);
            }

            b.upperArmR.rotation.x = lerp(b.upperArmR.rotation.x, armRX, smooth);
            b.upperArmR.rotation.y = lerp(b.upperArmR.rotation.y, armRY, smooth);
            b.upperArmR.rotation.z = lerp(b.upperArmR.rotation.z, armRZ, smooth);
            b.forearmR.rotation.x = lerp(b.forearmR.rotation.x, forearmRX, smooth);
            if (b.handR) {
                b.handR.rotation.x = lerp(b.handR.rotation.x, handRX, smooth);
                b.handR.rotation.z = lerp(b.handR.rotation.z, handRZ, smooth);
            }

            entry.root.position.set(ex, enemy.z, ey);
            entry.root.rotation.set(0, entry.currentYaw, 0);
        } else {
            // 擊殺後兩段式自然癱倒：先軟膝下沉 → 再帶隨機側傾往後倒地
            if (entry.deathProgress === 0) {
                entry.deathRoll = (Math.random() - 0.5) * 0.55;
            }
            entry.smoothSpeed = 0;
            entry.smoothAccel = 0;
            entry.deathProgress = Math.min(1, entry.deathProgress + safeDt * 3.1);

            const buckle = smoothstep(0.0, 0.42, entry.deathProgress);
            const fallT = smoothstep(0.14, 1.0, entry.deathProgress);
            const easeFall = 1 - Math.pow(1 - fallT, 3);

            entry.root.position.set(ex, enemy.z + 0.085 * easeFall, ey);
            entry.root.rotation.set(-Math.PI / 2 * easeFall, entry.currentYaw, entry.deathRoll * easeFall);

            b.pelvis.position.x = lerp(b.pelvis.position.x, 0, smooth);
            b.pelvis.position.y = lerp(b.pelvis.position.y, entry.restPelvisY - 0.06 * buckle * (1 - easeFall), smooth);
            b.spine.rotation.x = lerp(b.spine.rotation.x, -0.15 * easeFall, smooth);
            if (b.chest) {
                b.chest.rotation.x = lerp(b.chest.rotation.x, -0.18 * easeFall, smooth);
                b.chest.rotation.y = lerp(b.chest.rotation.y, entry.deathRoll * 0.35, smooth);
            }

            b.thighL.rotation.x = lerp(b.thighL.rotation.x, -0.38 * buckle, smooth);
            b.shinL.rotation.x = lerp(b.shinL.rotation.x, 0.78 * buckle, smooth);
            if (b.footL) b.footL.rotation.x = lerp(b.footL.rotation.x, 0.38, smooth);

            b.thighR.rotation.x = lerp(b.thighR.rotation.x, -0.22 * buckle, smooth);
            b.shinR.rotation.x = lerp(b.shinR.rotation.x, 0.48 * buckle, smooth);
            if (b.footR) b.footR.rotation.x = lerp(b.footR.rotation.x, 0.26, smooth);

            b.upperArmL.rotation.x = lerp(b.upperArmL.rotation.x, -0.22, smooth);
            b.upperArmL.rotation.y = lerp(b.upperArmL.rotation.y, 0.15, smooth);
            b.upperArmL.rotation.z = lerp(b.upperArmL.rotation.z, -0.52, smooth);
            b.forearmL.rotation.x = lerp(b.forearmL.rotation.x, -0.32, smooth);
            if (b.handL) b.handL.rotation.x = lerp(b.handL.rotation.x, 0.18, smooth);

            b.upperArmR.rotation.x = lerp(b.upperArmR.rotation.x, -0.14, smooth);
            b.upperArmR.rotation.y = lerp(b.upperArmR.rotation.y, -0.18, smooth);
            b.upperArmR.rotation.z = lerp(b.upperArmR.rotation.z, 0.58, smooth);
            b.forearmR.rotation.x = lerp(b.forearmR.rotation.x, -0.24, smooth);
            if (b.handR) b.handR.rotation.x = lerp(b.handR.rotation.x, 0.16, smooth);

            if (b.neck) {
                b.neck.rotation.x = lerp(b.neck.rotation.x, -0.14, smooth);
                b.neck.rotation.y = lerp(b.neck.rotation.y, 0.12, smooth);
            }
            b.head.rotation.x = lerp(b.head.rotation.x, -0.22, smooth);
            b.head.rotation.y = lerp(b.head.rotation.y, 0.24 * (entry.deathRoll >= 0 ? 1 : -1), smooth);
        }
    }

    function updateAndRender3D(alpha, dtSec) {
        if (!renderer || !scene || !camera) return;

        const p = s.player;
        const renderX = s.isLocked ? p.prevX + (p.x - p.prevX) * alpha : p.x;
        const renderY = s.isLocked ? p.prevY + (p.y - p.prevY) * alpha : p.y;
        const renderZ = s.isLocked ? p.prevZ + (p.z - p.prevZ) * alpha : p.z;
        const renderCrouch = s.isLocked ? p.prevCrouchVal + (p.crouchVal - p.prevCrouchVal) * alpha : p.crouchVal;

        camera.position.set(renderX, renderZ + CONSTANTS.EYE_HEIGHT - renderCrouch * 0.35, renderY);
        camera.rotation.y = -p.dir - Math.PI / 2;
        camera.rotation.x = p.pitch;

        const targetFov = getCurrentVFov();
        if (camera.fov !== targetFov) {
            camera.fov = targetFov;
            camera.updateProjectionMatrix();
        }

        for (const [enemy, entry] of enemyEntries.entries()) {
            const ex = s.isLocked ? enemy.prevX + (enemy.x - enemy.prevX) * alpha : enemy.x;
            const ey = s.isLocked ? enemy.prevY + (enemy.y - enemy.prevY) * alpha : enemy.y;

            for (const hb of entry.hitboxes) hb.visible = enemy.alive;

            if (entry.bones) {
                animateRiggedEnemy(enemy, entry, dtSec, ex, ey, renderX, renderY);
            } else if (enemy.alive) {
                const effSpeed = enemy.speedUnit * s.enemySpeedMultiplier;
                const targetYaw = Number.isFinite(enemy.facingYaw) ? enemy.facingYaw : entry.currentYaw;
                const turnSmooth = 1 - Math.exp(-10 * dtSec);
                if (s.isLocked) {
                    entry.currentYaw += shortestAngleDelta(entry.currentYaw, targetYaw) * turnSmooth;
                }

                let bobY = 0;
                if (s.isLocked && enemy.isMoving && effSpeed > 5) {
                    entry.walkPhase += dtSec * (4.5 + effSpeed * 0.03);
                    bobY = Math.abs(Math.sin(entry.walkPhase)) * 0.014;
                }

                entry.bobY = bobY;
                entry.root.position.set(ex, enemy.z + bobY, ey);
                entry.root.rotation.set(0, entry.currentYaw, 0);
                if (entry.mixer && s.isLocked) {
                    entry.mixer.update(dtSec);
                }
            } else {
                entry.root.position.set(ex, enemy.z + 0.07, ey);
                entry.root.rotation.set(-Math.PI / 2, entry.currentYaw, 0);
            }
        }

        const now = performance.now();
        while (bulletImpacts.length > 0 && now - bulletImpacts[0].time > 4000) {
            const old = bulletImpacts.shift();
            decalGroup.remove(old.mesh);
            old.mesh.geometry.dispose();
        }

        renderer.render(scene, camera);
    }

    CS2.scene3d = {
        getCurrentVFov,
        getZoomScale,
        initScene3D,
        handleResize,
        rebuildMap,
        syncEnemies,
        rebuildAllEnemies,
        updateHitboxMaterialVisibility,
        spawnBulletHole3D,
        clearBulletHoles3D,
        raycastShot,
        updateAndRender3D
    };
})();
