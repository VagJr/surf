const express = require('express');
const app = express();
const http = require('http').createServer(app);
const io = require('socket.io')(http);

app.use(express.static(__dirname));

const players = {};
let waves = [];

// ===== CONFIGURAÇÃO DO SWELL PERFEITO =====
const SWELL = {
    baseSpeed: 13.5,     // Velocidade base (nem muito rapida, nem lenta)
    setInterval: 600,    // Tempo entre séries (frames)
    waveInterval: 140,   // Tempo entre ondas da mesma série
    dirBase: Math.PI * 0.25 // Direção Nordeste (Diagonal)
};

// Estado do Gerador de Ondas
let oceanState = {
    timer: 0,
    state: 'WAITING', // 'WAITING' ou 'SPAWNING_SET'
    wavesLeftInSet: 0,
    currentSetPower: 1.0
};

// Configuração Visual enviada ao Client
const OCEAN_CONFIG = {
    amplitude: 360,   // Altura boa para tubos
    frequency: 0.0005 
};

setInterval(() => {
    // 1. Lógica de Sets (Séries de Ondas)
    oceanState.timer++;

    if (oceanState.state === 'WAITING') {
        // Esperando a próxima série...
        if (oceanState.timer > SWELL.setInterval) {
            oceanState.state = 'SPAWNING_SET';
            oceanState.timer = 0;
            // Define quantas ondas terão nessa série (3 a 6)
            oceanState.wavesLeftInSet = Math.floor(3 + Math.random() * 4);
            // Define a força dessa série (algumas séries são maiores que outras)
            oceanState.currentSetPower = 0.9 + Math.random() * 0.3; 
        }
    } 
    else if (oceanState.state === 'SPAWNING_SET') {
        // Gerando ondas da série
        if (oceanState.timer > SWELL.waveInterval) {
            spawnWave(oceanState.wavesLeftInSet, oceanState.currentSetPower);
            oceanState.wavesLeftInSet--;
            oceanState.timer = 0;

            if (oceanState.wavesLeftInSet <= 0) {
                oceanState.state = 'WAITING';
                oceanState.timer = 0; // Reinicia contagem para o próximo set
            }
        }
    }

    // 2. Mover Ondas Existentes
    for (let i = waves.length - 1; i >= 0; i--) {
        const w = waves[i];
        w.x += Math.cos(w.dir) * w.speed;
        w.y += Math.sin(w.dir) * w.speed;
        w.life++;
        // Remove ondas muito velhas para economizar memória
        if (w.life > 3500) waves.splice(i, 1);
    }

    // Enviar update para os jogadores
    io.emit('worldUpdate', { players, waves, config: OCEAN_CONFIG });

}, 1000 / 60); // 60 ticks por segundo para movimento suave

function spawnWave(indexInSet, setPower) {
    // Achar o "Pico": Onde estão os jogadores?
    const pIds = Object.keys(players);
    let targetX = 4000, targetY = 4000;
    
    if (pIds.length > 0) {
        // Calcula média de posição para mandar a onda na galera
        let sumX = 0, sumY = 0;
        pIds.forEach(id => { sumX += players[id].x; sumY += players[id].y; });
        targetX = sumX / pIds.length;
        targetY = sumY / pIds.length;
    }

    // Variação leve na direção (pra não ficar robótico)
    const dirVar = (Math.random() - 0.5) * 0.15;
    const finalDir = SWELL.dirBase + dirVar;

    // Distância de spawn (longe o suficiente pra preparar, perto o suficiente pra não esperar muito)
    const spawnDist = 4500;
    const startX = targetX - Math.cos(finalDir) * spawnDist;
    const startY = targetY - Math.sin(finalDir) * spawnDist;

    // A "Bomba" da série:
    // Se for a onda do meio da série, ela é mais forte e rápida
    let wavePower = setPower;
    let waveSpeed = SWELL.baseSpeed;

    // Lógica para variar dentro da série (Primeira fraca, Meio forte, Última fraca)
    if (indexInSet > 1) { 
        wavePower *= 1.15; // Ondas do meio são maiores
        waveSpeed += 0.5;  // E mais rápidas (tubo roda mais)
    }

    waves.push({
        id: Date.now() + Math.random(),
        x: startX,
        y: startY,
        dir: finalDir,
        width: 25000, // Largura levemente reduzida para performance
        speed: waveSpeed,
        power: wavePower, 
        life: 0
    });
}

io.on('connection', (socket) => {
    console.log('Surfer Connected:', socket.id);
    players[socket.id] = {
        id: socket.id,
        x: 4000, y: 4000, z: 0,
        angle: -Math.PI * 0.75,
        roll: 0, pitch: 0, color: '#D2691E'
    };
    
    socket.emit('init', { id: socket.id });
    
    socket.on('playerInput', (data) => {
        if (players[socket.id]) Object.assign(players[socket.id], data);
        socket.broadcast.emit('playerMoved', players[socket.id]); // Otimizado: broadcast em vez de emit all
    });
    
    socket.on('disconnect', () => {
        delete players[socket.id];
        io.emit('playerLeave', socket.id);
    });
});

http.listen(3000, () => console.log('🌊 SERVER ON: Perfect Swell Running on 3000'));