(() => {
    const s = CS2.state;
    const { ctx, editorUI, buyMenuUI } = CS2.dom;
    const { SCALE, screenWidth, screenHeight, SVGS, AK_SPRAY_PATTERN } = CS2;

    function drawGun(yOffset) {
        if (s.zoomState > 0) return;
        const kickBackX = s.visualRecoilX * 0.8 * SCALE;
        const kickBackY = s.visualRecoilY * 2.2 * SCALE;
        const viewmodelY = Math.max(-40 * SCALE, Math.min(40 * SCALE, yOffset * 0.08 * SCALE));
        const bx = screenWidth / 2 + 50 * SCALE + kickBackX;
        const by = screenHeight + kickBackY;
        const ay = viewmodelY;
        const wep = s.currentWeapon;

        if (wep.id === 'knife') {
            ctx.fillStyle = '#aaa';
            ctx.beginPath();
            ctx.moveTo(bx + 15 * SCALE, by - 60 * SCALE + ay);
            ctx.lineTo(bx + 30 * SCALE, by - 60 * SCALE + ay);
            ctx.lineTo(bx + 30 * SCALE, by - 160 * SCALE + ay);
            ctx.lineTo(bx + 15 * SCALE, by - 190 * SCALE + ay);
            ctx.fill();
            ctx.fillStyle = '#222';
            ctx.fillRect(bx + 10 * SCALE, by - 60 * SCALE + ay, 25 * SCALE, 80 * SCALE);
            ctx.fillStyle = '#111';
            ctx.fillRect(bx + 5 * SCALE, by - 65 * SCALE + ay, 35 * SCALE, 10 * SCALE);
            return;
        }

        ctx.fillStyle = wep.gunColor;
        ctx.beginPath();
        const gunWidth = (wep.id === 'pistol' ? 30 : (wep.id === 'ssg08' ? 42 : 50)) * SCALE;
        const gunLength = (wep.id === 'sniper' ? 180 : 150) * SCALE;

        ctx.moveTo(bx, by);
        ctx.lineTo(bx + gunWidth, by - 120 * SCALE + ay);
        ctx.lineTo(bx + gunWidth + 50 * SCALE, by - 120 * SCALE + ay);
        ctx.lineTo(bx + gunLength, by);
        ctx.fill();

        ctx.fillStyle = '#111';
        const barrelX = bx + gunWidth;
        const barrelY = by - 130 * SCALE + ay;
        ctx.fillRect(barrelX, barrelY, (wep.id === 'pistol' ? 40 : 80) * SCALE, 10 * SCALE);

        if (s.isShootingVisual) {
            const flashSize = ((wep.id === 'sniper' ? 25 : 15) + Math.random() * 15) * SCALE;
            ctx.fillStyle = '#FF8C00';
            ctx.beginPath(); ctx.arc(barrelX + 10 * SCALE, barrelY + 5 * SCALE, flashSize, 0, Math.PI * 2); ctx.fill();
            ctx.fillStyle = '#FFFFCC';
            ctx.beginPath(); ctx.arc(barrelX + 10 * SCALE, barrelY + 5 * SCALE, flashSize * 0.5, 0, Math.PI * 2); ctx.fill();
        }
    }

    function renderHUD() {
        ctx.clearRect(0, 0, screenWidth, screenHeight);
        if (editorUI.style.display === 'flex' || buyMenuUI.style.display === 'flex') return;

        const now = performance.now();
        const cx = screenWidth / 2;
        const cy = screenHeight / 2;
        const zoomScale = CS2.scene3d.getZoomScale();

        // 擊殺資訊欄
        s.killFeed = s.killFeed.filter(k => now - k.time < 4000);
        ctx.font = `bold ${Math.floor(14 * SCALE)}px sans-serif`;
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";

        let feedY = 40 * SCALE;
        for (const k of s.killFeed) {
            const feedAlpha = Math.max(0, 1 - (now - k.time) / 4000);
            const wYou = ctx.measureText("你").width;
            const wVictim = ctx.measureText(k.victim).width;

            const wepIconWidth = (k.weaponId === 'sniper' || k.weaponId === 'ssg08') ? 50 * SCALE : 40 * SCALE;
            const wepIconHeight = 16 * SCALE;
            const hsIconSize = k.isHeadshot ? 14 * SCALE : 0;
            const hsGap = k.isHeadshot ? 6 * SCALE : 0;

            const boxWidth = wYou + (8 * SCALE) + wepIconWidth + (8 * SCALE) + hsIconSize + hsGap + wVictim + (24 * SCALE);
            const xStart = screenWidth - (15 * SCALE) - boxWidth;

            ctx.fillStyle = `rgba(15, 15, 15, ${feedAlpha * 0.65})`;
            ctx.fillRect(xStart, feedY - (13 * SCALE), boxWidth, 26 * SCALE);

            let renderX = xStart + (12 * SCALE);
            ctx.fillStyle = `rgba(100, 255, 100, ${feedAlpha})`;
            ctx.fillText("你", renderX, feedY);
            renderX += wYou + (8 * SCALE);

            let weaponImg = SVGS.pistol;
            if (k.weaponId === 'knife') weaponImg = SVGS.knife;
            else if (k.weaponId === 'rifle') weaponImg = SVGS.rifle;
            else if (k.weaponId === 'sniper' || k.weaponId === 'ssg08') weaponImg = SVGS.sniper;

            ctx.globalAlpha = feedAlpha;
            ctx.drawImage(weaponImg, renderX, feedY - (wepIconHeight / 2), wepIconWidth, wepIconHeight);
            renderX += wepIconWidth + (8 * SCALE);

            if (k.isHeadshot) {
                ctx.drawImage(SVGS.hs, renderX, feedY - (hsIconSize / 2), hsIconSize, hsIconSize);
                renderX += hsIconSize + hsGap;
            }
            ctx.globalAlpha = 1.0;

            ctx.fillStyle = k.victimTeam === 'ct'
                ? `rgba(91, 132, 250, ${feedAlpha})`
                : `rgba(224, 122, 95, ${feedAlpha})`;
            ctx.fillText(k.victim, renderX, feedY);
            feedY += 30 * SCALE;
        }
        ctx.textBaseline = "alphabetic";

        // 準心與狙擊鏡
        s.currentSpreadPx = CS2.engine.getSpread();
        const scaledSpreadPx = s.currentSpreadPx * SCALE;

        if (s.zoomState > 0) {
            ctx.fillStyle = '#000';
            ctx.beginPath();
            ctx.rect(0, 0, screenWidth, screenHeight);
            ctx.arc(cx, cy, cy, 0, Math.PI * 2, true);
            ctx.fill();

            ctx.lineWidth = 4 * SCALE;
            ctx.strokeStyle = '#000';
            ctx.beginPath(); ctx.arc(cx, cy, cy, 0, Math.PI * 2); ctx.stroke();

            ctx.save();
            const blurAmount = Math.min(8 * SCALE, scaledSpreadPx * 0.05);
            const baseAlpha = Math.max(0.4, 1 - (s.currentSpreadPx * 0.0015));
            ctx.strokeStyle = '#000';

            if (blurAmount > 0.5) {
                ctx.globalAlpha = baseAlpha * 0.3;
                ctx.lineWidth = (2 * SCALE) + blurAmount * 1.5;
                ctx.beginPath(); ctx.moveTo(cx - cy, cy); ctx.lineTo(cx + cy, cy); ctx.stroke();
                ctx.beginPath(); ctx.moveTo(cx, 0); ctx.lineTo(cx, screenHeight); ctx.stroke();

                ctx.globalAlpha = baseAlpha * 0.6;
                ctx.lineWidth = (2 * SCALE) + blurAmount * 0.5;
                ctx.beginPath(); ctx.moveTo(cx - cy, cy); ctx.lineTo(cx + cy, cy); ctx.stroke();
                ctx.beginPath(); ctx.moveTo(cx, 0); ctx.lineTo(cx, screenHeight); ctx.stroke();
            }

            ctx.globalAlpha = baseAlpha;
            ctx.lineWidth = 2 * SCALE;
            ctx.beginPath(); ctx.moveTo(cx - cy, cy); ctx.lineTo(cx + cy, cy); ctx.stroke();
            ctx.beginPath(); ctx.moveTo(cx, 0); ctx.lineTo(cx, screenHeight); ctx.stroke();
            ctx.restore();
        } else if (!s.currentWeapon.isSniper) {
            let akOffsetX = 0, akOffsetY = 0;
            if (s.currentWeapon.id === 'rifle' && s.burstCount > 0) {
                const pIdx = Math.min(s.burstCount - 1, AK_SPRAY_PATTERN.length - 1);
                const pattern = AK_SPRAY_PATTERN[pIdx];
                akOffsetX = pattern.x * cx * 2.0;
                akOffsetY = (pattern.y * zoomScale * 1.5) * SCALE;
            }
            const ccx = cx + akOffsetX;
            const ccy = cy - akOffsetY;
            const dynGap = s.crosshair.dynamic ? scaledSpreadPx : 0;
            const finalGap = (s.crosshair.gap * SCALE) + dynGap;
            const cLen = s.crosshair.len * SCALE;
            const cThick = s.crosshair.thick * SCALE;

            ctx.fillStyle = s.crosshair.color;
            ctx.fillRect(ccx - finalGap - cLen, ccy - cThick / 2, cLen, cThick);
            ctx.fillRect(ccx + finalGap, ccy - cThick / 2, cLen, cThick);
            ctx.fillRect(ccx - cThick / 2, ccy - finalGap - cLen, cThick, cLen);
            ctx.fillRect(ccx - cThick / 2, ccy + finalGap, cThick, cLen);

            if (s.crosshair.dot) {
                ctx.fillRect(ccx - cThick / 2, ccy - cThick / 2, cThick, cThick);
            }
        }

        // 命中標記
        if (s.hitMarkerTime > 0) {
            ctx.strokeStyle = s.isHeadshotFlash ? '#FF0000' : '#FFFFFF';
            ctx.lineWidth = 2 * SCALE;
            ctx.beginPath();
            const mGap = 6 * SCALE, mLen = 12 * SCALE;
            ctx.moveTo(cx - mGap, cy - mGap); ctx.lineTo(cx - mGap - mLen, cy - mGap - mLen);
            ctx.moveTo(cx + mGap, cy + mGap); ctx.lineTo(cx + mGap + mLen, cy + mGap + mLen);
            ctx.moveTo(cx - mGap, cy + mGap); ctx.lineTo(cx - mGap - mLen, cy + mGap + mLen);
            ctx.moveTo(cx + mGap, cy - mGap); ctx.lineTo(cx + mGap + mLen, cy - mGap - mLen);
            ctx.stroke();
        }

        drawGun(s.player.pitch * 220 - (s.player.z * 50) + (s.player.crouchVal * 30));
    }

    CS2.renderer = { renderHUD };
})();
