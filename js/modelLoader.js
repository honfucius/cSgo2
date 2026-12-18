(() => {
    // 針對 CS2 SAS CT 模型精準校準的設定：
    // 原始模型：高度 1.781m、+Z 朝前、腳底 y=0、軀幹與頭部中心已在 (0, y, 0)
    const CT_MODEL_CONFIG = {
        path: 'assets/models/ct.glb',
        targetHeight: CS2.CONSTANTS.ENEMY_HEIGHT, // 0.76
        rotationOffsetY: 0
    };

    // 17 關節進階人形骨架（含下腰 spine、上胸 chest、頸部 neck、頭部 head、左右手腕 handL/R 與左右腳踝 footL/R）
    const BONE_INDEX = {
        pelvis: 0,
        spine: 1,
        chest: 2,
        neck: 3,
        head: 4,
        upperArmL: 5,
        forearmL: 6,
        handL: 7,
        upperArmR: 8,
        forearmR: 9,
        handR: 10,
        thighL: 11,
        shinL: 12,
        footL: 13,
        thighR: 14,
        shinR: 15,
        footR: 16
    };

    let ctRiggedTemplate = null;
    let ctPreRiggedTemplate = null;
    let ctAnimations = [];

    function clamp01(v) {
        return v < 0 ? 0 : (v > 1 ? 1 : v);
    }

    function smoothstep(edge0, edge1, x) {
        const t = clamp01((x - edge0) / (edge1 - edge0));
        return t * t * (3 - 2 * t);
    }

    function classifyPartName(name, minY, maxY, centerX) {
        const nl = (name || '').toLowerCase();
        const isLeft = centerX >= 0;

        // 1. 頸部與頭部
        if (nl === 'neck_balaclava_sculpted') return 'neck_smooth';
        if (nl === 'neck_shemagh_fold_ring' || nl === 'combat_shirt_collar' || nl.startsWith('collar_')) {
            return 'collar_smooth';
        }
        const headPrefixes = [
            'head_', 'helmet_', 'fast_helmet', 'gasmask_',
            'goggle_', 'human_eye', 'comtac_', 'chinstrap_', 'nvg_', 'arc_',
            'boom_mic', 'voice_emitter', 'exhale_', 'drinking_port', 'filter_',
            'mask_', 'counterweight_strap'
        ];
        if (headPrefixes.some(p => nl.startsWith(p))) return 'head';

        // 2. 腿部與軍靴
        const legPrefixes = [
            'pant_leg', 'knee', 'ankle_', 'thigh_', 'front_thigh',
            'calf_', 'boot_', 'cargo_btn', 'dropleg_'
        ];
        if (legPrefixes.some(p => nl.startsWith(p))) {
            const side = isLeft ? 'L' : 'R';
            if (nl.startsWith('pant_leg')) return 'leg_smooth_' + side;
            if (nl.startsWith('boot_')) return 'boot_smooth_' + side;
            if (nl.startsWith('dropleg_belt_hanger')) return 'dropleg_hanger_' + side;
            if (nl.startsWith('calf_') || nl.startsWith('ankle_')) {
                return 'shin_' + side;
            }
            if (nl.startsWith('kneepad_')) return 'kneepad_' + side;
            if (nl.startsWith('kneestrap_')) {
                return ((minY + maxY) * 0.5 > 0.48) ? ('thigh_' + side) : ('shin_' + side);
            }
            if (nl.startsWith('knee_')) {
                return (nl.includes('stretch') || nl.includes('adjust')) ? ('thigh_' + side) : ('shin_' + side);
            }
            return 'thigh_' + side;
        }

        // 3. 手臂與手掌（手套與手指綁定至 handL/R，手錶與護腕綁定至 forearmL/R）
        const armPrefixes = [
            'arm_sleeve', 'bicep_', 'elbow', 'forearm_', 'tac_watch',
            'wrist_', 'gps_', 'glove_', 'finger_', 'thumb_'
        ];
        if (armPrefixes.some(p => nl.startsWith(p))) {
            const side = isLeft ? 'L' : 'R';
            if (nl.startsWith('arm_sleeve')) return 'arm_smooth_' + side;
            if (nl.startsWith('bicep_')) return 'upperArm_' + side;
            if (nl.startsWith('elbowpad_') || nl.startsWith('elbow_rivet')) return 'elbowpad_' + side;
            if (nl.startsWith('elbow')) {
                return ((minY + maxY) * 0.5 > 1.14) ? ('upperArm_' + side) : ('forearm_' + side);
            }
            if (nl.startsWith('glove_wrist_') || nl.startsWith('glove_pull_')) {
                return 'wrist_smooth_' + side;
            }
            if (nl.startsWith('glove_') || nl.startsWith('finger_') || nl.startsWith('thumb_')) {
                return 'hand_' + side;
            }
            return 'forearm_' + side;
        }

        // 4. 骨盆與腰帶裝備
        const pelvisPrefixes = [
            'pelvis_', 'trouser_', 'rear_stretch_yoke', 'hip_pocket', 'rear_trouser',
            'pant_belt_loop', 'duty_belt', 'cobra_', 'belt_', 'rear_dump', 'rear_ifak', 'trauma_shears'
        ];
        if (pelvisPrefixes.some(p => nl.startsWith(p))) return 'pelvis';

        // 5. 軀幹主體與戰術背心
        if (nl === 'torso_uniform') return 'torso_smooth';
        if (nl.startsWith('dangler_')) return 'spine_chest_blend';
        if (nl.startsWith('vest_') || nl.startsWith('mag_') || nl.startsWith('chest_') ||
            nl.startsWith('tourniquet_') || nl.startsWith('chemlight_') ||
            nl.startsWith('radio_') || nl.startsWith('ptt_') || nl.startsWith('comms_') ||
            nl.startsWith('utility_pouch') || nl.startsWith('rear_assault') || nl.startsWith('rear_pack') ||
            nl.startsWith('rear_callsign') || nl.startsWith('rear_roll') || nl.startsWith('hydration_')) {
            return 'chest';
        }

        return 'generic';
    }

    function computeSkinAttributes(geo, partClass, rawBox, rawHeight) {
        const pos = geo.attributes.position;
        const count = pos.count;
        const skinIndices = new Uint16Array(count * 4);
        const skinWeights = new Float32Array(count * 4);

        const set1 = (i, b0) => {
            const k = i * 4;
            skinIndices[k] = b0;
            skinWeights[k] = 1.0;
        };
        const set2 = (i, b0, w0, b1, w1) => {
            const k = i * 4;
            const sum = w0 + w1 || 1;
            skinIndices[k] = b0;
            skinIndices[k + 1] = b1;
            skinWeights[k] = w0 / sum;
            skinWeights[k + 1] = w1 / sum;
        };

        const rawMinY = rawBox.min.y;
        const h = rawHeight > 0 ? rawHeight : 1.781;
        const rawCenterX = (rawBox.min.x + rawBox.max.x) * 0.5;

        for (let i = 0; i < count; i++) {
            const vx = pos.getX(i);
            const vy = pos.getY(i);
            const ny = (vy - rawMinY) / h;

            switch (partClass) {
                case 'head':
                    set1(i, BONE_INDEX.head);
                    break;
                case 'neck_smooth': {
                    if (vy < 1.505) {
                        const wNeck = smoothstep(1.455, 1.505, vy);
                        set2(i, BONE_INDEX.neck, wNeck, BONE_INDEX.chest, 1 - wNeck);
                    } else {
                        const wHead = smoothstep(1.505, 1.560, vy);
                        set2(i, BONE_INDEX.head, wHead, BONE_INDEX.neck, 1 - wHead);
                    }
                    break;
                }
                case 'collar_smooth': {
                    const wNeck = smoothstep(1.475, 1.530, vy) * 0.55;
                    set2(i, BONE_INDEX.neck, wNeck, BONE_INDEX.chest, 1 - wNeck);
                    break;
                }
                case 'chest':
                    set1(i, BONE_INDEX.chest);
                    break;
                case 'spine_chest_blend': {
                    const wChest = smoothstep(1.02, 1.11, vy);
                    set2(i, BONE_INDEX.chest, wChest, BONE_INDEX.spine, 1 - wChest);
                    break;
                }
                case 'pelvis':
                    set1(i, BONE_INDEX.pelvis);
                    break;
                case 'upperArm_L':
                    set1(i, BONE_INDEX.upperArmL);
                    break;
                case 'upperArm_R':
                    set1(i, BONE_INDEX.upperArmR);
                    break;
                case 'forearm_L':
                    set1(i, BONE_INDEX.forearmL);
                    break;
                case 'forearm_R':
                    set1(i, BONE_INDEX.forearmR);
                    break;
                case 'wrist_smooth_L': {
                    const wForearm = smoothstep(0.870, 0.905, vy);
                    set2(i, BONE_INDEX.forearmL, wForearm, BONE_INDEX.handL, 1 - wForearm);
                    break;
                }
                case 'wrist_smooth_R': {
                    const wForearm = smoothstep(0.870, 0.905, vy);
                    set2(i, BONE_INDEX.forearmR, wForearm, BONE_INDEX.handR, 1 - wForearm);
                    break;
                }
                case 'hand_L':
                    set1(i, BONE_INDEX.handL);
                    break;
                case 'hand_R':
                    set1(i, BONE_INDEX.handR);
                    break;
                case 'elbowpad_L':
                    set2(i, BONE_INDEX.upperArmL, 0.45, BONE_INDEX.forearmL, 0.55);
                    break;
                case 'elbowpad_R':
                    set2(i, BONE_INDEX.upperArmR, 0.45, BONE_INDEX.forearmR, 0.55);
                    break;
                case 'thigh_L':
                    set1(i, BONE_INDEX.thighL);
                    break;
                case 'thigh_R':
                    set1(i, BONE_INDEX.thighR);
                    break;
                case 'shin_L':
                    set1(i, BONE_INDEX.shinL);
                    break;
                case 'shin_R':
                    set1(i, BONE_INDEX.shinR);
                    break;
                case 'boot_smooth_L': {
                    const wShin = smoothstep(0.075, 0.145, vy);
                    set2(i, BONE_INDEX.shinL, wShin, BONE_INDEX.footL, 1 - wShin);
                    break;
                }
                case 'boot_smooth_R': {
                    const wShin = smoothstep(0.075, 0.145, vy);
                    set2(i, BONE_INDEX.shinR, wShin, BONE_INDEX.footR, 1 - wShin);
                    break;
                }
                case 'kneepad_L':
                    set2(i, BONE_INDEX.thighL, 0.35, BONE_INDEX.shinL, 0.65);
                    break;
                case 'kneepad_R':
                    set2(i, BONE_INDEX.thighR, 0.35, BONE_INDEX.shinR, 0.65);
                    break;
                case 'dropleg_hanger_R': {
                    const wPelvis = smoothstep(0.83, 0.95, vy);
                    set2(i, BONE_INDEX.pelvis, wPelvis, BONE_INDEX.thighR, 1 - wPelvis);
                    break;
                }
                case 'dropleg_hanger_L': {
                    const wPelvis = smoothstep(0.83, 0.95, vy);
                    set2(i, BONE_INDEX.pelvis, wPelvis, BONE_INDEX.thighL, 1 - wPelvis);
                    break;
                }
                case 'torso_smooth': {
                    if (vy < 1.04) {
                        const wSpine = smoothstep(0.88, 1.03, vy);
                        set2(i, BONE_INDEX.spine, wSpine, BONE_INDEX.pelvis, 1 - wSpine);
                    } else {
                        const wChest = smoothstep(1.04, 1.22, vy);
                        set2(i, BONE_INDEX.chest, wChest, BONE_INDEX.spine, 1 - wChest);
                    }
                    break;
                }
                case 'arm_smooth_L': {
                    const wChest = (vy > 1.28) ? (1 - smoothstep(0.165, 0.245, vx)) * smoothstep(1.28, 1.38, vy) : 0;
                    const wUpper = smoothstep(1.06, 1.21, vy);
                    if (wChest > 0.01) {
                        set2(i, BONE_INDEX.chest, wChest, BONE_INDEX.upperArmL, 1 - wChest);
                    } else if (vy < 0.91) {
                        const wFore = smoothstep(0.885, 0.91, vy);
                        set2(i, BONE_INDEX.forearmL, wFore, BONE_INDEX.handL, 1 - wFore);
                    } else {
                        set2(i, BONE_INDEX.upperArmL, wUpper, BONE_INDEX.forearmL, 1 - wUpper);
                    }
                    break;
                }
                case 'arm_smooth_R': {
                    const ax = -vx;
                    const wChest = (vy > 1.28) ? (1 - smoothstep(0.165, 0.245, ax)) * smoothstep(1.28, 1.38, vy) : 0;
                    const wUpper = smoothstep(1.06, 1.21, vy);
                    if (wChest > 0.01) {
                        set2(i, BONE_INDEX.chest, wChest, BONE_INDEX.upperArmR, 1 - wChest);
                    } else if (vy < 0.91) {
                        const wFore = smoothstep(0.885, 0.91, vy);
                        set2(i, BONE_INDEX.forearmR, wFore, BONE_INDEX.handR, 1 - wFore);
                    } else {
                        set2(i, BONE_INDEX.upperArmR, wUpper, BONE_INDEX.forearmR, 1 - wUpper);
                    }
                    break;
                }
                case 'leg_smooth_L': {
                    if (vy > 0.78) {
                        const wPelvis = smoothstep(0.80, 0.92, vy);
                        set2(i, BONE_INDEX.pelvis, wPelvis, BONE_INDEX.thighL, 1 - wPelvis);
                    } else if (vy < 0.145) {
                        const wShin = smoothstep(0.085, 0.145, vy);
                        set2(i, BONE_INDEX.shinL, wShin, BONE_INDEX.footL, 1 - wShin);
                    } else {
                        const wThigh = smoothstep(0.42, 0.54, vy);
                        set2(i, BONE_INDEX.thighL, wThigh, BONE_INDEX.shinL, 1 - wThigh);
                    }
                    break;
                }
                case 'leg_smooth_R': {
                    if (vy > 0.78) {
                        const wPelvis = smoothstep(0.80, 0.92, vy);
                        set2(i, BONE_INDEX.pelvis, wPelvis, BONE_INDEX.thighR, 1 - wPelvis);
                    } else if (vy < 0.145) {
                        const wShin = smoothstep(0.085, 0.145, vy);
                        set2(i, BONE_INDEX.shinR, wShin, BONE_INDEX.footR, 1 - wShin);
                    } else {
                        const wThigh = smoothstep(0.42, 0.54, vy);
                        set2(i, BONE_INDEX.thighR, wThigh, BONE_INDEX.shinR, 1 - wThigh);
                    }
                    break;
                }
                default: {
                    const nx = (vx - rawCenterX) / h;
                    if (ny >= 0.87) {
                        set1(i, BONE_INDEX.head);
                    } else if (ny >= 0.83) {
                        const wH = smoothstep(0.83, 0.87, ny);
                        set2(i, BONE_INDEX.head, wH, BONE_INDEX.neck, 1 - wH);
                    } else if (ny >= 0.53) {
                        if (Math.abs(nx) > 0.115) {
                            const isL = nx > 0;
                            const uB = isL ? BONE_INDEX.upperArmL : BONE_INDEX.upperArmR;
                            const fB = isL ? BONE_INDEX.forearmL : BONE_INDEX.forearmR;
                            const hB = isL ? BONE_INDEX.handL : BONE_INDEX.handR;
                            if (ny < 0.51) {
                                set1(i, hB);
                            } else {
                                const wU = smoothstep(0.60, 0.68, ny);
                                set2(i, uB, wU, fB, 1 - wU);
                            }
                        } else if (ny >= 0.65) {
                            set1(i, BONE_INDEX.chest);
                        } else {
                            const wC = smoothstep(0.57, 0.65, ny);
                            set2(i, BONE_INDEX.chest, wC, BONE_INDEX.spine, 1 - wC);
                        }
                    } else {
                        const isL = nx >= 0;
                        const tB = isL ? BONE_INDEX.thighL : BONE_INDEX.thighR;
                        const sB = isL ? BONE_INDEX.shinL : BONE_INDEX.shinR;
                        const ftB = isL ? BONE_INDEX.footL : BONE_INDEX.footR;
                        if (ny > 0.46) {
                            const wP = smoothstep(0.46, 0.53, ny);
                            set2(i, BONE_INDEX.pelvis, wP, tB, 1 - wP);
                        } else if (ny < 0.085) {
                            const wS = smoothstep(0.042, 0.085, ny);
                            set2(i, sB, wS, ftB, 1 - wS);
                        } else {
                            const wT = smoothstep(0.24, 0.30, ny);
                            set2(i, tB, wT, sB, 1 - wT);
                        }
                    }
                    break;
                }
            }
        }

        geo.setAttribute('skinIndex', new CS2.THREE.Uint16BufferAttribute(skinIndices, 4));
        geo.setAttribute('skinWeight', new CS2.THREE.Float32BufferAttribute(skinWeights, 4));
    }

    function buildBoneDefs(scale, rawMinY, rawHeight, offsetX, offsetZ) {
        const h = rawHeight > 0 ? rawHeight : 1.781;
        const r = h / 1.781;
        const p = (x, y, z) => [
            x * r * scale + offsetX,
            (y * r - rawMinY) * scale,
            z * r * scale + offsetZ
        ];

        return {
            pelvis:    p(0.000, 0.900,  0.000),
            spine:     p(0.000, 0.985,  0.000),
            chest:     p(0.000, 1.160,  0.000),
            neck:      p(0.000, 1.485, -0.004),
            head:      p(0.000, 1.555, -0.004),
            upperArmL: p(0.215, 1.400, -0.012),
            forearmL:  p(0.305, 1.135, -0.032),
            handL:     p(0.355, 0.885,  0.005),
            upperArmR: p(-0.215, 1.400, -0.012),
            forearmR:  p(-0.305, 1.135, -0.032),
            handR:     p(-0.355, 0.885,  0.005),
            thighL:    p(0.114, 0.840,  0.006),
            shinL:     p(0.122, 0.480,  0.012),
            footL:     p(0.132, 0.095, -0.008),
            thighR:    p(-0.114, 0.840,  0.006),
            shinR:     p(-0.122, 0.480,  0.012),
            footR:     p(-0.132, 0.095, -0.008)
        };
    }

    function normalizeAndStoreGLTF(gltf) {
        const THREE = CS2.THREE;
        const rawScene = gltf.scene;
        const anims = gltf.animations || [];

        let hasSkinned = false;
        rawScene.traverse((obj) => {
            if (obj.isSkinnedMesh) hasSkinned = true;
            if (obj.isMesh && obj.material) {
                const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
                mats.forEach(m => {
                    if (m.transparent) m.depthWrite = false;
                });
            }
        });

        rawScene.updateMatrixWorld(true);
        const rawBox = new THREE.Box3().setFromObject(rawScene);
        const rawSize = new THREE.Vector3();
        const rawCenter = new THREE.Vector3();
        rawBox.getSize(rawSize);
        rawBox.getCenter(rawCenter);

        const scale = rawSize.y > 0 ? (CT_MODEL_CONFIG.targetHeight / rawSize.y) : 1;
        const offsetX = Math.abs(rawCenter.x) > rawSize.x * 0.2 ? -rawCenter.x * scale : 0;
        const offsetZ = Math.abs(rawCenter.z) > rawSize.z * 0.2 ? -rawCenter.z * scale : 0;

        if (hasSkinned || anims.length > 0) {
            const wrapper = new THREE.Group();
            rawScene.scale.setScalar(scale);
            rawScene.position.set(offsetX, -rawBox.min.y * scale, offsetZ);
            rawScene.rotation.y = CT_MODEL_CONFIG.rotationOffsetY;
            wrapper.add(rawScene);

            ctPreRiggedTemplate = wrapper;
            ctRiggedTemplate = null;
            ctAnimations = anims;

            let meshCount = 0;
            rawScene.traverse(o => { if (o.isMesh) meshCount++; });
            return { ok: true, animCount: anims.length, meshCount, proceduralRig: false };
        }

        const mergeGeometries = CS2.BufferGeometryUtils && CS2.BufferGeometryUtils.mergeGeometries;
        const bakeMatrix = new THREE.Matrix4();
        const rotMat = new THREE.Matrix4().makeRotationY(CT_MODEL_CONFIG.rotationOffsetY);
        const transMat = new THREE.Matrix4().makeTranslation(offsetX, -rawBox.min.y * scale, offsetZ);
        const scaleMat = new THREE.Matrix4().makeScale(scale, scale, scale);
        bakeMatrix.multiplyMatrices(rotMat, transMat).multiply(scaleMat);

        const buckets = new Map();
        const tmpBox = new THREE.Box3();

        rawScene.traverse((obj) => {
            if (!obj.isMesh || !obj.geometry || !obj.material || Array.isArray(obj.material)) return;

            const geo = obj.geometry.clone();
            geo.applyMatrix4(obj.matrixWorld);
            geo.computeBoundingBox();
            tmpBox.copy(geo.boundingBox);

            const cx = (tmpBox.min.x + tmpBox.max.x) * 0.5;
            const partClass = classifyPartName(obj.name, tmpBox.min.y, tmpBox.max.y, cx);

            computeSkinAttributes(geo, partClass, rawBox, rawSize.y);
            geo.applyMatrix4(bakeMatrix);

            if (!buckets.has(obj.material)) buckets.set(obj.material, []);
            buckets.get(obj.material).push(geo);
        });

        const parts = [];
        for (const [mat, geos] of buckets.entries()) {
            if (mergeGeometries && geos.length > 1) {
                try {
                    const hasIndexed = geos.some(g => !!g.index);
                    const hasNonIndexed = geos.some(g => !g.index);
                    const commonAttrs = Object.keys(geos[0].attributes).filter(attr =>
                        geos.every(g => g.attributes[attr])
                    );

                    const prepared = geos.map(g => {
                        const out = (hasIndexed && hasNonIndexed && g.index) ? g.toNonIndexed() : g;
                        for (const key of Object.keys(out.attributes)) {
                            if (!commonAttrs.includes(key)) out.deleteAttribute(key);
                        }
                        return out;
                    });

                    const merged = mergeGeometries(prepared, false);
                    prepared.forEach(g => g.dispose());
                    geos.forEach(g => g.dispose());

                    if (merged) {
                        parts.push({ geometry: merged, material: mat });
                        continue;
                    }
                } catch (err) {
                    console.warn('材質合併退回逐件模式:', err);
                }
            }
            for (const g of geos) {
                parts.push({ geometry: g, material: mat });
            }
        }

        const boneDefs = buildBoneDefs(scale, rawBox.min.y, rawSize.y, offsetX, offsetZ);
        if (CT_MODEL_CONFIG.rotationOffsetY !== 0) {
            const v = new THREE.Vector3();
            for (const k of Object.keys(boneDefs)) {
                v.set(boneDefs[k][0], boneDefs[k][1], boneDefs[k][2]).applyMatrix4(rotMat);
                boneDefs[k] = [v.x, v.y, v.z];
            }
        }

        ctRiggedTemplate = { parts, boneDefs, scale };
        ctPreRiggedTemplate = null;
        ctAnimations = [];

        return { ok: true, animCount: 0, meshCount: parts.length, proceduralRig: true };
    }

    function instantiateProceduralRig(template) {
        const THREE = CS2.THREE;
        const d = template.boneDefs;
        const wrapper = new THREE.Group();

        const makeBone = (name, worldPos, parentBone, parentWorldPos) => {
            const b = new THREE.Bone();
            b.name = name;
            if (parentBone && parentWorldPos) {
                b.position.set(
                    worldPos[0] - parentWorldPos[0],
                    worldPos[1] - parentWorldPos[1],
                    worldPos[2] - parentWorldPos[2]
                );
                parentBone.add(b);
            } else {
                b.position.set(worldPos[0], worldPos[1], worldPos[2]);
                wrapper.add(b);
            }
            return b;
        };

        const pelvis    = makeBone('pelvis',    d.pelvis,    null, null);
        const spine     = makeBone('spine',     d.spine,     pelvis, d.pelvis);
        const chest     = makeBone('chest',     d.chest,     spine, d.spine);
        const neck      = makeBone('neck',      d.neck,      chest, d.chest);
        const head      = makeBone('head',      d.head,      neck, d.neck);
        const upperArmL = makeBone('upperArmL', d.upperArmL, chest, d.chest);
        const forearmL  = makeBone('forearmL',  d.forearmL,  upperArmL, d.upperArmL);
        const handL     = makeBone('handL',     d.handL,     forearmL, d.forearmL);
        const upperArmR = makeBone('upperArmR', d.upperArmR, chest, d.chest);
        const forearmR  = makeBone('forearmR',  d.forearmR,  upperArmR, d.upperArmR);
        const handR     = makeBone('handR',     d.handR,     forearmR, d.forearmR);
        const thighL    = makeBone('thighL',    d.thighL,    pelvis, d.pelvis);
        const shinL     = makeBone('shinL',     d.shinL,     thighL, d.thighL);
        const footL     = makeBone('footL',     d.footL,     shinL, d.shinL);
        const thighR    = makeBone('thighR',    d.thighR,    pelvis, d.pelvis);
        const shinR     = makeBone('shinR',     d.shinR,     thighR, d.thighR);
        const footR     = makeBone('footR',     d.footR,     shinR, d.shinR);

        const boneList = [
            pelvis, spine, chest, neck, head,
            upperArmL, forearmL, handL,
            upperArmR, forearmR, handR,
            thighL, shinL, footL,
            thighR, shinR, footR
        ];

        wrapper.updateMatrixWorld(true);
        const skeleton = new THREE.Skeleton(boneList);
        skeleton.calculateInverses();

        for (const { geometry, material } of template.parts) {
            const sm = new THREE.SkinnedMesh(geometry, material);
            sm.castShadow = true;
            sm.receiveShadow = true;
            sm.frustumCulled = false;
            sm.bind(skeleton);
            wrapper.add(sm);
        }

        const bones = {
            pelvis, spine, chest, neck, head,
            upperArmL, forearmL, handL,
            upperArmR, forearmR, handR,
            thighL, shinL, footL,
            thighR, shinR, footR
        };

        return {
            mesh: wrapper,
            bones,
            restPelvisY: d.pelvis[1],
            scale: template.scale,
            mixer: null,
            isCustomGLB: true
        };
    }

    function getCandidateUrls() {
        const urls = [];
        const linkEl = CS2.dom.ctModelLink;
        if (linkEl) {
            const rawAttr = linkEl.getAttribute('href') || '';
            if (rawAttr && (rawAttr.startsWith('blob:') || rawAttr.startsWith('data:') || rawAttr.startsWith('http'))) {
                urls.push(rawAttr);
            }
            if (linkEl.href && (linkEl.href.startsWith('http') || linkEl.href.startsWith('blob:'))) {
                if (!urls.includes(linkEl.href)) urls.push(linkEl.href);
            }
        }
        for (const u of ['./assets/models/ct.glb', 'assets/models/ct.glb']) {
            if (!urls.includes(u)) urls.push(u);
        }
        return urls;
    }

    async function loadCTModel() {
        const loader = new CS2.GLTFLoader();
        const urls = getCandidateUrls();
        let lastErr = null;

        for (const url of urls) {
            try {
                const gltf = await loader.loadAsync(url);
                return normalizeAndStoreGLTF(gltf);
            } catch (err) {
                lastErr = err;
            }
        }

        console.warn('無法從路徑載入 CT GLB 模型，將先使用預設幾何外觀:', lastErr);
        ctRiggedTemplate = null;
        ctPreRiggedTemplate = null;
        ctAnimations = [];
        return { ok: false, error: lastErr };
    }

    function loadCTModelFromBuffer(arrayBuffer) {
        const loader = new CS2.GLTFLoader();
        return new Promise((resolve) => {
            loader.parse(
                arrayBuffer,
                '',
                (gltf) => resolve(normalizeAndStoreGLTF(gltf)),
                (err) => {
                    console.warn('解析自訂 CT GLB 失敗:', err);
                    resolve({ ok: false, error: err });
                }
            );
        });
    }

    function createFallbackMesh(bodyColor, headColor) {
        const THREE = CS2.THREE;
        const group = new THREE.Group();

        const body = new THREE.Mesh(
            new THREE.CylinderGeometry(0.11, 0.12, 0.56, 12),
            new THREE.MeshStandardMaterial({ color: bodyColor, roughness: 0.7 })
        );
        body.position.y = 0.28;
        group.add(body);

        const head = new THREE.Mesh(
            new THREE.SphereGeometry(0.068, 16, 16),
            new THREE.MeshStandardMaterial({ color: headColor, roughness: 0.6 })
        );
        head.position.y = 0.69;
        group.add(head);

        return group;
    }

    function createCTVisual() {
        if (ctRiggedTemplate) {
            return instantiateProceduralRig(ctRiggedTemplate);
        }
        if (ctPreRiggedTemplate) {
            const cloned = CS2.SkeletonUtils.clone(ctPreRiggedTemplate);
            let mixer = null;
            if (ctAnimations.length > 0) {
                mixer = new CS2.THREE.AnimationMixer(cloned);
                mixer.clipAction(ctAnimations[0]).play();
            }
            return { mesh: cloned, bones: null, restPelvisY: 0, scale: 1, mixer, isCustomGLB: true };
        }
        return { mesh: createFallbackMesh(0x2A52BE, 0x5B84FA), bones: null, restPelvisY: 0, scale: 1, mixer: null, isCustomGLB: false };
    }

    function createTVisual() {
        return { mesh: createFallbackMesh(0xB84A25, 0xE07A5F), bones: null, restPelvisY: 0, scale: 1, mixer: null, isCustomGLB: false };
    }

    CS2.modelLoader = {
        CT_MODEL_CONFIG,
        loadCTModel,
        loadCTModelFromBuffer,
        createCTVisual,
        createTVisual
    };
})();
