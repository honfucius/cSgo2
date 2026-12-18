window.CS2 = window.CS2 || {};

(() => {
    const glCanvas = document.getElementById('glCanvas');
    const hudCanvas = document.getElementById('hudCanvas');
    const ctx = hudCanvas.getContext('2d');

    const createSvgImage = (src) => {
        const img = new Image();
        img.src = src;
        return img;
    };

    const WEAPONS = {
        knife:  { id: 'knife',  name: "Knife",    dmg: 55,  headMult: 1, fireRate: 400,  recoil: 0,     baseSpread: 0,   isAuto: false, isSniper: false, gunColor: '#aaa',    speed: 250 },
        pistol: { id: 'pistol', name: "Glock-18", dmg: 25,  headMult: 4, fireRate: 150,  recoil: 0.012, baseSpread: 1.2, isAuto: false, isSniper: false, gunColor: '#333',    speed: 240 },
        rifle:  { id: 'rifle',  name: "AK-47",    dmg: 36,  headMult: 4, fireRate: 100,  recoil: 0,     baseSpread: 0.6, isAuto: true,  isSniper: false, gunColor: '#5a3a22', speed: 215 },
        ssg08:  { id: 'ssg08',  name: "SSG 08",   dmg: 72,  headMult: 4, fireRate: 850,  recoil: 0.022, baseSpread: 0,   isAuto: false, isSniper: true,  gunColor: '#4a5568', speed: 230 },
        sniper: { id: 'sniper', name: "AWP",      dmg: 115, headMult: 4, fireRate: 1200, recoil: 0.045, baseSpread: 0,   isAuto: false, isSniper: true,  gunColor: '#254a25', speed: 200 }
    };

    const AK_SPRAY_PATTERN = [
        {x: 0.000, y: 0.0},  {x: 0.000, y: 3.5},  {x: -0.002, y: 7.5}, {x: -0.005, y: 12.0}, {x: -0.004, y: 16.5},
        {x: 0.004, y: 20.0}, {x: 0.012, y: 22.5}, {x: 0.021, y: 24.0}, {x: 0.027, y: 24.5},  {x: 0.030, y: 24.0},
        {x: 0.018, y: 23.0}, {x: -0.002, y: 22.0},{x: -0.016, y: 21.0},{x: -0.028, y: 21.5}, {x: -0.036, y: 22.0},
        {x: -0.038, y: 22.5},{x: -0.030, y: 22.0},{x: -0.015, y: 21.5},{x: 0.004, y: 22.0},  {x: 0.020, y: 22.5},
        {x: 0.026, y: 23.0}, {x: 0.018, y: 22.5}, {x: 0.002, y: 21.5}, {x: -0.014, y: 21.5}, {x: -0.023, y: 22.0},
        {x: -0.025, y: 22.5},{x: -0.012, y: 22.0},{x: 0.003, y: 21.5}, {x: 0.015, y: 22.0},  {x: 0.008, y: 22.0}
    ];

    CS2.dom = {
        wrapper: document.getElementById('game-wrapper'),
        glCanvas,
        hudCanvas,
        ctx,
        overlay: document.getElementById('overlay'),
        editorUI: document.getElementById('editor'),
        buyMenuUI: document.getElementById('buy-menu'),
        gridUI: document.getElementById('grid'),
        hud: document.getElementById('hud'),
        modelStatus: document.getElementById('model-status'),
        ctModelLink: document.getElementById('ct-model-link')
    };

    CS2.screenWidth = hudCanvas.width;
    CS2.screenHeight = hudCanvas.height;
    CS2.SCALE = CS2.screenWidth / 640;

    CS2.CONSTANTS = {
        WALL_HEIGHT: 1.0,
        EYE_HEIGHT: 0.68,
        ENEMY_HEIGHT: 0.76,
        BASE_VFOV: 60,
        ZOOM1_VFOV: 22,
        ZOOM2_VFOV: 8,
        TIME_STEP: 1000 / 60
    };

    CS2.WEAPONS = WEAPONS;
    CS2.AK_SPRAY_PATTERN = AK_SPRAY_PATTERN;

    CS2.SVGS = {
        knife:  createSvgImage("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 40 20' fill='%23fff'%3E%3Cpath d='M6,11 h8 v3 h-8 z M13,9 h2 v7 h-2 z M15,11 h16 l3,-3 h-19 z'/%3E%3C/svg%3E"),
        pistol: createSvgImage("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 40 20' fill='%23fff'%3E%3Cpath d='M10,8 h16 v4 h-16 z M10,12 h5 v6 h-5 z'/%3E%3C/svg%3E"),
        rifle:  createSvgImage("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 40 20' fill='%23fff'%3E%3Cpath d='M2,10 h6 v4 h-6 z M8,9 h14 v4 h-14 z M14,13 h4 l-1,6 h-4 z M22,9 h12 v2 h-12 z M8,13 h3 v4 h-3 z M26,8 h2 v2 h-2 z'/%3E%3C/svg%3E"),
        sniper: createSvgImage("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 50 20' fill='%23fff'%3E%3Cpath d='M2,10 h8 v4 h-8 z M10,9 h12 v4 h-12 z M14,13 h3 v4 h-3 z M22,9 h24 v2 h-24 z M14,6 h8 v2 h-8 z M10,13 h2 v3 h-2 z'/%3E%3C/svg%3E"),
        hs:     createSvgImage("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23FF3333' stroke-width='2.5'%3E%3Ccircle cx='12' cy='12' r='10'/%3E%3Ccircle cx='12' cy='12' r='6'/%3E%3Ccircle cx='12' cy='12' r='2' fill='%23FF3333'/%3E%3C/svg%3E")
    };

    const inventory = { primary: null, secondary: WEAPONS.pistol, melee: WEAPONS.knife };

    CS2.state = {
        sensitivity: 2.5,
        enemySpeedMultiplier: 1.0,
        showHitboxes: false,
        crosshair: { len: 6, thick: 2, gap: 3, color: '#00ff00', dot: false, dynamic: true },

        money: 10000,
        inventory,
        currentWeapon: inventory.secondary,
        lastShotTime: 0,
        burstCount: 0,
        killFeed: [],

        zoomState: 0,
        queuedZoomState: 0,
        visualRecoilY: 0,
        visualRecoilX: 0,

        mapWidth: 16,
        mapHeight: 16,
        map: [],
        enemies: [],
        currentTool: 'wall',

        player: {
            x: 1.5, y: 1.5, z: 0, vx: 0, vy: 0,
            dir: Math.PI / 2, pitch: 0,
            vVel: 0, crouchVal: 0,
            prevX: 1.5, prevY: 1.5, prevZ: 0, prevCrouchVal: 0
        },

        keys: { w: false, s: false, a: false, d: false, ' ': false, control: false, shift: false, c: false },
        isShootingVisual: false,
        hitMarkerTime: 0,
        isHeadshotFlash: false,
        currentSpeed: 0,
        currentSpreadPx: 0,
        isMouseDown: false,
        isLocked: false
    };
})();
