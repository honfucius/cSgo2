(() => {
    const s = CS2.state;
    const { WEAPONS, AK_SPRAY_PATTERN, CONSTANTS, SCALE, screenWidth, screenHeight } = CS2;

    let closeBuyMenuCb = () => {};

    function setUiCallbacks({ closeBuyMenu }) {
        closeBuyMenuCb = closeBuyMenu;
    }

    function updateMoneyDisplay() {
        document.getElementById('money-display').innerText = s.money;
        document.getElementById('buy-money').innerText = s.money;
        document.getElementById('btn-buy-ak').disabled = s.money < 2700;
        document.getElementById('btn-buy-ssg').disabled = s.money < 1700;
        document.getElementById('btn-buy-awp').disabled = s.money < 4750;
    }

    function switchWeapon(wep) {
        if (!wep || s.currentWeapon === wep) return;
        s.currentWeapon = wep;
        s.zoomState = 0;
        s.queuedZoomState = 0;
        s.burstCount = 0;
        s.isMouseDown = false;
    }

    function buyWeapon(type) {
        if (type === 'rifle' && s.money >= 2700) {
            s.money -= 2700; s.inventory.primary = WEAPONS.rifle; switchWeapon(s.inventory.primary);
        } else if (type === 'ssg08' && s.money >= 1700) {
            s.money -= 1700; s.inventory.primary = WEAPONS.ssg08; switchWeapon(s.inventory.primary);
        } else if (type === 'sniper' && s.money >= 4750) {
            s.money -= 4750; s.inventory.primary = WEAPONS.sniper; switchWeapon(s.inventory.primary);
        } else if (type === 'pistol') {
            s.inventory.secondary = WEAPONS.pistol; switchWeapon(s.inventory.secondary);
        }
        CS2.scene3d.clearBulletHoles3D();
        updateMoneyDisplay();
        closeBuyMenuCb();
    }

    function getSpread() {
        const wep = s.currentWeapon;
        const runPenaltyMultiplier = wep.id === 'sniper' ? 8500 : (wep.id === 'ssg08' ? 4000 : 2200);
        let currentUnitSpeed = wep.speed;
        if (s.zoomState > 0 && wep.id === 'sniper') currentUnitSpeed = 100;

        const maxAccurateSpeed = currentUnitSpeed * 0.000152 * 0.34;
        const baseInaccuracy = wep.baseSpread * (s.zoomState > 0 ? 0 : 1);
        const runInaccuracy = s.currentSpeed > maxAccurateSpeed ? (s.currentSpeed * runPenaltyMultiplier) : 0;

        const groundZ = CS2.editor.getBlockHeight(Math.floor(s.player.x), Math.floor(s.player.y));
        const airInaccuracy = s.player.z > groundZ
            ? (wep.id === 'ssg08' && Math.abs(s.player.vVel) < 0.015 ? 4 : 120)
            : 0;

        let noscopePenalty = 0;
        if (wep.isSniper && s.zoomState === 0) {
            const basePenalty = wep.id === 'sniper' ? 320 : 110;
            const isStopped = s.currentSpeed < 0.015;
            noscopePenalty = isStopped ? (basePenalty * 0.25) : basePenalty;
        }

        const crouchAccuracyBonus = (s.player.crouchVal > 0.1 && s.player.z <= groundZ + 0.005) ? 0.4 : 1.0;
        return (baseInaccuracy + runInaccuracy + airInaccuracy + noscopePenalty) * crouchAccuracyBonus;
    }

    function handleKill(enemy, isHeadshot) {
        enemy.alive = false;
        s.money += (s.currentWeapon.id === 'knife' ? 1500 : 300);
        updateMoneyDisplay();

        s.killFeed.push({
            weaponId: s.currentWeapon.id,
            isHeadshot,
            victim: enemy.team === 'ct' ? 'CT' : 'T 匪',
            victimTeam: enemy.team,
            time: performance.now()
        });

        setTimeout(() => {
            enemy.alive = true;
            enemy.hp = 100;
            enemy.vx = 0;
            enemy.vy = 0;
            enemy.actualSpeed = 0;
            enemy.moveAngle = Math.random() * Math.PI * 2;
            enemy.facingYaw = Math.atan2(Math.cos(enemy.moveAngle), Math.sin(enemy.moveAngle));
            enemy.timer = Math.floor(Math.random() * 80) + 50;
            enemy.pauseTimer = 0;
            enemy.isMoving = true;
            enemy.speedUnit = Math.random() < 0.4 ? (68 + Math.random() * 42) : (155 + Math.random() * 85);
        }, 4000);
    }

    function shoot() {
        s.isShootingVisual = true;
        setTimeout(() => { s.isShootingVisual = false; }, 40);

        const cx = screenWidth / 2;
        const cy = screenHeight / 2;
        const zoomScale = CS2.scene3d.getZoomScale();
        let hitX = cx, hitY = cy;

        s.currentSpreadPx = getSpread();
        const scaledSpreadPx = s.currentSpreadPx * SCALE;
        const wep = s.currentWeapon;

        // 1. 先依「開槍當下瞄準位置」計算彈著點（尚未加入後座力抬頭）
        let pitchKick = 0;
        let dirKick = 0;

        if (wep.id === 'knife') {
            s.visualRecoilY = -25; s.visualRecoilX = 30;
        } else if (wep.id === 'rifle') {
            const pattern = AK_SPRAY_PATTERN[Math.min(s.burstCount, AK_SPRAY_PATTERN.length - 1)];
            const strokeX = pattern.x * cx * 2.0;
            const strokeY = (pattern.y * zoomScale * 1.5) * SCALE;
            const sprayInaccuracy = s.burstCount * 0.7 * SCALE;

            hitX = cx + strokeX + (Math.random() - 0.5) * (scaledSpreadPx + sprayInaccuracy);
            hitY = cy - strokeY + (Math.random() - 0.5) * (scaledSpreadPx + sprayInaccuracy);

            pitchKick = pattern.y * 0.00055;
            dirKick = pattern.x * 0.12;
            s.visualRecoilY = pattern.y * 0.8;
            s.visualRecoilX = pattern.x * 40;
            s.burstCount++;
        } else if (wep.isSniper) {
            hitX = cx + (Math.random() - 0.5) * scaledSpreadPx;
            hitY = cy + (Math.random() - 0.5) * scaledSpreadPx;
            pitchKick = wep.recoil;
            s.visualRecoilY = wep.recoil * 300;
        } else {
            hitX = cx + (Math.random() - 0.5) * scaledSpreadPx;
            hitY = cy + (Math.random() - 0.5) * scaledSpreadPx;
            pitchKick = WEAPONS.pistol.recoil;
            s.visualRecoilY = WEAPONS.pistol.recoil * 400;
        }

        // 2. 用開槍瞬間的精準準心視角發射 3D 射線判定命中
        const ndcX = (hitX / screenWidth) * 2 - 1;
        const ndcY = -(hitY / screenHeight) * 2 + 1;
        const maxDist = wep.id === 'knife' ? 1.5 : 50;

        const hit = CS2.scene3d.raycastShot(ndcX, ndcY, maxDist);
        if (hit) {
            const data = hit.object.userData;
            if (data && data.type === 'enemy' && data.enemy.alive) {
                const isHead = (data.part === 'head');
                data.enemy.hp -= isHead ? (wep.dmg * wep.headMult) : wep.dmg;
                data.enemy.hitFlinch = 1.0;
                data.enemy.hitFlinchHead = isHead;
                data.enemy.hitFlinchDir = (Math.random() < 0.5 ? -1 : 1) * (0.6 + Math.random() * 0.4);
                s.hitMarkerTime = 12;
                s.isHeadshotFlash = isHead;
                if (data.enemy.hp <= 0) handleKill(data.enemy, isHead);
            } else if (hit.face) {
                CS2.scene3d.spawnBulletHole3D(hit.point, hit.face.normal, hit.object);
            }
        }

        // 3. 命中判定完成後，才套用後座力鏡頭震動與狙擊槍開槍退鏡
        if (pitchKick !== 0) {
            s.player.pitch = Math.min(Math.PI / 2 - 0.05, s.player.pitch + pitchKick);
        }
        if (dirKick !== 0) {
            s.player.dir += dirKick;
        }

        if (wep.isSniper && s.zoomState > 0) {
            s.queuedZoomState = s.zoomState;
            s.zoomState = 0;
        } else {
            s.queuedZoomState = 0;
        }
    }

    function fixedUpdate() {
        const p = s.player;
        const k = s.keys;
        const getBlockHeight = CS2.editor.getBlockHeight;

        p.prevX = p.x; p.prevY = p.y; p.prevZ = p.z; p.prevCrouchVal = p.crouchVal;
        for (const e of s.enemies) { e.prevX = e.x; e.prevY = e.y; }

        if (k.control || k.shift || k.c) p.crouchVal = Math.min(0.45, p.crouchVal + 0.06);
        else p.crouchVal = Math.max(0, p.crouchVal - 0.06);

        let inputY = 0, inputX = 0;
        if (k.w) inputY = 1;
        if (k.s) inputY = -1;
        if (k.a) inputX = -1;
        if (k.d) inputX = 1;

        let wishX = Math.cos(p.dir) * inputY + Math.cos(p.dir + Math.PI / 2) * inputX;
        let wishY = Math.sin(p.dir) * inputY + Math.sin(p.dir + Math.PI / 2) * inputX;
        const wishMag = Math.sqrt(wishX * wishX + wishY * wishY);
        if (wishMag > 0) { wishX /= wishMag; wishY /= wishMag; }

        const frameTime = CONSTANTS.TIME_STEP / 1000;
        let groundZ = getBlockHeight(Math.floor(p.x), Math.floor(p.y));
        let onGround = p.z <= groundZ + 0.005;

        s.currentSpeed = Math.sqrt(p.vx * p.vx + p.vy * p.vy);

        let currentUnitSpeed = s.currentWeapon.speed;
        if (s.zoomState > 0 && s.currentWeapon.id === 'sniper') currentUnitSpeed = 100;

        const baseSpdLimit = currentUnitSpeed * 0.000152;
        let maxSpeed = onGround ? baseSpdLimit : 0.005;
        if (p.crouchVal > 0.1 && onGround) maxSpeed *= 0.34;

        if (onGround) {
            const sv_friction = 5.2, sv_stopspeed = 0.01;
            const control = s.currentSpeed < sv_stopspeed ? sv_stopspeed : s.currentSpeed;
            const drop = control * sv_friction * frameTime;
            const newSpeed = Math.max(0, s.currentSpeed - drop);
            if (s.currentSpeed > 0) {
                p.vx *= (newSpeed / s.currentSpeed);
                p.vy *= (newSpeed / s.currentSpeed);
            }
        }

        const sv_accelerate = onGround ? 5.5 : 2.0;
        const currentProjSpeed = p.vx * wishX + p.vy * wishY;
        const addSpeed = maxSpeed - currentProjSpeed;
        if (addSpeed > 0) {
            let accelSpd = sv_accelerate * frameTime * maxSpeed;
            if (accelSpd > addSpeed) accelSpd = addSpeed;
            p.vx += wishX * accelSpd;
            p.vy += wishY * accelSpd;
        }

        const buffer = 0.2;
        const nextX = p.x + p.vx;
        const nextY = p.y + p.vy;
        const checkX = nextX + (p.vx > 0 ? buffer : -buffer);
        const checkY = nextY + (p.vy > 0 ? buffer : -buffer);

        if (getBlockHeight(Math.floor(checkX), Math.floor(p.y)) <= p.z + 0.01) p.x = nextX; else p.vx = 0;
        if (getBlockHeight(Math.floor(p.x), Math.floor(checkY)) <= p.z + 0.01) p.y = nextY; else p.vy = 0;

        if (k[' '] && onGround && p.crouchVal < 0.1) p.vVel = 0.052;
        p.z += p.vVel;
        groundZ = getBlockHeight(Math.floor(p.x), Math.floor(p.y));
        if (p.z <= groundZ) { p.z = groundZ; p.vVel = 0; onGround = true; } else p.vVel -= 0.003;

        for (const enemy of s.enemies) {
            if (!enemy.alive) continue;

            if (!Number.isFinite(enemy.moveAngle)) {
                enemy.moveAngle = Math.random() * Math.PI * 2;
                enemy.facingYaw = Math.atan2(Math.cos(enemy.moveAngle), Math.sin(enemy.moveAngle));
                enemy.pauseTimer = 0;
                enemy.vx = 0;
                enemy.vy = 0;
                enemy.actualSpeed = 0;
            }

            let targetVx = 0;
            let targetVy = 0;

            if (enemy.pauseTimer > 0) {
                enemy.pauseTimer--;
            } else {
                enemy.timer--;
                if (enemy.timer <= 0) {
                    if (Math.random() < 0.16) {
                        // 16% 機率自然減速停下觀察 0.4 ~ 1.0 秒
                        enemy.pauseTimer = Math.floor(Math.random() * 36) + 24;
                        enemy.timer = Math.floor(Math.random() * 90) + 55;
                    } else {
                        // 自然轉換方向（多數時候微轉或大幅轉彎，而非每次生硬折返）
                        enemy.moveAngle += (Math.random() - 0.5) * Math.PI * 1.4;
                        enemy.speedUnit = Math.random() < 0.42
                            ? (68 + Math.random() * 42)
                            : (155 + Math.random() * 85);
                        enemy.timer = Math.floor(Math.random() * 95) + 55;
                    }
                }

                if (enemy.pauseTimer <= 0) {
                    const targetSpeed = (enemy.speedUnit * 0.000152) * s.enemySpeedMultiplier;
                    targetVx = Math.cos(enemy.moveAngle) * targetSpeed;
                    targetVy = Math.sin(enemy.moveAngle) * targetSpeed;
                }
            }

            // 平滑加減速慣性（讓起跑、轉彎、急停動作自然銜接）
            const accelRate = (targetVx === 0 && targetVy === 0) ? 0.16 : 0.12;
            enemy.vx = (enemy.vx || 0) + (targetVx - (enemy.vx || 0)) * accelRate;
            enemy.vy = (enemy.vy || 0) + (targetVy - (enemy.vy || 0)) * accelRate;

            const oldX = enemy.x;
            const oldY = enemy.y;
            const eNextX = enemy.x + enemy.vx;
            const eNextY = enemy.y + enemy.vy;
            const eBuffer = 0.25;

            let hitWallX = false;
            let hitWallY = false;

            const checkEnemyX = eNextX + (enemy.vx >= 0 ? eBuffer : -eBuffer);
            if (Math.floor(enemy.y) >= 0 && Math.floor(enemy.y) < s.mapHeight &&
                Math.floor(checkEnemyX) >= 0 && Math.floor(checkEnemyX) < s.mapWidth &&
                getBlockHeight(Math.floor(checkEnemyX), Math.floor(enemy.y)) === 0) {
                enemy.x = eNextX;
            } else {
                enemy.vx = 0;
                hitWallX = true;
            }

            const checkEnemyY = eNextY + (enemy.vy >= 0 ? eBuffer : -eBuffer);
            if (Math.floor(checkEnemyY) >= 0 && Math.floor(checkEnemyY) < s.mapHeight &&
                Math.floor(enemy.x) >= 0 && Math.floor(enemy.x) < s.mapWidth &&
                getBlockHeight(Math.floor(enemy.x), Math.floor(checkEnemyY)) === 0) {
                enemy.y = eNextY;
            } else {
                enemy.vy = 0;
                hitWallY = true;
            }

            if (hitWallX || hitWallY) {
                let rdx = Math.cos(enemy.moveAngle);
                let rdy = Math.sin(enemy.moveAngle);
                if (hitWallX) rdx = -rdx;
                if (hitWallY) rdy = -rdy;
                enemy.moveAngle = Math.atan2(rdy, rdx) + (Math.random() - 0.5) * 0.85;
                enemy.timer = Math.floor(Math.random() * 65) + 40;
            }

            // 計算真實世界移動速率（units/sec），用來精準鎖定步頻防止滑步
            const stepDx = enemy.x - oldX;
            const stepDy = enemy.y - oldY;
            const stepDist = Math.sqrt(stepDx * stepDx + stepDy * stepDy);
            enemy.actualSpeed = stepDist / frameTime;
            enemy.isMoving = enemy.actualSpeed > 0.08;

            if (stepDist > 0.0004) {
                enemy.facingYaw = Math.atan2(stepDx, stepDy);
            }
        }

        const now = performance.now();
        if (s.queuedZoomState > 0 && now - s.lastShotTime >= s.currentWeapon.fireRate) {
            s.zoomState = s.queuedZoomState;
            s.queuedZoomState = 0;
        }

        if (now - s.lastShotTime > 280) s.burstCount = 0;
        if (s.isMouseDown && now - s.lastShotTime > s.currentWeapon.fireRate) {
            shoot();
            s.lastShotTime = now;
            if (!s.currentWeapon.isAuto) s.isMouseDown = false;
        }

        if (s.visualRecoilY > 0) s.visualRecoilY -= 0.4;
        else if (s.visualRecoilY < 0) s.visualRecoilY += 2.0;

        if (Math.abs(s.visualRecoilX) > 0) s.visualRecoilX *= 0.85;
        if (s.hitMarkerTime > 0) s.hitMarkerTime--;
    }

    CS2.engine = {
        setUiCallbacks,
        updateMoneyDisplay,
        switchWeapon,
        buyWeapon,
        getSpread,
        fixedUpdate
    };
})();
