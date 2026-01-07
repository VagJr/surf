const canvas = document.getElementById("gameCanvas");
const ctx = canvas.getContext("2d");
const miniCanvas = document.getElementById("minimap");
const miniCtx = miniCanvas.getContext("2d");
const socket = io();

canvas.width = window.innerWidth;
canvas.height = window.innerHeight;
miniCanvas.width = 150;
miniCanvas.height = 150;

// ===== FÍSICA DE ONDAS GIGANTES ===
const PHYS = {
    waterFriction: 0.985,   
    sideFriction: 0.08,     
    turnSpeed: 0.060,       
    paddleSpeed: 0.25,      
    
    // ONDA
    waveGravity: 0.90,  // Gravidade forte para drops agressivos
    autoThrust: 0.75,   // Mais empuxo natural da onda
    stickiness: 0.25,   // MENOS cola: permite subir e descer livremente
    
    gravityAir: 0.55,
    maxSpeed: 28        // Velocidade máxima aumentada para ondas maiores
};

let myId = null;
let waves = [];
let particles = [];
let foamTrails = []; 

// CONFIGURAÇÃO MONSTRUOSA
let oceanConfig = { 
    amplitude: 580,     // Altura massiva
    frequency: 0.0005 
};

const camera = { x: 0, y: 0, z: 0 }; 

const player = {
    x: 4000, y: 4000, z: 0,
    vx: 0, vy: 0, vz: 0, 
    angle: -Math.PI*0.75,
    roll: 0, pitch: 0,
    color: '#D2691E'
};
let remotePlayers = {};

const keys = {};
onkeydown = e => keys[e.code] = true;
onkeyup = e => keys[e.code] = false;

// ===== LEITURA DA ONDA (MATEMÁTICA DA PAREDE AMPLA) =====
function getWaterInfo(x, y, t) {
    let z = 0;
    let slopeX = 0;
    let slopeY = 0;
    let isWall = false;
    let isTube = false;
    let pocketStrength = 0;

    // Marola Base
    z += Math.sin(x * 0.004 + t * 0.01) * 2.0;

    for (const w of waves) {
        const dx = x - w.x;
        const dy = y - w.y;
        
        if (dx*dx + dy*dy > 15000000) continue; // Renderiza mais longe

        const lx = dx * Math.cos(-w.dir) - dy * Math.sin(-w.dir); 
        const ly = dx * Math.sin(-w.dir) + dy * Math.cos(-w.dir);

        if (Math.abs(ly) < w.width / 2) {
            // AUMENTO DA ÁREA ATIVA DA ONDA
            const thickness = 900; // Parede muito mais larga (rampão)
            
            if (Math.abs(lx) < thickness) {
                const phase = lx / thickness; 
                
                // Formato da Onda
                const shift = 0.4; // Pico deslocado para frente
                const shiftedPhase = phase + shift;
                
                // Curva mais suave e larga (2.2 em vez de 3.0)
                let shape = Math.exp(-Math.pow(shiftedPhase * 2.2, 2));

                // INVERGADURA DA ONDA (Skew Vertical)
                // Isso faz a frente da onda ser um paredão vertical
                if (shiftedPhase < 0) {
                    shape *= 1 + Math.abs(shiftedPhase) * 2.8;
                }

                z += shape * oceanConfig.amplitude * w.power;

                // === CÁLCULO DE FORÇAS AMPLIADO ===
                
                // Pocketzão: Área de força agora é mais ampla (0.2 até 0.95 da altura)
                if (shape > 0.2 && shape < 0.98) {
                    pocketStrength = 1.0 - Math.abs(shape - 0.55) * 1.5;
                    pocketStrength = Math.max(0, pocketStrength); 
                }

                let force = 0;
                
                // Na parede (Active Zone)
                if (shiftedPhase < 0 && shape > 0.15) {
                     isWall = true;
                     
                     // Gravidade Progressiva:
                     // No topo (shape 1.0) a gravidade é 2x mais forte que na base.
                     // Isso permite subir, mas te joga pra baixo se perder velocidade.
                     let gravityPull = shape * 1.8; 
                     
                     // Empuxo Frontal (Velocidade)
                     let forwardPush = pocketStrength * 2.0; 

                     force = (gravityPull + forwardPush) * w.power;
                     
                     if (shape > 0.90) isTube = true; 
                } else if (shiftedPhase > 0) {
                     force = -0.3 * shape; 
                }

                slopeX += Math.cos(w.dir) * force;
                slopeY += Math.sin(w.dir) * force;
            }
        }
    }
    return { z, slopeX, slopeY, isWall, isTube, pocketStrength };
}

// ===== UPDATE (FÍSICA) =====
let time = 0;
function updatePhysics() {
    time++;

    const speedTotal = Math.sqrt(player.vx**2 + player.vy**2);
    let turnAuth = PHYS.turnSpeed;
    // Menos curva se estiver muito rápido, mas permite carver
    if (speedTotal > 20) turnAuth *= 0.85; 

    if (keys.ArrowLeft) player.angle -= turnAuth;
    if (keys.ArrowRight) player.angle += turnAuth;
    
    const cos = Math.cos(player.angle);
    const sin = Math.sin(player.angle);

    const water = getWaterInfo(player.x, player.y, time);
    const diffZ = water.z - player.z;
    let surfing = false;

    // Colisão / Surf
    if (diffZ > -25) { 
        surfing = true;
        
        // Stickiness Dinâmico:
        // Se a onda está subindo (diffZ > 0), cola rápido.
        // Se a onda desceu (diffZ < 0), cola devagar (permite aéreo).
        let dynamicStick = (diffZ > 0) ? 0.8 : PHYS.stickiness;
        player.z += diffZ * dynamicStick; 
        
        if (Math.abs(diffZ) < 10) player.z = water.z;
        player.vz = 0; 

        // === FÍSICA DE CARVING NA PAREDE ===
        // Calcula se o jogador está subindo ou descendo a parede
        const slopeAlignment = (water.slopeX * cos) + (water.slopeY * sin);

        if (water.isWall) {
            // TURBO: Se apontar pra baixo (descendo a ladeira)
            if (slopeAlignment > 0) {
                const turbo = slopeAlignment * PHYS.autoThrust * 2.0; 
                player.vx += cos * turbo;
                player.vy += sin * turbo;
            } 
            // SUÇÃO: Se apontar pra cima (subindo), perde velocidade menos rápido
            // Isso permite escalar a parede
            else {
                // Freio natural da gravidade (reduzido para permitir subida)
                player.vx += water.slopeX * 0.05; 
                player.vy += water.slopeY * 0.05;
            }
        }

        // Remada
        if (keys.ArrowUp && (speedTotal < 10 && !water.isWall)) {
            player.vx += cos * PHYS.paddleSpeed;
            player.vy += sin * PHYS.paddleSpeed;
        }

        // Gravidade Global da Onda (Sempre te empurra na direção do swell)
        player.vx += water.slopeX * PHYS.waveGravity;
        player.vy += water.slopeY * PHYS.waveGravity;

    } else {
        // No Ar (Aéreo ou Drop Atrasado)
        player.vz -= PHYS.gravityAir;
        player.z += player.vz;
    }

    if (player.z < water.z - 50) player.z = water.z - 50;

    // Atrito
    const vFwd = player.vx * cos + player.vy * sin;
    const vSide = player.vx * -sin + player.vy * cos;

    let fwdFric = surfing ? PHYS.waterFriction : 0.98;
    // Na parede é liso (vidro)
    if (water.isWall) fwdFric = 0.998; 

    let sideFric = PHYS.sideFriction; 
    // Cavada forte (Space)
    if (keys.Space) sideFric = 0.92; 

    const fFwd = vFwd * fwdFric;
    const fSide = vSide * sideFric;

    player.vx = fFwd * cos - fSide * sin;
    player.vy = fFwd * sin + fSide * cos;

    // Limite de Velocidade
    const finalSpeed = Math.sqrt(player.vx**2 + player.vy**2);
    if (finalSpeed > PHYS.maxSpeed) {
        const ratio = PHYS.maxSpeed / finalSpeed;
        player.vx *= ratio;
        player.vy *= ratio;
    }

    player.x += player.vx;
    player.y += player.vy;

    // Visual da Prancha
    const slopeDir = (water.slopeX * cos + water.slopeY * sin);
    const targetPitch = (keys.ArrowUp ? -0.1 : 0) - (slopeDir * 0.4); 
    player.pitch += (targetPitch - player.pitch) * 0.15;
    
    const targetRoll = (keys.ArrowRight?0.8:(keys.ArrowLeft?-0.8:0)) * (finalSpeed/20);
    player.roll += (targetRoll - player.roll) * 0.1;

    // Rastro
    if (finalSpeed > 8 && surfing) {
        foamTrails.push({ x:player.x, y:player.y, z:water.z+2, life:1.0, width: finalSpeed });
    }

    camera.x += (player.x - camera.x) * 0.1;
    camera.y += (player.y - camera.y) * 0.1;
    camera.z += (player.z - camera.z) * 0.08;

    if (myId) {
        document.getElementById("speed").innerText = Math.floor(finalSpeed * 3);
        socket.emit('playerInput', {
            x: player.x, y: player.y, z: player.z,
            angle: player.angle, roll: player.roll, pitch: player.pitch, color: player.color
        });
    }
    updateParticles();
}

// ===== RENDER (VISUAL AMPLIADO) =====
function drawOcean() {
    const cx = canvas.width / 2;
    const cy = canvas.height / 2;
    const step = 40; 
    const range = 1800; // Renderiza mais longe

    const startX = Math.floor((player.x - range) / step) * step;
    const endX = Math.floor((player.x + range) / step) * step;
    const startY = Math.floor((player.y - range) / step) * step;
    const endY = Math.floor((player.y + range) / step) * step;

    for (let y = startY; y < endY; y += step) {
        ctx.beginPath();
        let first = true;
        let avgZ = 0; let count = 0;
        let maxZ = -9999; 
        
        let powerLinePoints = []; 

        for (let x = startX; x < endX; x += 40) {
            const w = getWaterInfo(x, y, time);
            avgZ += w.z; count++;
            if(w.z > maxZ) maxZ = w.z;

            const sx = (x - player.x) + cx;
            const sy = (y - player.y) + cy - (w.z - camera.z);

            if (first) { ctx.moveTo(sx, sy); first = false; }
            else ctx.lineTo(sx, sy);

            if (w.pocketStrength > 0.6) {
                powerLinePoints.push({x: sx, y: sy});
            }
        }

        // Fecha o polígono bem fundo para cobrir a tela em drops grandes
        ctx.lineTo(canvas.width + 600, canvas.height + 800);
        ctx.lineTo(-600, canvas.height + 800);
        ctx.closePath();

        avgZ /= count;
        const relativeH = avgZ; 
        
        // COR DO MAR
        let r=5, g=40, b=80; 
        // Parede iluminada
        if (relativeH > 100) {
            const depth = Math.min(1, (relativeH - 100) / 400);
            r = 5 + (20 * depth); 
            g = 40 + (60 * depth); 
            b = 80 + (80 * depth);
        }

        ctx.fillStyle = `rgb(${r},${g},${b})`;
        ctx.fill();
        
        ctx.strokeStyle = `rgba(255,255,255, 0.04)`;
        ctx.lineWidth = 1;
        ctx.stroke();

        // RÉGUA DE FORÇA (Visualizador)
        if (powerLinePoints.length > 1) {
            ctx.beginPath();
            ctx.moveTo(powerLinePoints[0].x, powerLinePoints[0].y);
            for(let i=1; i<powerLinePoints.length; i++) {
                if(Math.abs(powerLinePoints[i].x - powerLinePoints[i-1].x) < 150) {
                     ctx.lineTo(powerLinePoints[i].x, powerLinePoints[i].y);
                } else {
                     ctx.moveTo(powerLinePoints[i].x, powerLinePoints[i].y);
                }
            }
            ctx.strokeStyle = "rgba(255, 50, 50, 0.5)"; 
            ctx.lineWidth = 4;
            ctx.stroke();
        }

        // LIP / CRISTA
        if (maxZ > oceanConfig.amplitude * 0.85) {
            ctx.beginPath();
            let firstLip = true;
            for (let x = startX; x < endX; x += 40) {
                const w = getWaterInfo(x, y, time);
                const sx = (x - player.x) + cx;
                const sy = (y - player.y) + cy - (w.z - camera.z);
                
                if (firstLip) { ctx.moveTo(sx, sy); firstLip = false; }
                else ctx.lineTo(sx, sy);
            }
            ctx.strokeStyle = "rgba(200, 235, 255, 0.85)";
            ctx.lineWidth = 5; 
            ctx.stroke();
        }
    }
}

function drawPlayerLocal() {
    const cx = canvas.width / 2;
    const renderZ = player.z - camera.z;
    const cy = canvas.height / 2 - renderZ;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(player.angle + Math.PI / 2);
    ctx.scale(1, 1 - player.pitch);
    ctx.rotate(player.roll * 0.25);

    const waterCheck = getWaterInfo(player.x, player.y, time);
    const dist = player.z - waterCheck.z;
    
    // Sombra
    if (dist > 10) {
        ctx.fillStyle = `rgba(0,0,0,${Math.max(0, 0.4 - dist*0.01)})`;
        ctx.beginPath(); ctx.ellipse(0, dist + 15, 18, 8, 0, 0, Math.PI*2); ctx.fill();
    }

    // Prancha
    ctx.fillStyle = "#F4A460"; // Sandy Brown
    ctx.strokeStyle = "#8B4513"; 
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, -55); 
    ctx.bezierCurveTo(24, -30, 24, 40, 0, 60); 
    ctx.bezierCurveTo(-24, 40, -24, -30, 0, -55); 
    ctx.fill();
    ctx.stroke();
    
    // Stringer
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(0, -55); ctx.lineTo(0, 60); ctx.stroke();
    
    // Deck Pad
    ctx.fillStyle = "#111"; 
    ctx.beginPath(); ctx.moveTo(-10, 45); ctx.lineTo(10, 45); ctx.lineTo(0, 58); ctx.fill();
    ctx.restore();
}

function drawRemotePlayer(p) {
    const sx = (p.x - player.x) + canvas.width / 2;
    const sy = (p.y - player.y) + canvas.height / 2 - (p.z - camera.z);
    if (sx < -100 || sx > canvas.width + 100) return;
    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(p.angle);
    ctx.fillStyle = "#FFF"; ctx.beginPath(); ctx.ellipse(0, 0, 15, 40, 0, 0, Math.PI*2); ctx.fill();
    ctx.restore();
}

function createParticle(x, y, z, intensity) {
    particles.push({
        x: x + (Math.random()-0.5)*20, y: y + (Math.random()-0.5)*20, z: z, 
        vx:(Math.random()-0.5)*8*intensity, vy:(Math.random()-0.5)*8*intensity, life:1.0
    });
}
function updateParticles() {
    for(let i=particles.length-1; i>=0; i--) {
        let p = particles[i];
        p.x += p.vx; p.y += p.vy; p.life -= 0.04;
        p.vx *= 0.9; p.vy *= 0.9;
        p.z -= 2; // Gravidade partículas
        if(p.life<=0) particles.splice(i,1);
    }
    for(let i=foamTrails.length-1; i>=0; i--) {
        foamTrails[i].life -= 0.008;
        if(foamTrails[i].life <= 0) foamTrails.splice(i,1);
    }
}
function drawEffects() {
    ctx.fillStyle = "rgba(255,255,255,0.3)";
    for (const t of foamTrails) {
        const sx = (t.x - player.x) + canvas.width/2;
        const sy = (t.y - player.y) + canvas.height/2 - (t.z - camera.z);
        ctx.beginPath(); ctx.arc(sx, sy, t.width * t.life, 0, Math.PI*2); ctx.fill();
    }
    ctx.fillStyle = "rgba(240,250,255,0.8)";
    for (const p of particles) {
        const sx = (p.x - player.x) + canvas.width/2;
        const sy = (p.y - player.y) + canvas.height/2 - (p.z - camera.z);
        ctx.beginPath(); ctx.arc(sx, sy, p.life*4, 0, Math.PI*2); ctx.fill();
    }
}

function drawMinimap() {
    miniCtx.fillStyle = "rgba(0, 15, 30, 0.9)";
    miniCtx.fillRect(0, 0, 150, 150);
    const scale = 0.02; const cx = 75, cy = 75; // Zoom out no minimap
    miniCtx.strokeStyle = "#00FFFF"; miniCtx.lineWidth = 2;
    for(const w of waves) {
        const dx = (w.x - player.x) * scale;
        const dy = (w.y - player.y) * scale;
        if (dx*dx + dy*dy < 8000) {
            const wx = Math.cos(w.dir + Math.PI/2) * (w.width * scale * 0.15);
            const wy = Math.sin(w.dir + Math.PI/2) * (w.width * scale * 0.15);
            miniCtx.beginPath(); miniCtx.moveTo(cx + dx - wx, cy + dy - wy);
            miniCtx.lineTo(cx + dx + wx, cy + dy + wy); miniCtx.stroke();
        }
    }
    miniCtx.fillStyle = "#E3C586"; miniCtx.beginPath(); miniCtx.arc(cx, cy, 3, 0, Math.PI*2); miniCtx.fill();
    miniCtx.strokeStyle = "#E3C586"; miniCtx.beginPath(); miniCtx.moveTo(cx, cy);
    miniCtx.lineTo(cx + Math.cos(player.angle)*10, cy + Math.sin(player.angle)*10); miniCtx.stroke();
}

function render() {
    ctx.fillStyle = "#001133";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    drawOcean();
    drawEffects();
    Object.values(remotePlayers).forEach(p => drawRemotePlayer(p));
    drawPlayerLocal();
    drawMinimap();
    requestAnimationFrame(render);
}

socket.on("init", data => {
    myId = data.id;
    camera.x = 4000; camera.y = 4000;
    player.x = 4000; player.y = 4000;
});
socket.on("worldUpdate", data => {
    waves = data.waves;
    if(data.config) oceanConfig = data.config;
    Object.keys(data.players).forEach(k => { if(k !== myId) remotePlayers[k] = data.players[k]; });
});
socket.on("playerLeave", id => delete remotePlayers[id]);

setInterval(updatePhysics, 1000/60);
render();