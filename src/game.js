// ==================================================
// LÓGICA DE JOGO - STAR FOX (Corneria)
// --------------------------------------------------
// Este módulo concentra TODA a jogabilidade, mantendo a parte de
// renderização (main.js) separada das regras do jogo:
//
//   - Movimentação e controles do jogador (teclado)
//   - Ações: disparar laser e impulso/desvio (boost)
//   - Inimigos e coletáveis (anéis de bônus) com spawn ao longo do tempo
//   - Detecção de colisão (esfera-esfera) e suas consequências
//   - Sistema de pontuação
//   - Condições de vitória/derrota, fim de jogo e reinício
//
// O objeto global `Game` expõe o estado consumido por main.js para
// desenhar a cena (posição da nave, listas de tiros/inimigos/anéis,
// pontuação, vidas, fase do jogo etc.).
// ==================================================

const GAME_CONFIG = {
    // --- objetivo / condições de fim ---
    pontuacaoVitoria: 3000,   // pontos para VENCER
    vidasIniciais: 3,         // quantas colisões o jogador aguenta

    // --- movimentação do jogador ---
    velocidadeLateral: 9.0,   // unidades/seg no eixo X
    velocidadeVertical: 6.0,  // unidades/seg no eixo Y
    limiteX: 7.0,             // quão longe a nave pode ir para os lados
    alturaMin: 1.2,
    alturaMax: 8.5,

    // --- ação: tiro ---
    velocidadeTiro: 55.0,     // unidades/seg (viaja em -Z)
    cadenciaTiro: 0.18,       // intervalo mínimo entre tiros (seg)
    alcanceTiro: 70.0,        // distância máxima antes de sumir

    // --- ação: boost/desvio (temporário: só giro + invulnerabilidade) ---
    boostDuracao: 0.5,              // duração do giro de esquiva (seg)
    boostCooldown: 1.2,             // tempo para poder girar de novo
    boostMundoMultiplicador: 1.6,   // aceleração visual do cenário durante o boost


    // --- mundo rolando (sensação de velocidade) ---
    // A nave fica praticamente parada em Z; o CENÁRIO rola em direção a ela.
    // Isso dá a sensação de voo para frente em velocidade fixa.
    velocidadeMundo: 40.0,          // unidades/seg que o cenário "desce" (bem mais rápido)

    // --- prédios (cenário que também é obstáculo) ---
    // Spawn um pouco mais perto (antes -180): reduz o tempo "parado no fundo".
    predioSpawnZ: -150.0,           // onde um prédio reaparece ao reciclar
    predioDespawnZ: 20.0,           // ao passar disso, recicla para a frente
    faixaVoo: 6.0,                  // meia-largura do corredor livre no centro
    pontosPorPredioEvitado: 0,      // (sem bônus; são só obstáculos)

    // --- cenário lateral decorativo (mix urbano + natural, sem colisão) ---
    lateralSpawnZ: -180.0,          // onde a decoração lateral reaparece
    lateralDespawnZ: 20.0,          // ao passar disso, recicla para a frente
    lateralPassoZ: 5.0,             // espaçamento entre props laterais
    lateralDistMin: 9.0,            // distância mínima do centro (fora do corredor)
    lateralDistMax: 55.0,           // distância máxima (espalha para dar largura)
    
    // O portão É a MONTANHA original (a mais alta, centralizada sobre a rua).
    // A nave passa por um TÚNEL no meio: vão livre em |x| < portalVaoMeia,
    // até a altura portalVaoAltura. Fora desse vão, a montanha é sólida
    // (bater custa vida). Vem UMA vez e some (não volta).
    portalZ: -110.0,                // onde a montanha nasce (à frente) na abertura
    portalCruzaZ: 6.0,              // ao passar deste Z, a partida começa
    portalProf: 8.0,                // profundidade (em Z) da faixa de colisão
    portalRaioColisao: 0.6,         // folga de colisão
    portalVaoMeia: 3.5,             // meia-largura do túnel central livre (|x| < isto)
    portalVaoAltura: 9.0,           // altura livre do túnel (a nave passa abaixo disto)
    portalAlturaSolida: 17.0,       // altura "cheia" da montanha fora do vão (bloqueio)


    // --- inimigos ---
    inimigoVelocidade: 30.0,  // acompanha o mundo mais rápido
    inimigoSpawnZ: -100.0,    // nascem à frente
    inimigoDespawnZ: 14.0,    // passou da nave: escapou
    intervaloSpawnInimigo: 1.15,
    pontosPorInimigo: 100,

    // --- coletáveis (anéis) ---
    anelSpawnZ: -100.0,
    anelDespawnZ: 14.0,
    anelVelocidade: 28.0,
    intervaloSpawnAnel: 3.4,
    pontosPorAnel: 75,

    // --- colisões (raios das esferas de colisão) ---
    raioNave: 1.2,
    raioInimigo: 1.0,
    raioTiro: 0.4,
    raioAnel: 1.5,

    // penalidade: inimigo que escapa sem ser destruído
    penalidadeEscape: 25,

    // margem extra de colisão da nave com prédios (além do raio da nave)
    margemPredio: 0.2,
};

// Fases possíveis do jogo
const FASE = {
    PRONTO:   "pronto",    // tela inicial, aguardando começar
    ABERTURA: "abertura",  // voando até o PORTÃO; o jogo "real" ainda não começou
    JOGANDO:  "jogando",
    VITORIA:  "vitoria",
    DERROTA:  "derrota",
};

// Nome original do cenário (trocadilho com "Corneria")
const NOME_CIDADE = "Nova Córnea";
const NOME_PORTAL = "Portão de Nova Córnea";

const Game = {
    config: GAME_CONFIG,
    FASE,

    fase: FASE.PRONTO,

    // --- estado do jogador ---
    nave: { x: 0, y: 3.2, z: 0, rollAlvo: 0, roll: 0, pitch: 0 },
    pontuacao: 0,
    vidas: GAME_CONFIG.vidasIniciais,
    recorde: 0,

    // --- entradas ---
    teclas: {},                 // mapa de teclas pressionadas
    tempoUltimoTiro: -999,
    boostInicioEm: -999,
    boostAtivoAte: 0,
    boostLiberadoEm: 0,

    // --- entidades ---
    tiros: [],        // { x, y, z }
    inimigos: [],     // { x, y, z, vivo }
    aneis: [],        // { x, y, z, girar, coletado }
    explosoes: [],    // { x, y, z, t, duracao }
    predios: [],      // { x, z, w, h, d, tipo, cor, lado } — cenário/obstáculo
    lateral: [],      // { x, z, tipo, escala, cor, giro } — decoração lateral (sem colisão)
    streaks: [],      // { x, y, z } — riscos de velocidade (periferia)
    portal: null,     // { z } — portão de entrada (só durante a ABERTURA)

    // --- mundo rolando ---
    mundoScroll: 0,   // distância acumulada que o cenário "desceu" (para rolar a textura do chão/pista)
    invulnDano: 0,    // janela curta de invulnerabilidade após tomar dano (evita perder várias vidas de uma vez)
    danoFlash: 0,     // temporizador do feedback de dano (flash vermelho + shake), decai no tempo

    // --- controle de spawn / tempo ---
    tempo: 0,
    tempoProxInimigo: 0,
    tempoProxAnel: 0,

    // estatísticas (para o resumo de fim de jogo)
    stats: { destruidos: 0, coletados: 0, escaparam: 0, tiros: 0 },

    // callback opcional disparado quando a fase muda (para atualizar HUD/telas)
    onFaseMudou: null,
};

// ==================================================
// ENTRADA (teclado) — registra o estado das teclas.
// As teclas de CÂMERA e LUZES continuam sendo tratadas em main.js;
// aqui só cuidamos das teclas de JOGO.
// ==================================================

function registrarEntradasDeJogo() {

    window.addEventListener("keydown", (e) => {
        Game.teclas[e.code] = true;

        // Enter / R: começar ou reiniciar a partida conforme a fase
        if (e.code === "Enter" || e.code === "KeyR") {
            if (Game.fase === FASE.PRONTO) {
                iniciarPartida();
            } else if (Game.fase === FASE.VITORIA || Game.fase === FASE.DERROTA) {
                reiniciarPartida();
            }
        }

        // evita a página rolar com as setas/espaço durante o jogo
        if (["ArrowUp","ArrowDown","ArrowLeft","ArrowRight","Space","KeyW","KeyA","KeyS","KeyD","KeyJ","ShiftLeft"].includes(e.code)) {
            e.preventDefault();
        }
    });

    window.addEventListener("keyup", (e) => {
        Game.teclas[e.code] = false;
    });
}

// ==================================================
// CONTROLE DE FASE
// ==================================================

function mudarFase(novaFase) {
    Game.fase = novaFase;
    if (typeof Game.onFaseMudou === "function") {
        Game.onFaseMudou(novaFase);
    }
}

function iniciarPartida() {
    resetarEstado();
    // começa na ABERTURA: voa até cruzar o PORTÃO; só então o jogo "real" inicia
    mudarFase(FASE.ABERTURA);
}

function reiniciarPartida() {
    resetarEstado();
    mudarFase(FASE.ABERTURA);
}

function resetarEstado() {
    const c = Game.config;
    Game.nave = { x: 0, y: 3.2, z: 0, rollAlvo: 0, roll: 0, pitch: 0 };
    Game.pontuacao = 0;
    Game.vidas = c.vidasIniciais;
    Game.tiros = [];
    Game.inimigos = [];
    Game.aneis = [];
    Game.explosoes = [];
    Game.tempo = 0;
    Game.mundoScroll = 0;
    Game.invulnDano = 0;
    Game.danoFlash = 0;
    Game.tempoUltimoTiro = -999;
    Game.boostInicioEm = -999;
    Game.boostAtivoAte = 0;
    Game.boostLiberadoEm = 0;
    Game.tempoProxInimigo = 0.8;
    Game.tempoProxAnel = 2.0;
    Game.stats = { destruidos: 0, coletados: 0, escaparam: 0, tiros: 0 };
    inicializarPredios();
    inicializarLateral();
    inicializarStreaks();
    // portão de entrada começa à frente; some ao ser cruzado
    Game.portal = { z: c.portalZ, cruzado: false };
}

// ==================================================
// CENÁRIO LATERAL DECORATIVO (mix urbano + natural)
// --------------------------------------------------
// Props fora do corredor de voo, só para dar riqueza e profundidade às
// bordas (não têm colisão). Tipos: árvore e rocha/colina (natural) e
// poste de luz e casario baixo (urbano). Rolam e reciclam como os prédios.
// ==================================================

const LATERAL_TIPOS = ["arvore", "rocha", "poste", "casario"];

const LATERAL_CORES = {
    arvore:  [[0.20, 0.55, 0.25], [0.25, 0.60, 0.30], [0.18, 0.48, 0.22]],
    rocha:   [[0.45, 0.45, 0.50], [0.40, 0.42, 0.46], [0.52, 0.50, 0.55]],
    poste:   [[0.30, 0.32, 0.38]],
    casario: [[0.55, 0.52, 0.48], [0.50, 0.56, 0.60], [0.60, 0.50, 0.45]],
};

// gera uma peça lateral numa posição Z, sorteando lado, tipo e atributos.
function gerarLateral(z, forcarLado) {
    const c = Game.config;
    const lado = forcarLado || (Math.random() < 0.5 ? -1 : 1);
    const tipo = LATERAL_TIPOS[Math.floor(Math.random() * LATERAL_TIPOS.length)];
    const cores = LATERAL_CORES[tipo];
    const cor = cores[Math.floor(Math.random() * cores.length)];

    const dist = c.lateralDistMin + Math.random() * (c.lateralDistMax - c.lateralDistMin);
    const escala = 0.8 + Math.random() * 1.8;

    return {
        x: lado * dist,
        z,
        tipo,
        cor,
        escala,
        giro: Math.random() * Math.PI * 2,
        lado,
    };
}

function inicializarLateral() {
    const c = Game.config;
    Game.lateral = [];
    for (let z = c.lateralSpawnZ; z < c.lateralDespawnZ; z += c.lateralPassoZ) {
        // várias peças por "fatia" de Z, dos dois lados, para encher as bordas.
        // Duas garantidas por lado + extras aleatórios = bordas bem povoadas.
        Game.lateral.push(gerarLateral(z, -1));
        Game.lateral.push(gerarLateral(z, -1));
        Game.lateral.push(gerarLateral(z,  1));
        Game.lateral.push(gerarLateral(z,  1));
        if (Math.random() < 0.7) Game.lateral.push(gerarLateral(z + 2, Math.random() < 0.5 ? -1 : 1));
        if (Math.random() < 0.5) Game.lateral.push(gerarLateral(z + 3, Math.random() < 0.5 ? -1 : 1));
    }
}

function atualizarLateral(dt) {
    const c = Game.config;
    const v = velocidadeMundoAtual();
    for (const l of Game.lateral) {
        l.z += v * dt;
        if (l.z > c.lateralDespawnZ) {
            const novo = gerarLateral(c.lateralSpawnZ + (l.z - c.lateralDespawnZ));
            Object.assign(l, novo);
        }
    }
}

// ==================================================
// SPEED STREAKS (riscos de velocidade)
// ==================================================
const STREAK_SPAWN_Z   = -60.0;
const STREAK_DESPAWN_Z = 25.0;
const STREAK_VEL_MULT  = 1.8;   // riscos passam mais rápido que o cenário

function gerarStreak(z) {
    const lado = Math.random() < 0.5 ? -1 : 1;
    const x = lado * (6 + Math.random() * 20);
    const y = 1 + Math.random() * 12;
    return { x, y, z };
}

function inicializarStreaks() {
    Game.streaks = [];
    for (let i = 0; i < 40; i++) {
        Game.streaks.push(gerarStreak(STREAK_SPAWN_Z + Math.random() * (STREAK_DESPAWN_Z - STREAK_SPAWN_Z)));
    }
}

function atualizarStreaks(dt) {
    const v = velocidadeMundoAtual() * STREAK_VEL_MULT;
    for (const s of Game.streaks) {
        s.z += v * dt;
        if (s.z > STREAK_DESPAWN_Z) Object.assign(s, gerarStreak(STREAK_SPAWN_Z));
    }
}


// ==================================================
// PRÉDIOS (cenário + obstáculo)
// --------------------------------------------------
// Geramos fileiras de prédios dos dois lados do corredor de voo e também
// alguns no meio, como obstáculos. Cada prédio tem tipo/forma/cor variados.
// Eles rolam em +Z (em direção à nave) e, ao passar da nave, são
// RECICLADOS para a frente (-Z) com novos atributos — isso dá um cenário
// "infinito" sem gastar memória (mesma malha, só muda a matriz).
// ==================================================

// tipos de construção (variação visual e de tamanho)
const PREDIO_TIPOS = [
    { nome: "torre",    w: 1.6, h: 11.0, d: 1.6 },   // torre alta e fina
    { nome: "bloco",    w: 3.2, h: 5.5,  d: 2.8 },   // bloco largo e baixo
    { nome: "zigurate", w: 2.6, h: 8.0,  d: 2.6 },   // escalonado
    { nome: "arranha",  w: 2.0, h: 14.0, d: 2.0 },   // arranha-céu bem alto
];

const PREDIO_CORES = [
    [0.48, 0.62, 0.67],
    [0.45, 0.59, 0.65],
    [0.40, 0.55, 0.62],
    [0.52, 0.60, 0.70],
    [0.36, 0.50, 0.58],
];

// Gera um prédio aleatório numa posição Z dada. `forcarLado`:
//  -1 = lado esquerdo, +1 = lado direito, 0 = pode cair no meio (obstáculo).
function gerarPredio(z, forcarLado) {
    const c = Game.config;
    const cor  = PREDIO_CORES[Math.floor(Math.random() * PREDIO_CORES.length)];

    let lado = forcarLado;
    if (lado === 0) {
        // 75% nas laterais (cenário), 25% no meio (obstáculo de verdade)
        const r = Math.random();
        lado = (r < 0.375) ? -1 : (r < 0.75 ? 1 : 0);
    }

    // Obstáculos no MEIO do corredor usam só tipos baixos/médios, para que
    // o jogador consiga passar por cima ou desviar pelos lados (justo).
    // Nas laterais, qualquer tipo (inclusive arranha-céus altos).
    let tipo;
    if (lado === 0) {
        const baixos = PREDIO_TIPOS.filter(t => t.h <= 8.5);
        tipo = baixos[Math.floor(Math.random() * baixos.length)];
    } else {
        tipo = PREDIO_TIPOS[Math.floor(Math.random() * PREDIO_TIPOS.length)];
    }

    let x;
    if (lado === 0) {
        // obstáculo dentro do corredor de voo (deixa folga nas bordas)
        x = (Math.random() * 2 - 1) * (c.faixaVoo - 2.0);
    } else {
        // nas laterais, logo após a borda do corredor
        const dist = c.faixaVoo + 1.5 + Math.random() * 6.0;
        x = lado * dist;
    }

    return {
        x, z,
        w: tipo.w, h: tipo.h, d: tipo.d,
        tipo: tipo.nome,
        cor,
        lado,
        atingido: false,   // marca para não tirar vida duas vezes do mesmo prédio
    };
}

function inicializarPredios() {
    const c = Game.config;
    Game.predios = [];
    // distribui prédios ao longo do corredor, da frente até um pouco atrás.
    // Espaçamento maior (10 em 10) + menos laterais = cenário mais limpo.
    for (let z = c.predioSpawnZ; z < c.predioDespawnZ; z += 10) {
        // zona segura inicial perto da nave (z > -25): só cenário lateral,
        // nada de obstáculo no meio, para o jogador ter tempo de reagir.
        const perto = z > -25;
        Game.predios.push(gerarPredio(z, perto ? (Math.random() < 0.5 ? -1 : 1) : 0));
        // às vezes acrescenta UMA construção lateral entre os passos
        if (Math.random() < 0.35) {
            Game.predios.push(gerarPredio(z + 5, Math.random() < 0.5 ? -1 : 1));
        }
    }
}


// ==================================================
// AÇÕES DO JOGADOR
// ==================================================

function tentarAtirar() {
    const c = Game.config;
    if (Game.tempo - Game.tempoUltimoTiro < c.cadenciaTiro) return;

    Game.tempoUltimoTiro = Game.tempo;
    Game.stats.tiros++;

    // dois tiros, um de cada asa (visual mais próximo do Star Fox)
    const n = Game.nave;
    Game.tiros.push({ x: n.x - 0.9, y: n.y, z: n.z - 1.5 });
    Game.tiros.push({ x: n.x + 0.9, y: n.y, z: n.z - 1.5 });
}

function boostDisponivel() {
    return Game.tempo >= Game.boostLiberadoEm;
}

function tentarBoost() {
    if (!boostDisponivel()) return;
    const c = Game.config;
    Game.boostInicioEm  = Game.tempo;                  // marca o início (para o giro)
    Game.boostAtivoAte  = Game.tempo + c.boostDuracao;
    Game.boostLiberadoEm = Game.tempo + c.boostCooldown;
}

function boostAtivo() {
    return Game.tempo < Game.boostAtivoAte;
}

// Progresso do giro de esquiva (barrel roll): 0 no início do boost, 1 ao fim.
// Fora do boost, retorna 0 (sem giro). Usado por main.js para rodar a nave.
function boostGiroProgresso() {
    if (!boostAtivo()) return 0;
    const c = Game.config;
    const t = (Game.tempo - Game.boostInicioEm) / c.boostDuracao;
    return Math.max(0, Math.min(1, t));
}


// ==================================================
// SPAWN DE ENTIDADES
// ==================================================

// Três TIPOS de inimigo com características próprias (cor, tamanho, brilho,
// velocidade e intensidade do zigue-zague). O tipo é sorteado no spawn.
//  - caca    : padrão, vermelho, equilibrado
//  - veloz   : menor, azul, rápido e com zigue-zague forte (difícil de mirar)
//  - tanque  : maior, roxo, lento e mais estável (alvo grande, porém firme)
const INIMIGO_TIPOS = {
    caca:   { cor: [0.85, 0.22, 0.22], emissive: [0.35, 0.05, 0.05], escala: 1.0, velMult: 1.0,  zig: 0.8 },
    veloz:  { cor: [0.25, 0.55, 0.95], emissive: [0.08, 0.22, 0.45], escala: 0.7, velMult: 1.55, zig: 1.8 },
    tanque: { cor: [0.65, 0.30, 0.80], emissive: [0.28, 0.10, 0.38], escala: 1.5, velMult: 0.7,  zig: 0.3 },
};

function sortearTipoInimigo() {
    const r = Math.random();
    // pesos: caca 0.5, veloz 0.3, tanque 0.2
    if (r < 0.5) return "caca";
    if (r < 0.8) return "veloz";
    return "tanque";
}

function spawnInimigo() {
    const c = Game.config;
    const nome = sortearTipoInimigo();
    const t = INIMIGO_TIPOS[nome];
    const x = (Math.random() * 2 - 1) * (c.limiteX - 0.5);
    const y = c.alturaMin + Math.random() * (c.alturaMax - c.alturaMin);
    Game.inimigos.push({
        x, y, z: c.inimigoSpawnZ,
        vivo: true,
        fase: Math.random() * 6.28,
        tipo: nome,
        cor: t.cor,
        emissive: t.emissive,
        escala: t.escala,
        velMult: t.velMult,
        zig: t.zig,
    });
}

function spawnAnel() {
    const c = Game.config;
    const x = (Math.random() * 2 - 1) * (c.limiteX - 1.0);
    const y = c.alturaMin + 1.0 + Math.random() * (c.alturaMax - c.alturaMin - 2.0);
    Game.aneis.push({ x, y, z: c.anelSpawnZ, girar: Math.random() * 6.28, coletado: false });
}

// ==================================================
// COLISÃO (esfera-esfera)
// ==================================================

function colide(ax, ay, az, ar, bx, by, bz, br) {
    const dx = ax - bx, dy = ay - by, dz = az - bz;
    const soma = ar + br;
    return (dx*dx + dy*dy + dz*dz) <= (soma * soma);
}

// ==================================================
// ATUALIZAÇÃO POR QUADRO (chamada por main.js no loop)
//   dt = tempo decorrido em segundos
// ==================================================

function atualizarJogo(dt) {

    // Telas estáticas (PRONTO / VITÓRIA / DERROTA): nave só dá um embalo leve.
    if (Game.fase !== FASE.JOGANDO && Game.fase !== FASE.ABERTURA) {
        Game.nave.roll += (0 - Game.nave.roll) * 0.1;
        return;
    }

    const c = Game.config;
    Game.tempo += dt;
    if (Game.invulnDano > 0) Game.invulnDano -= dt;
    if (Game.danoFlash  > 0) Game.danoFlash  -= dt;

    // --- comum às duas fases ativas: mundo rola, nave controla, cenário anda ---
    atualizarMundo(dt);
    atualizarMovimentoJogador(dt);
    atualizarAcoes();
    atualizarTiros(dt);
    atualizarPredios(dt);
    atualizarLateral(dt);
    atualizarStreaks(dt);
    atualizarExplosoes(dt);

    if (Game.fase === FASE.ABERTURA) {
        // --- ABERTURA: só o PORTÃO se aproxima; nada de inimigos/anéis/pontos ---
        atualizarPortal(dt);
        resolverColisoesAbertura();
        verificarFimDeJogo();   // ainda pode perder as vidas batendo no portão
        return;
    }

    // --- JOGANDO: o jogo "real" ---
    atualizarSpawns(dt);
    atualizarInimigos(dt);
    atualizarAneis(dt);
    resolverColisoes();
    verificarFimDeJogo();
}

// ---- PORTÃO: aproxima com o mundo; ao ser cruzado, começa a partida ----
function atualizarPortal(dt) {
    const c = Game.config;
    const p = Game.portal;
    if (!p) return;

    p.z += velocidadeMundoAtual() * dt;

    // cruzou a nave? então o jogo "real" começa e o portão some (não volta)
    if (!p.cruzado && p.z > c.portalCruzaZ) {
        p.cruzado = true;
        Game.portal = null;
        mudarFase(FASE.JOGANDO);
    }
}

// ---- mundo rolando (velocidade fixa; boost acelera) ----
function velocidadeMundoAtual() {
    const c = Game.config;
    return c.velocidadeMundo * (boostAtivo() ? c.boostMundoMultiplicador : 1.0);
}

function atualizarMundo(dt) {
    // acumula o quanto o cenário desceu — usado para rolar a textura do chão
    Game.mundoScroll += velocidadeMundoAtual() * dt;
}

// ---- movimentação do jogador ----
function atualizarMovimentoJogador(dt) {
    const c = Game.config;
    const n = Game.nave;
    const t = Game.teclas;

    let dirX = 0, dirY = 0;
    if (t["ArrowLeft"]  || t["KeyA"]) dirX -= 1;
    if (t["ArrowRight"] || t["KeyD"]) dirX += 1;
    if (t["ArrowUp"]    || t["KeyW"]) dirY += 1;
    if (t["ArrowDown"]  || t["KeyS"]) dirY -= 1;

    // O boost NÃO dá mais ganho de deslocamento lateral (não "teleporta" a
    // nave para o lado). É só um efeito temporário: giro de esquiva +
    // invulnerabilidade + aceleração visual do cenário. Movimento lateral
    // mantém a velocidade normal.
    n.x += dirX * c.velocidadeLateral * dt;
    n.y += dirY * c.velocidadeVertical * dt;

    // mantém dentro dos limites do "corredor"
    n.x = Math.max(-c.limiteX, Math.min(c.limiteX, n.x));
    n.y = Math.max(c.alturaMin, Math.min(c.alturaMax, n.y));

    // inclinação (roll) acompanha o movimento lateral; pitch acompanha o vertical
    n.rollAlvo = -dirX * 0.5;
    n.roll  += (n.rollAlvo - n.roll) * Math.min(1, dt * 10);
    n.pitch += ((dirY * 0.18) - n.pitch) * Math.min(1, dt * 8);
}

// ---- ações (tiro e boost) ----
function atualizarAcoes() {
    const t = Game.teclas;
    if (t["Space"] || t["KeyJ"]) tentarAtirar();
    if (t["ShiftLeft"] || t["ShiftRight"]) tentarBoost();
}

// ---- tiros ----
function atualizarTiros(dt) {
    const c = Game.config;
    for (const tiro of Game.tiros) {
        tiro.z -= c.velocidadeTiro * dt;
    }
    // remove tiros fora de alcance
    Game.tiros = Game.tiros.filter(tiro => tiro.z > -c.alcanceTiro);
}

// ---- spawns ----
function atualizarSpawns(dt) {
    const c = Game.config;

    Game.tempoProxInimigo -= dt;
    if (Game.tempoProxInimigo <= 0) {
        spawnInimigo();
        // acelera um pouco conforme a pontuação sobe (dificuldade progressiva)
        const fator = Math.max(0.55, 1 - Game.pontuacao / 4000);
        Game.tempoProxInimigo = c.intervaloSpawnInimigo * fator;
    }

    Game.tempoProxAnel -= dt;
    if (Game.tempoProxAnel <= 0) {
        spawnAnel();
        Game.tempoProxAnel = c.intervaloSpawnAnel;
    }
}

// ---- inimigos ----
function atualizarInimigos(dt) {
    const c = Game.config;
    for (const e of Game.inimigos) {
        e.z += c.inimigoVelocidade * (e.velMult || 1.0) * dt;
        // zigue-zague por tipo (veloz balança mais; tanque quase reto)
        e.x += Math.sin(Game.tempo * 2 + e.fase) * (e.zig !== undefined ? e.zig : 0.8) * dt;
    }

    // inimigos que passaram da nave sem serem destruídos = escaparam (penalidade)
    Game.inimigos = Game.inimigos.filter(e => {
        if (e.vivo && e.z > c.inimigoDespawnZ) {
            Game.stats.escaparam++;
            Game.pontuacao = Math.max(0, Game.pontuacao - c.penalidadeEscape);
            return false;
        }
        return e.vivo;
    });
}

// ---- anéis ----
function atualizarAneis(dt) {
    const c = Game.config;
    for (const r of Game.aneis) {
        r.z += c.anelVelocidade * dt;
        r.girar += dt * 1.5;
    }
    Game.aneis = Game.aneis.filter(r => !r.coletado && r.z < c.anelDespawnZ);
}

// ---- prédios: rolam em +Z e reciclam para a frente ----
function atualizarPredios(dt) {
    const c = Game.config;
    const v = velocidadeMundoAtual();

    for (const p of Game.predios) {
        p.z += v * dt;

        // passou da nave: recicla lá na frente com novos atributos
        if (p.z > c.predioDespawnZ) {
            const novo = gerarPredio(c.predioSpawnZ + (p.z - c.predioDespawnZ), 0);
            Object.assign(p, novo);
        }
    }
}

// ---- explosões (efeito visual temporário) ----
function atualizarExplosoes(dt) {
    for (const ex of Game.explosoes) {
        ex.t += dt;
    }
    Game.explosoes = Game.explosoes.filter(ex => ex.t < ex.duracao);
}

function criarExplosao(x, y, z) {
    Game.explosoes.push({ x, y, z, t: 0, duracao: 0.35 });
}

// Aplica dano à nave de forma centralizada: tira uma vida, liga a janela de
// invulnerabilidade, dispara o FEEDBACK de dano (flash vermelho + shake da
// câmera, lido por main.js via Game.danoFlash) e gera uma explosão na nave.
function aplicarDano() {
    Game.vidas -= 1;
    Game.invulnDano = 1.0;
    Game.danoFlash  = 0.5;
    const n = Game.nave;
    criarExplosao(n.x, Math.max(Game.config.alturaMin, n.y), n.z - 0.5);
}

// ==================================================
// RESOLUÇÃO DE COLISÕES (as "consequências" das regras)
// ==================================================

function resolverColisoes() {
    const c = Game.config;
    const n = Game.nave;

    // 1) TIRO x INIMIGO -> destrói inimigo, soma pontos, gera explosão
    for (const tiro of Game.tiros) {
        if (tiro.consumido) continue;
        for (const e of Game.inimigos) {
            if (!e.vivo) continue;
            const rE = c.raioInimigo * (e.escala || 1.0);
            if (colide(tiro.x, tiro.y, tiro.z, c.raioTiro, e.x, e.y, e.z, rE)) {
                e.vivo = false;
                tiro.consumido = true;
                Game.pontuacao += c.pontosPorInimigo;
                Game.stats.destruidos++;
                criarExplosao(e.x, e.y, e.z);
                break;
            }
        }
    }
    Game.tiros = Game.tiros.filter(t => !t.consumido);
    Game.inimigos = Game.inimigos.filter(e => e.vivo);

    // 2) NAVE x INIMIGO -> perde vida (salvo durante boost), explode inimigo
    for (const e of Game.inimigos) {
        if (!e.vivo) continue;
        const rE = c.raioInimigo * (e.escala || 1.0);
        if (colide(n.x, n.y, n.z, c.raioNave, e.x, e.y, e.z, rE)) {
            e.vivo = false;
            criarExplosao(e.x, e.y, e.z);          // explode o inimigo atingido
            if (!boostAtivo() && Game.invulnDano <= 0) {
                aplicarDano();                     // tira vida + flash/shake
            }
        }
    }
    Game.inimigos = Game.inimigos.filter(e => e.vivo);

    // 3) NAVE x ANEL -> coleta, soma pontos
    for (const r of Game.aneis) {
        if (r.coletado) continue;
        if (colide(n.x, n.y, n.z, c.raioNave, r.x, r.y, r.z, c.raioAnel)) {
            r.coletado = true;
            Game.pontuacao += c.pontosPorAnel;
            Game.stats.coletados++;
        }
    }
    Game.aneis = Game.aneis.filter(r => !r.coletado);

    // 4) NAVE x PRÉDIO -> bater num prédio custa uma vida (esfera x AABB)
    if (Game.invulnDano <= 0 && !boostAtivo()) {
        for (const p of Game.predios) {
            if (p.atingido) continue;
            const rP = c.raioNave + c.margemPredio;
            if (colideEsferaCaixa(n, p.x - p.w/2, p.x + p.w/2, 0, p.h, p.z - p.d/2, p.z + p.d/2, rP)) {
                p.atingido = true;
                aplicarDano();
                break;
            }
        }
    }
}

// Colisão esfera x caixa dada por limites explícitos (min/max em X,Y,Z).
function colideEsferaCaixa(nave, minX, maxX, minY, maxY, minZ, maxZ, raio) {
    const cx = Math.max(minX, Math.min(nave.x, maxX));
    const cy = Math.max(minY, Math.min(nave.y, maxY));
    const cz = Math.max(minZ, Math.min(nave.z, maxZ));
    const dx = nave.x - cx, dy = nave.y - cy, dz = nave.z - cz;
    return (dx*dx + dy*dy + dz*dz) <= (raio * raio);
}

// ==================================================
// COLISÃO NA ABERTURA: nave x MONTANHA-PORTAL (com TÚNEL central)
// A montanha bloqueia TODO o corredor, menos o TÚNEL no meio. A nave passa
// se, na faixa de Z do portão, estiver DENTRO do vão:
//     |x| < portalVaoMeia   E   y < portalVaoAltura
// Fora disso (laterais ou alto demais), bate e perde uma vida.
// ==================================================
function resolverColisoesAbertura() {
    const c = Game.config;
    const n = Game.nave;
    const p = Game.portal;
    if (!p || Game.invulnDano > 0 || boostAtivo()) return;

    const dz = Math.abs(p.z - n.z);
    if (dz > c.portalProf / 2 + c.raioNave) return;

    const r = c.portalRaioColisao;
    const noTunel = Math.abs(n.x) < (c.portalVaoMeia - r) &&
                    n.y < (c.portalVaoAltura - r);
    if (noTunel) return;

    aplicarDano();
}


// ==================================================
// CONDIÇÕES DE VITÓRIA / DERROTA
// ==================================================

function verificarFimDeJogo() {
    const c = Game.config;

    if (Game.pontuacao >= c.pontuacaoVitoria) {
        Game.recorde = Math.max(Game.recorde, Game.pontuacao);
        mudarFase(FASE.VITORIA);
        return;
    }

    if (Game.vidas <= 0) {
        Game.recorde = Math.max(Game.recorde, Game.pontuacao);
        mudarFase(FASE.DERROTA);
        return;
    }
}
