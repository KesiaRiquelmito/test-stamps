
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const fs = require('fs');

/* ===== Config ===== */
const BANNER_IMAGE_PATH = './banner.jpg';
const ICON_SVG_PATH     = './icon.svg';
const OUTPUT_PATH       = './stamps.png';

// Tamaño EXACTO de heroImage
const CANVAS_WIDTH_PX  = 1032;
const CANVAS_HEIGHT_PX = 336;

// Sellos
const MAX_STAMPS  = 6; // 1..30
const CURRENT_STAMPS = 1;  // 0..MAX_STAMPS

// Layout y escalas
const GRID_MARGIN_PX        = 16; // margen interno del área de sellos
const MIN_HORIZONTAL_GAP_PX = 30; // separación mínima horizontal (entre sellos y bordes)
const MIN_VERTICAL_GAP_PX   = 20; // separación mínima vertical (entre filas y bordes)
const MIN_STAMP_DIAMETER_PX = 18; // diámetro mínimo del sello
const BORDER_WIDTH_RELATIVE = 0.12; // borde relativo al radio
const ICON_SIZE_RELATIVE    = 0.66; // icono relativo al diámetro

// Colores (manteniendo tus claves)
const colors = {
    activeStampColor:     '#1F1E1F', // sello activo
    inactiveStampColor:   '#AAAAAA', // sello inactivo
    stampBackgroundColor: '#852815', // fondo del círculo
    stampStrokeColor:     '#FFFFFF', // borde del círculo
};

/* ===== Breakpoints ===== */
function computeStampsPerRow(n) {
    if (n <= 0 || n > 30) throw new Error('stampsCount fuera de 1..30');
    if (n <= 5) return [n];
    if (n <= 14) {
        const top = Math.ceil(n / 2);
        return [top, n - top]; // 6->[3,3], 7->[4,3], 8->[4,4], 9->[5,4], 10->[5,5]...
    }
    const basePerRow = Math.ceil(n / 3);
    return [basePerRow, basePerRow, n - 2 * basePerRow]; // 15->[5,5,5], 22->[8,8,6], 28->[10,10,8]
}

/* ===== Helpers icono ===== */
function areClose(a, b, tol = 4) { return Math.abs(a - b) <= tol; }

// Elimina fondo uniforme opaco tomando (0,0) como muestra
function removeUniformBackground(ctx, w, h) {
    const img = ctx.getImageData(0, 0, w, h);
    const d = img.data;
    const bgR = d[0], bgG = d[1], bgB = d[2], bgA = d[3];
    if (bgA < 240) return img; // probablemente sin fondo sólido
    for (let i = 0; i < d.length; i += 4) {
        const r = d[i], g = d[i + 1], b = d[i + 2], a = d[i + 3];
        if (a > 240 && areClose(r, bgR) && areClose(g, bgG) && areClose(b, bgB)) d[i + 3] = 0;
    }
    return img;
}

// Dibuja el SVG monocromo usando su alfa como máscara (nítido)
function drawIconMonochrome(ctx, iconImage, cx, cy, targetSizePx, colorHex) {
    // Mantener proporción del SVG
    const aspect = iconImage.width / iconImage.height;
    let w = targetSizePx, h = targetSizePx;
    if (aspect > 1) h = w / aspect; else w = h * aspect;

    // Offscreen al tamaño final para evitar reescalados posteriores
    const off = createCanvas(Math.max(1, Math.round(w)), Math.max(1, Math.round(h)));
    const ox  = off.getContext('2d');
    ox.imageSmoothingEnabled = true;
    ox.imageSmoothingQuality = 'high';

    // Rasteriza SVG
    ox.drawImage(iconImage, 0, 0, off.width, off.height);

    // Limpia fondo uniforme si existe
    const cleaned = removeUniformBackground(ox, off.width, off.height);
    ox.clearRect(0, 0, off.width, off.height);
    ox.putImageData(cleaned, 0, 0);

    // Tinte monocromo (usa alfa del icono)
    ox.globalCompositeOperation = 'source-in';
    ox.fillStyle = colorHex;
    ox.fillRect(0, 0, off.width, off.height);
    ox.globalCompositeOperation = 'source-over';

    // Pega centrado, coordenadas enteras para nitidez
    ctx.drawImage(off, Math.round(cx - off.width / 2), Math.round(cy - off.height / 2));
}

/* ===== Render ===== */
(async () => {
    if (MAX_STAMPS < 1 || MAX_STAMPS > 30) throw new Error('MAX_STAMPS 1..30');
    if (CURRENT_STAMPS < 0 || CURRENT_STAMPS > MAX_STAMPS) throw new Error('CURRENT_STAMPS inválido');

    const stampsPerRow = computeStampsPerRow(MAX_STAMPS);
    const rowCount = stampsPerRow.length;

    // Canvas EXACTO 1032x336 (sin escala)
    const canvas = createCanvas(CANVAS_WIDTH_PX, CANVAS_HEIGHT_PX);
    const ctx = canvas.getContext('2d');

    // Antialias y reescalado de alta calidad
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    // Fondo banner “cover”
    const banner = await loadImage(BANNER_IMAGE_PATH);
    const bannerAspect = banner.width / banner.height;
    const canvasAspect = CANVAS_WIDTH_PX / CANVAS_HEIGHT_PX;
    let coverW, coverH, coverX, coverY;
    if (bannerAspect > canvasAspect) {
        coverH = CANVAS_HEIGHT_PX;
        coverW = Math.round(coverH * bannerAspect);
        coverX = Math.round((CANVAS_WIDTH_PX - coverW) / 2);
        coverY = 0;
    } else {
        coverW = CANVAS_WIDTH_PX;
        coverH = Math.round(coverW / bannerAspect);
        coverX = 0;
        coverY = Math.round((CANVAS_HEIGHT_PX - coverH) / 2);
    }
    ctx.drawImage(banner, coverX, coverY, coverW, coverH);

    // Área útil
    const workW = CANVAS_WIDTH_PX  - GRID_MARGIN_PX * 2;
    const workH = CANVAS_HEIGHT_PX - GRID_MARGIN_PX * 2;

    // Diámetro limitado por alto
    const maxDByH = Math.floor((workH - (rowCount + 1) * MIN_VERTICAL_GAP_PX) / rowCount);

    // Diámetro limitado por ancho (fila más exigente)
    let maxDByW = Infinity;
    for (const n of stampsPerRow) {
        const dRow = Math.floor((workW - (n + 1) * MIN_HORIZONTAL_GAP_PX) / n);
        maxDByW = Math.min(maxDByW, dRow);
    }

    // Diámetro final y derivados
    const stampDiameterPx = Math.max(MIN_STAMP_DIAMETER_PX, Math.min(maxDByH, maxDByW));
    const stampRadiusPx   = Math.floor(stampDiameterPx / 2);
    const vGap = Math.floor((workH - rowCount * stampDiameterPx) / (rowCount + 1));
    const gridX = GRID_MARGIN_PX;
    const gridY = GRID_MARGIN_PX;
    const borderW = Math.max(2, Math.round(stampRadiusPx * BORDER_WIDTH_RELATIVE));
    const iconTargetPx = Math.max(1, Math.round(stampDiameterPx * ICON_SIZE_RELATIVE));

    // Carga icono
    const iconImg = await loadImage(ICON_SVG_PATH);

    // Dibujo por filas con gaps iguales y coordenadas enteras
    let globalIdx = 0;
    for (let row = 0; row < rowCount; row++) {
        const colsInRow = stampsPerRow[row];
        const hGap = Math.floor((workW - colsInRow * stampDiameterPx) / (colsInRow + 1));
        const centerY = gridY + vGap * (row + 1) + stampDiameterPx * row + Math.floor(stampDiameterPx / 2);

        for (let col = 0; col < colsInRow; col++) {
            const centerX = gridX + hGap * (col + 1) + stampDiameterPx * col + Math.floor(stampDiameterPx / 2);

            // Fondo circular
            ctx.beginPath();
            ctx.arc(Math.round(centerX), Math.round(centerY), stampRadiusPx, 0, Math.PI * 2);
            ctx.closePath();
            ctx.fillStyle = colors.stampBackgroundColor;
            ctx.fill();

            // Borde (ancho entero)
            ctx.strokeStyle = colors.stampStrokeColor;
            ctx.lineWidth = borderW;
            ctx.stroke();

            // Icono activo/inactivo
            const isActive = globalIdx < CURRENT_STAMPS;
            const iconColor = isActive ? colors.activeStampColor : colors.inactiveStampColor;
            drawIconMonochrome(ctx, iconImg, Math.round(centerX), Math.round(centerY), iconTargetPx, iconColor);

            globalIdx++;
        }
    }

    fs.writeFileSync(OUTPUT_PATH, canvas.toBuffer('image/png'));
    console.log(`saved ${OUTPUT_PATH} • ${CANVAS_WIDTH_PX}x${CANVAS_HEIGHT_PX} • layout ${stampsPerRow.join('x')}`);
})();
