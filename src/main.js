const canvas = document.getElementById("canvas");
const gl = canvas.getContext("webgl2");

if (!gl) {
    throw new Error("WebGL 2 não é suportado.");
}

// ==================================================
// SHADERS
// ==================================================

const vertexShaderSource = `#version 300 es

in vec3 aPosition;
in vec3 aNormal;
in vec3 aColor;
in vec2 aTexCoord;      // coordenadas de textura (UV) do vértice

uniform mat4 u_model;
uniform mat4 u_view;
uniform mat4 u_projection;

out vec3 vColor;
out vec3 vNormal;
out vec3 vWorldPos;
out vec2 vTexCoord;     // UV interpolada para o fragment shader

void main() {

    vec4 world = u_model * vec4(aPosition, 1.0);

    vWorldPos = world.xyz;
    vNormal   = mat3(u_model) * aNormal;
    vColor    = aColor;
    vTexCoord = aTexCoord;

    // ------------------------------------------------------------------
    // PROJEÇÃO PERSPECTIVA aplicada aqui:
    // gl_Position = projeção_perspectiva * visão * mundo
    // u_projection é a matriz de perspectiva montada em perspective()
    // ------------------------------------------------------------------
    gl_Position = u_projection * u_view * world;
}
`;

const fragmentShaderSource = `#version 300 es

precision mediump float;

in vec3 vColor;
in vec3 vNormal;
in vec3 vWorldPos;
in vec2 vTexCoord;

uniform vec3 u_cameraPos;

// ---------- TEXTURA ----------
uniform sampler2D u_texture;   // imagem aplicada ao objeto
uniform float u_useTexture;    // 1.0 = usa textura, 0.0 = só a cor por vértice
uniform float u_texMix;        // quanto a cor base tinge a textura (0..1)
uniform vec2  u_texScroll;     // deslocamento de UV (rola a textura do chão/pista)
uniform float u_useScroll;     // 1.0 = aplica u_texScroll neste objeto
uniform vec3  u_colorTint;     // tinta multiplicativa por objeto (ex.: cor do prédio)

// ---------- MÚLTIPLAS FONTES DE LUZ ----------
// Luz 0 = SOL (direcional)  |  Luz 1 = HOLOFOTE (spotlight que sai da nave)
uniform vec3  u_lightDir0;     // direção da luz direcional (do sol para a cena, invertida no cálculo)
uniform vec3  u_lightColor0;   // cor/intensidade do sol
uniform float u_lightOn0;      // 1.0 = ligada, 0.0 = desligada

// --- Holofote: um SPOTLIGHT (farol) com posição, direção e cone ---
uniform vec3  u_lightPos1;     // posição do farol (nariz da nave)
uniform vec3  u_lightColor1;   // cor/intensidade do farol
uniform float u_lightOn1;      // 1.0 = ligado, 0.0 = desligado
uniform vec3  u_spotDir;       // direção para onde o farol aponta (frente da nave)
uniform float u_spotCosInner;  // cosseno do ângulo interno do cone (cheio)
uniform float u_spotCosOuter;  // cosseno do ângulo externo do cone (borda)

// --- Luz 2: PONTUAL do arco mais próximo (ilumina o entorno de verdade) ---
uniform vec3  u_pointPos;      // posição do arco mais próximo
uniform vec3  u_pointColor;    // cor/intensidade da luz do arco
uniform float u_pointOn;       // 1.0 = há um arco próximo iluminando

// --- Luzes de TIRO (lasers): cada tiro ilumina o entorno por perto ---
// Enviamos só os MAX_LASERS tiros mais próximos da câmera para não pesar.
#define MAX_LASERS 6
uniform vec3  u_laserPos[MAX_LASERS];   // posições dos tiros (mundo)
uniform vec3  u_laserColor;             // cor da luz dos tiros (verde)
uniform int   u_laserCount;             // quantos tiros ativos (0..MAX_LASERS)

// --- EMISSÃO: brilho próprio do objeto (não depende das luzes da cena) ---
uniform vec3  u_emissive;      // cor emitida (ex.: inimigo/arco/janela aceso)

uniform vec3  u_ambient;       // luz ambiente geral
uniform float u_fogOn;         // 1.0 = névoa ligada

out vec4 outColor;

void main() {

    vec3 n = normalize(vNormal);
    vec3 toCamera = normalize(u_cameraPos - vWorldPos);

    // faces de costas para a câmera: inverte a normal (ilumina os dois lados)
    if (dot(n, toCamera) < 0.0) {
        n = -n;
    }

    // começa só com a luz ambiente
    vec3 light = u_ambient;

    // ---------- LUZ 0: SOL (direcional) ----------
    vec3 L0  = normalize(u_lightDir0);
    float d0 = max(dot(n, L0), 0.0);
    vec3 h0  = normalize(L0 + toCamera);
    float s0 = pow(max(dot(n, h0), 0.0), 32.0) * 0.25;
    light += u_lightOn0 * (d0 * u_lightColor0 + s0 * u_lightColor0);

    // ---------- LUZ 1: HOLOFOTE (SPOTLIGHT que sai da nave) ----------
    vec3  toL1 = u_lightPos1 - vWorldPos;      // do fragmento para o farol
    float dist1 = length(toL1);
    vec3  L1   = toL1 / max(dist1, 0.001);     // direção fragmento -> farol
    float d1   = max(dot(n, L1), 0.0);
    float att1 = 1.0 / (1.0 + 0.008 * dist1 + 0.0012 * dist1 * dist1);

    vec3  spot = normalize(u_spotDir);
    float cosAng = dot(normalize(-toL1), spot);     // -toL1 = farol -> fragmento
    float cone = smoothstep(u_spotCosOuter, u_spotCosInner, cosAng);

    vec3  h1   = normalize(L1 + toCamera);
    float s1   = pow(max(dot(n, h1), 0.0), 48.0) * 0.6;
    light += u_lightOn1 * cone * att1 * (d1 * u_lightColor1 + s1 * u_lightColor1);

    // ---------- LUZ 2: PONTUAL do arco mais próximo ----------
    vec3  toL2 = u_pointPos - vWorldPos;
    float dist2 = length(toL2);
    vec3  L2   = toL2 / max(dist2, 0.001);
    float d2   = max(dot(n, L2), 0.0);
    float att2 = 1.0 / (1.0 + 0.05 * dist2 + 0.01 * dist2 * dist2);
    light += u_pointOn * att2 * d2 * u_pointColor;

    // ---------- LUZES DE TIRO (lasers) ----------
    // Cada tiro é uma luz pontual de alcance CURTO (atenuação forte): só
    // ilumina o que está logo ao redor, "acendendo o caminho" no escuro.
    // Só SOMA ao resultado — nunca substitui Sol/farol.
    for (int i = 0; i < MAX_LASERS; i++) {
        if (i >= u_laserCount) break;
        vec3  toLz = u_laserPos[i] - vWorldPos;
        float distz = length(toLz);
        vec3  Lz   = toLz / max(distz, 0.001);
        float dz   = max(dot(n, Lz), 0.0);
        float attz = 1.0 / (1.0 + 0.15 * distz + 0.08 * distz * distz);
        light += attz * dz * u_laserColor;
    }

    // ---------- COR BASE DO MATERIAL ----------
    vec3 base;
    if (u_useTexture > 0.5) {
        // rola a UV no chão/pista para dar sensação de movimento para frente
        vec2 uv = vTexCoord + u_useScroll * u_texScroll;
        vec3 tex = texture(u_texture, uv).rgb;
        base = mix(tex, tex * vColor, u_texMix);
    } else {
        base = vColor;
    }

    // cor iluminada + EMISSÃO (brilho próprio somado por cima da iluminação,
    // então o objeto aparece mesmo com o Sol desligado / ambiente baixa)
    vec3 color = base * u_colorTint * light + u_emissive;

    // névoa: de dia fica azul-clara; com o Sol desligado, fica escura (noite)
    if (u_fogOn > 0.5) {
        float dist = length(u_cameraPos - vWorldPos);
        float fog = clamp((dist - 55.0) / 90.0, 0.0, 1.0);

        vec3 daySkyColor   = vec3(0.46, 0.70, 0.92);
        vec3 nightSkyColor = vec3(0.02, 0.04, 0.10);

        // u_lightOn0 = 1 com Sol ligado, 0 desligado
        vec3 skyColor = mix(nightSkyColor, daySkyColor, u_lightOn0);

        color = mix(color, skyColor, fog);
    }

    outColor = vec4(color, 1.0);
}
`;

function createShader(gl, type, source) {

    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);

    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        const error = gl.getShaderInfoLog(shader);
        gl.deleteShader(shader);
        throw new Error(error);
    }

    return shader;
}

function createProgram(gl, vsSource, fsSource) {

    const program = gl.createProgram();

    gl.attachShader(program, createShader(gl, gl.VERTEX_SHADER, vsSource));
    gl.attachShader(program, createShader(gl, gl.FRAGMENT_SHADER, fsSource));
    gl.linkProgram(program);

    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        throw new Error(gl.getProgramInfoLog(program));
    }

    return program;
}

const program = createProgram(gl, vertexShaderSource, fragmentShaderSource);
gl.useProgram(program);

// ==================================================
// MATRIZES DE CÂMERA
// ==================================================

function perspective(fovRad, aspect, near, far) {
    const f = 1 / Math.tan(fovRad / 2);
    return [
        f / aspect, 0, 0, 0,
        0, f, 0, 0,
        0, 0, (far + near) / (near - far), -1,
        0, 0, (2 * far * near) / (near - far), 0
    ];
}

function lookAt(eye, target, up) {

    let z = [eye[0]-target[0], eye[1]-target[1], eye[2]-target[2]];
    let len = Math.hypot(...z);
    z = z.map(v => v / len);

    let x = [
        up[1]*z[2] - up[2]*z[1],
        up[2]*z[0] - up[0]*z[2],
        up[0]*z[1] - up[1]*z[0]
    ];
    len = Math.hypot(...x);
    x = x.map(v => v / len);

    const y = [
        z[1]*x[2] - z[2]*x[1],
        z[2]*x[0] - z[0]*x[2],
        z[0]*x[1] - z[1]*x[0]
    ];

    const dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];

    return [
        x[0], y[0], z[0], 0,
        x[1], y[1], z[1], 0,
        x[2], y[2], z[2], 0,
        -dot(x, eye), -dot(y, eye), -dot(z, eye), 1
    ];
}

// ==================================================
// OBJETOS DA CENA
// ==================================================

function createAttribute(name, data, size = 3) {

    const location = gl.getAttribLocation(program, name);
    if (location < 0) return;                 // atributo não usado no shader

    const buffer = gl.createBuffer();

    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);

    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, size, gl.FLOAT, false, 0, 0);
}

// createSceneObject(mesh, { texture, texMix })
// texture : textura WebGL a aplicar (ou null para usar só a cor por vértice)
// texMix  : quanto a cor base tinge a textura (0 = textura pura, 1 = textura * cor)
function createSceneObject(mesh, options = {}) {

    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);

    createAttribute("aPosition", mesh.vertices, 3);
    createAttribute("aNormal",   mesh.normals,  3);
    createAttribute("aColor",    mesh.colors,   3);
    createAttribute("aTexCoord", mesh.uvs,      2);

    return {
        vao: vao,
        count: mesh.count,
        modelTransform: m4.identity(),
        texture: options.texture || null,
        texMix:  options.texMix  !== undefined ? options.texMix : 0.0
    };
}

// ==================================================
// CARREGAMENTO DE TEXTURAS
// --------------------------------------------------
// As imagens vêm embutidas como data URL em textures.js (TEXTURE_IMAGES),
// o que permite carregar as texturas mesmo abrindo o index.html via
// file:// (sem servidor). Os mesmos arquivos estão em /textures/*.png.
// Enquanto a imagem carrega, a textura mostra 1 pixel cinza; ao terminar,
// a imagem real é enviada para a GPU com mipmaps e repetição (tiling).
// ==================================================

function createTexture(url) {

    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);

    // pixel temporário enquanto a imagem não chega
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0,
                  gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([150, 150, 160, 255]));

    const image = new Image();
    image.onload = () => {
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);

        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    };
    image.src = url;

    return texture;
}

const TEX = {
    metal:    createTexture(TEXTURE_IMAGES.metal),
    grass:    createTexture(TEXTURE_IMAGES.grass),
    road:     createTexture(TEXTURE_IMAGES.road),
    building: createTexture(TEXTURE_IMAGES.building),
};

// Cada objeto recebe uma textura coerente com o cenário de Corneria.
// A sombra fica sem textura (usa só a cor por vértice).
const ground    = createSceneObject(createGround(),    { texture: TEX.grass,    texMix: 0.15 });
const road      = createSceneObject(createRoad(),      { texture: TEX.road,     texMix: 0.0  });
const buildings = createSceneObject(createBuildings(), { texture: TEX.building, texMix: 0.35 });
const shadow    = createSceneObject(createShadow());
const arwing    = createSceneObject(createArwing(),    { texture: TEX.metal,    texMix: 0.5  });

// O chão e a pista rolam a textura para dar a sensação de voo para frente.
ground.scroll = true;
road.scroll   = true;

// As montanhas/torres fixas originais (createBuildings) ficam só como
// pano de fundo distante; os prédios QUE INTERAGEM com o jogo são
// instâncias da malha unitária abaixo, posicionadas por Game.predios.

// ---- objetos de JOGO (sem textura: a cor por vértice domina) ----
// Uma única malha por tipo é reutilizada para desenhar várias instâncias
// (cada tiro/inimigo/anel/prédio só muda a matriz de modelo).
const laserObj     = createSceneObject(createLaser());
// o tiro brilha sozinho (emissão = vec3 verde), não depende de Sol/farol
laserObj.emissive  = [0.25, 0.85, 0.35];
const enemyObj     = createSceneObject(createEnemy());
const ringObj      = createSceneObject(createRing());
const explosionObj = createSceneObject(createExplosion());
const buildingObj  = createSceneObject(createBuildingBlock(), { texture: TEX.building, texMix: 0.5 });
// portão = muralha de picos (usa a mesma textura das montanhas/torres)
const portalObj    = createSceneObject(createPortal(), { texture: TEX.building, texMix: 0.35 });
const streakObj    = createSceneObject(createSpeedStreak());   // riscos de velocidade

// ---- decoração lateral (mix urbano + natural, sem colisão) ----
const lateralObjs = {
    arvore:  createSceneObject(createTree()),
    rocha:   createSceneObject(createRock()),
    poste:   createSceneObject(createLampPost()),
    casario: createSceneObject(createLowHouse()),
};

const uModel      = gl.getUniformLocation(program, "u_model");
const uView       = gl.getUniformLocation(program, "u_view");
const uProjection = gl.getUniformLocation(program, "u_projection");
const uCameraPos  = gl.getUniformLocation(program, "u_cameraPos");

// uniforms de textura
const uTexture    = gl.getUniformLocation(program, "u_texture");
const uUseTexture = gl.getUniformLocation(program, "u_useTexture");
const uTexMix     = gl.getUniformLocation(program, "u_texMix");
const uTexScroll  = gl.getUniformLocation(program, "u_texScroll");
const uUseScroll  = gl.getUniformLocation(program, "u_useScroll");
const uColorTint  = gl.getUniformLocation(program, "u_colorTint");
gl.uniform1i(uTexture, 0);   // sampler usa a unidade de textura 0

// uniforms de iluminação
const uLightDir0    = gl.getUniformLocation(program, "u_lightDir0");
const uLightColor0  = gl.getUniformLocation(program, "u_lightColor0");
const uLightOn0     = gl.getUniformLocation(program, "u_lightOn0");
const uLightPos1    = gl.getUniformLocation(program, "u_lightPos1");
const uLightColor1  = gl.getUniformLocation(program, "u_lightColor1");
const uLightOn1     = gl.getUniformLocation(program, "u_lightOn1");
const uSpotDir      = gl.getUniformLocation(program, "u_spotDir");
const uSpotCosInner = gl.getUniformLocation(program, "u_spotCosInner");
const uSpotCosOuter = gl.getUniformLocation(program, "u_spotCosOuter");
const uPointPos     = gl.getUniformLocation(program, "u_pointPos");
const uPointColor   = gl.getUniformLocation(program, "u_pointColor");
const uPointOn      = gl.getUniformLocation(program, "u_pointOn");
const uEmissive     = gl.getUniformLocation(program, "u_emissive");
const uLaserPos     = gl.getUniformLocation(program, "u_laserPos");
const uLaserColor   = gl.getUniformLocation(program, "u_laserColor");
const uLaserCount   = gl.getUniformLocation(program, "u_laserCount");
const uAmbient      = gl.getUniformLocation(program, "u_ambient");
const uFogOn        = gl.getUniformLocation(program, "u_fogOn");


function drawObject(object) {

    gl.uniformMatrix4fv(uModel, false, object.modelTransform);

    // liga (ou não) a textura deste objeto
    if (object.texture) {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, object.texture);
        gl.uniform1f(uUseTexture, 1.0);
        gl.uniform1f(uTexMix, object.texMix);
    } else {
        gl.uniform1f(uUseTexture, 0.0);
    }

    // só o chão e a pista rolam a textura (sensação de movimento)
    gl.uniform1f(uUseScroll, object.scroll ? 1.0 : 0.0);

    // tinta por objeto (vec3) — garante array de exatamente 3 números
    let tint = object.tint;
    if (!Array.isArray(tint) || tint.length !== 3) tint = [1, 1, 1];
    gl.uniform3fv(uColorTint, tint);

    // emissão por objeto (vec3) — garante array de exatamente 3 números
    let emis = object.emissive;
    if (!Array.isArray(emis) || emis.length !== 3) emis = [0, 0, 0];
    gl.uniform3fv(uEmissive, emis);

    gl.bindVertexArray(object.vao);
    gl.drawArrays(gl.TRIANGLES, 0, object.count);
}

// ==================================================
// ESCALA E POSIÇÃO DA NAVE NA CENA
// ==================================================

const SHIP_SCALE  = 0.6;
const SHIP_HEIGHT = 3.2;

const BACKDROP_TILE = 55;   // comprimento do ciclo de repetição em Z

// ==================================================
// FONTES DE LUZ (estado controlável em tempo de execução)
// ==================================================

const lights = {
    sol: {
        on: true,
        dir: [0.5, 1.0, 0.8],              // direção do sol
        color: [0.95, 0.90, 0.75]          // luz quente de sol
    },
    // Holofote agora é um SPOTLIGHT que sai do nariz da nave e aponta para
    // frente (-Z). pos/dir são atualizados no loop conforme a nave se move.
    holofote: {
        on: true,
        pos: [0, 3.2, -2.0],               // nariz da nave (atualizado no loop)
        dir: [0, -0.15, -1.0],             // aponta para frente e levemente para baixo
        color: [0.75, 0.88, 1.00],         // feixe branco-azulado de farol
        cosInner: Math.cos(0.26),          // ~15° cone cheio
        cosOuter: Math.cos(0.42)           // ~24° borda do cone
    },
    // ambiente mais baixa: a cena fica em penumbra para o feixe do farol
    // aparecer bem (o Sol, na tecla Z, devolve o "dia" para comparação).
    ambient: [0.12, 0.13, 0.17],
    fog: true,

    // ---- CICLO DIA/NOITE ----
    // fatorDia: 1 = dia pleno, 0 = noite plena (transição contínua).
    // cicloAuto: o tempo passa sozinho (tecla T liga/desliga).
    // Z força alternar dia<->noite instantaneamente (define o alvo).
    fatorDia: 1.0,
    fatorDiaAlvo: 1.0,
    cicloAuto: true,
    cicloFase: Math.PI / 2,
};

// duração de um ciclo completo dia->noite->dia (segundos)
const CICLO_DURACAO = 60;

// cores-chave interpoladas por fatorDia (0=noite, 1=dia)
const SOL_COR_DIA    = [0.95, 0.90, 0.75];
const AMBIENTE_DIA   = [0.45, 0.47, 0.52];
const AMBIENTE_NOITE = [0.10, 0.11, 0.16];
const CEU_DIA        = [0.46, 0.70, 0.92];
const CEU_NOITE      = [0.02, 0.04, 0.10];

function lerp3(a, b, t) {
    return [a[0]+(b[0]-a[0])*t, a[1]+(b[1]-a[1])*t, a[2]+(b[2]-a[2])*t];
}

// avança o ciclo dia/noite e atualiza fatorDia + cores derivadas
function atualizarCicloDiaNoite(dt) {
    if (lights.cicloAuto) {
        lights.cicloFase += (Math.PI * 2 / CICLO_DURACAO) * dt;
        lights.fatorDia = 0.5 + 0.5 * Math.sin(lights.cicloFase);
    } else {
        lights.fatorDia += (lights.fatorDiaAlvo - lights.fatorDia) * Math.min(1, dt * 3);
    }

    const f = lights.fatorDia;
    lights.ambient = lerp3(AMBIENTE_NOITE, AMBIENTE_DIA, f);
    lights.ceuCor  = lerp3(CEU_NOITE, CEU_DIA, f);
    lights.holofote.on = (f < 0.45);   // farol acende à noite
}

// ==================================================
// EMISSÃO (glow próprio) e luz do arco
// --------------------------------------------------
// Cores somadas direto no resultado final: o objeto "acende" mesmo com o
// Sol desligado. Valores baixos (0..1) para não estourar o branco.
// ==================================================
const EMISSAO = {
    anel:    [0.60, 0.48, 0.08],   // dourado quente
    poste:   [0.55, 0.50, 0.22],   // lâmpada amarela
    janela:  [0.10, 0.14, 0.20],   // janelas de prédio levemente acesas (sutil)
};

// cor da luz pontual emitida pelo arco mais próximo (ilumina o entorno)
const LUZ_ARCO = [1.4, 1.15, 0.35];

// --- luzes de tiro ---
const MAX_LASERS = 6;                       // deve bater com o #define do shader
const LASER_LUZ_COR = [0.5, 1.4, 0.6];      // verde que os tiros emitem
// buffer reaproveitado todo frame (evita alocar): MAX_LASERS * 3 floats
const laserPosBuffer = new Float32Array(MAX_LASERS * 3);

// devolve o anel mais próximo à FRENTE da nave (ou null se não houver),
// para servir de luz pontual que acende o caminho ao atravessar.
function arcoMaisProximo(naveWorld) {
    let melhor = null;
    let menorDist = Infinity;
    for (const r of Game.aneis) {
        // só considera arcos ainda à frente ou bem perto da nave
        if (r.z > naveWorld[2] + 4) continue;
        const dx = r.x - naveWorld[0];
        const dy = r.y - naveWorld[1];
        const dz = r.z - naveWorld[2];
        const d2 = dx*dx + dy*dy + dz*dz;
        if (d2 < menorDist) { menorDist = d2; melhor = r; }
    }
    // só ilumina se estiver razoavelmente perto (evita luz "fantasma" longe)
    return (melhor && menorDist < 40 * 40) ? melhor : null;
}

// Envia ao shader as luzes de tiro: os MAX_LASERS tiros mais próximos da
// câmera (ordenados por distância). Cada um vira uma luz pontual curta.
function enviarLuzesDeTiro(eye) {
    const tiros = Game.tiros;
    gl.uniform3fv(uLaserColor, LASER_LUZ_COR);

    if (!tiros || tiros.length === 0) {
        gl.uniform1i(uLaserCount, 0);
        return;
    }

    const ordenados = tiros
        .map(t => {
            const dx = t.x - eye[0], dy = t.y - eye[1], dz = t.z - eye[2];
            return { t, d2: dx*dx + dy*dy + dz*dz };
        })
        .sort((a, b) => a.d2 - b.d2);

    const n = Math.min(MAX_LASERS, ordenados.length);
    for (let i = 0; i < n; i++) {
        const t = ordenados[i].t;
        laserPosBuffer[i*3 + 0] = t.x;
        laserPosBuffer[i*3 + 1] = t.y;
        laserPosBuffer[i*3 + 2] = t.z;
    }
    for (let i = n; i < MAX_LASERS; i++) {
        laserPosBuffer[i*3 + 0] = 0;
        laserPosBuffer[i*3 + 1] = 0;
        laserPosBuffer[i*3 + 2] = 0;
    }

    gl.uniform3fv(uLaserPos, laserPosBuffer);
    gl.uniform1i(uLaserCount, n);
}

// ==================================================
// CÂMERAS (múltiplas configurações alternáveis)
// ==================================================
//
// Modo 0: ORBITAL     - gira em volta da cena com o mouse (câmera livre)
// Modo 1: PERSEGUIÇÃO  - atrás da nave, estilo jogo
// Modo 2: TORRE FIXA   - câmera parada em uma torre da cidade
// Modo 3: TOPO (cockpit alto) - vista de cima acompanhando a nave
//
// Troca com as teclas 1, 2, 3, 4 (ou C para ciclar).
// ==================================================

const CAM_NAMES = ["Orbital (mouse)", "Perseguição", "Torre fixa", "Visão superior"];
let camMode = 1;   // começa na câmera de perseguição (melhor para jogar)

// estado da câmera orbital (mouse)
let camYaw      = 0.7;
let camPitch    = 0.30;
let camDistance = 16;
let autoRotate  = false;

// FOV dinâmico: alarga um pouco durante o boost (efeito "punch" de velocidade)
const FOV_BASE  = Math.PI / 3.4;   // ~53°
const FOV_BOOST = Math.PI / 2.8;   // ~64° no boost
let fovAtual    = FOV_BASE;

let dragging = false;
let lastX = 0, lastY = 0;

canvas.addEventListener("mousedown", (e) => {
    dragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
});

window.addEventListener("mouseup", () => dragging = false);

window.addEventListener("mousemove", (e) => {
    if (!dragging || camMode !== 0) return;

    camYaw   -= (e.clientX - lastX) * 0.01;
    camPitch += (e.clientY - lastY) * 0.01;
    camPitch  = Math.max(0.02, Math.min(1.5, camPitch));

    lastX = e.clientX;
    lastY = e.clientY;
});
canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    camDistance *= (e.deltaY > 0) ? 1.08 : 0.92;
    camDistance = Math.max(4, Math.min(60, camDistance));
}, { passive: false });

window.addEventListener("keydown", (e) => {

    switch (e.code) {

        // Espaço = atirar (tratado em game.js). Rotação automática da
        // câmera orbital agora fica na tecla P, para não conflitar.
        case "KeyP":
            autoRotate = !autoRotate;
            break;

        // ---- troca de câmera ----
        case "Digit1": camMode = 0; break;
        case "Digit2": camMode = 1; break;
        case "Digit3": camMode = 2; break;
        case "Digit4": camMode = 3; break;
        case "KeyC":   camMode = (camMode + 1) % CAM_NAMES.length; break;

        // ---- DIA/NOITE ----
        case "KeyZ":
            lights.cicloAuto = false;
            lights.fatorDiaAlvo = (lights.fatorDia > 0.5) ? 0.0 : 1.0;
            break;
        case "KeyT":
            lights.cicloAuto = !lights.cicloAuto;
            if (lights.cicloAuto) {
                lights.cicloFase = Math.asin(Math.max(-1, Math.min(1, (lights.fatorDia - 0.5) / 0.5)));
            }
            break;

        // ---- outras luzes ----
        case "KeyX": lights.holofote.on = !lights.holofote.on; break;
        case "KeyF": lights.fog         = !lights.fog;         break;
    }

    updateHud();
});

// ==================================================
// HUD (mostra câmera e luzes ativas)
// ==================================================

function updateHud() {
    const hud = document.getElementById("hud");
    if (!hud) return;
    const periodo = lights.fatorDia > 0.5 ? "Dia" : "Noite";
    hud.innerHTML =
        `<strong>Câmera [${camMode + 1}]:</strong> ${CAM_NAMES[camMode]} &nbsp;|&nbsp; ` +
        `<strong>Período [Z]:</strong> ${periodo} &nbsp;|&nbsp; ` +
        `<strong>Ciclo [T]:</strong> ${lights.cicloAuto ? "AUTO" : "manual"} &nbsp;|&nbsp; ` +
        `<strong>Farol [X]:</strong> ${lights.holofote.on ? "ON" : "OFF"} &nbsp;|&nbsp; ` +
        `<strong>Névoa [F]:</strong> ${lights.fog ? "ON" : "OFF"}`;
}

// ==================================================
// CONFIGURAÇÃO INICIAL DO WEBGL
// ==================================================

gl.clearColor(0.46, 0.70, 0.92, 1.0);   // céu de Corneria
gl.viewport(0, 0, canvas.width, canvas.height);
gl.enable(gl.DEPTH_TEST);

// ==================================================
// SELETOR DE CÂMERA: devolve {eye, target} conforme o modo
// ==================================================

function computeCamera(alvoNave, time) {

    const up = [0, 1, 0];

    switch (camMode) {

        // ---- ORBITAL (controlada pelo mouse) ----
        case 0: {
            const alvo = [0, 2.5, 0];
            const eye = [
                alvo[0] + camDistance * Math.cos(camPitch) * Math.sin(camYaw),
                alvo[1] + camDistance * Math.sin(camPitch),
                alvo[2] + camDistance * Math.cos(camPitch) * Math.cos(camYaw)
            ];
            return { eye, target: alvo, up };
        }

        // ---- PERSEGUIÇÃO (atrás e acima da nave) ----
        case 1: {
            const eye = [
                alvoNave[0] - 1.2,
                alvoNave[1] + 2.2,
                alvoNave[2] + 9.0
            ];
            return { eye, target: [alvoNave[0], alvoNave[1] + 0.5, alvoNave[2] - 2.0], up };
        }

        // ---- TORRE FIXA (câmera parada na cidade olhando a nave) ----
        case 2: {
            const eye = [10.5, 8.0, -20.0];
            return { eye, target: alvoNave, up };
        }

        // ---- VISÃO SUPERIOR (de cima, acompanha a nave) ----
        case 3: {
            const eye = [alvoNave[0] + 0.01, alvoNave[1] + 14.0, alvoNave[2] + 0.5];
            return { eye, target: alvoNave, up };
        }
    }
}

// ==================================================
// LOOP DE ANIMAÇÃO
// ==================================================

let time = 0;

let ultimoFrame = performance.now();

function render() {

    // dt real (em segundos) para a lógica de jogo ficar independente do FPS
    const agora = performance.now();
    let dt = (agora - ultimoFrame) / 1000;
    ultimoFrame = agora;
    if (dt > 0.05) dt = 0.05;   // limita saltos (ex.: aba em segundo plano)

    time += dt;

    // ---- CICLO DIA/NOITE (avança o tempo e atualiza cores de iluminação) ----
    atualizarCicloDiaNoite(dt);
    updateHud();   // reflete período/ciclo que mudam sozinhos no tempo


    // ---- ATUALIZA A LÓGICA DE JOGO (controles, tiros, inimigos, colisões) ----
    atualizarJogo(dt);
    atualizarGameHud();

    if (autoRotate && camMode === 0) {
        camYaw += 0.006;
    }

    // ---- Nave controlada pelo jogador (posição vinda de Game.nave) ----
    const n = Game.nave;
    // leve flutuação quando parado, só na tela de início
    const bob = (Game.fase === Game.FASE.PRONTO) ? 0.15 * Math.sin(time * 1.5) : 0;

    // pisca a nave quando está invulnerável após levar dano
    const piscando = Game.invulnDano > 0 && (Math.floor(time * 20) % 2 === 0);

    // BARREL ROLL: durante o boost a nave dá um giro completo (360°) no
    // eixo Z. boostGiroProgresso() vai de 0 a 1 ao longo do boost; usamos
    // uma curva suave (easing) para o giro acelerar e desacelerar.
    const giroProg = boostGiroProgresso();
    const giroSuave = giroProg * giroProg * (3 - 2 * giroProg);   // smoothstep
    const barrelRoll = giroSuave * Math.PI * 2;                   // 0 -> 2π

    // Ordem: escala -> roll -> pitch -> translação (translação aplicada por
    // último, então usa diretamente as coordenadas de mundo de Game.nave).
    let m = m4.identity();
    m = m4.scale(m, SHIP_SCALE, SHIP_SCALE, SHIP_SCALE);
    m = m4.zRotate(m, n.roll + barrelRoll);   // roll de manobra + giro do boost
    m = m4.xRotate(m, n.pitch);
    m = m4.translate(m, n.x, n.y + bob, n.z);
    arwing.modelTransform = m;

    const naveWorld = [n.x, n.y + bob, n.z];

    // sombra da nave projetada no chão, acompanhando o X/Z
    let ms = m4.identity();
    ms = m4.translate(ms, naveWorld[0], 0, naveWorld[2]);
    shadow.modelTransform = ms;

    // ---- SPOTLIGHT: sai do nariz da nave e aponta para frente (-Z) ----
    // posição = um pouco à frente da nave; direção acompanha o roll/pitch
    lights.holofote.pos = [naveWorld[0], naveWorld[1], naveWorld[2] - 1.8];
    // direção para frente, inclinada para baixo, deslocada pelo roll lateral
    const sideTilt = Math.sin(n.roll) * 0.35;
    lights.holofote.dir = [sideTilt + n.x * 0.0, -0.18 + n.pitch * 0.5, -1.0];

    // O fundo do canvas acompanha o ciclo dia/noite (cor do céu interpolada).
    const ceu = lights.ceuCor || [0.46, 0.70, 0.92];
    gl.clearColor(ceu[0], ceu[1], ceu[2], 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    // ---- CÂMERA ----
    const alvoNave = [naveWorld[0], naveWorld[1] + 0.8, naveWorld[2]];
    const cam = computeCamera(alvoNave, time);

    // SHAKE de câmera no dano: perturba o "eye" por um instante (Game.danoFlash).
    if (Game.danoFlash > 0) {
        const amp = 0.5 * Game.danoFlash;
        cam.eye[0] += (Math.random() * 2 - 1) * amp;
        cam.eye[1] += (Math.random() * 2 - 1) * amp;
    }

    const view = lookAt(cam.eye, cam.target, cam.up);

    // PROJEÇÃO PERSPECTIVA aplicada na cena
    const fovAlvo = boostAtivo() ? FOV_BOOST : FOV_BASE;
    fovAtual += (fovAlvo - fovAtual) * Math.min(1, dt * 8);
    const proj = perspective(fovAtual, canvas.width / canvas.height, 0.1, 480);

    gl.uniformMatrix4fv(uView, false, view);
    gl.uniformMatrix4fv(uProjection, false, proj);
    gl.uniform3fv(uCameraPos, cam.eye);

    // ---- ILUMINAÇÃO (envia o estado das fontes para o shader) ----
    gl.uniform3fv(uLightDir0,   lights.sol.dir);
    gl.uniform3fv(uLightColor0, lights.sol.color);
    gl.uniform1f(uLightOn0,     lights.fatorDia);

    gl.uniform3fv(uLightPos1,    lights.holofote.pos);
    gl.uniform3fv(uLightColor1,  lights.holofote.color);
    gl.uniform1f(uLightOn1,      lights.holofote.on ? 1.0 : 0.0);
    gl.uniform3fv(uSpotDir,      lights.holofote.dir);
    gl.uniform1f(uSpotCosInner,  lights.holofote.cosInner);
    gl.uniform1f(uSpotCosOuter,  lights.holofote.cosOuter);

    // ---- LUZ 2: arco (anel) mais próximo à frente ilumina o entorno ----
    const arco = arcoMaisProximo(naveWorld);
    if (arco) {
        gl.uniform3fv(uPointPos, [arco.x, arco.y, arco.z]);
        gl.uniform3fv(uPointColor, LUZ_ARCO);
        gl.uniform1f(uPointOn, 1.0);
    } else {
        gl.uniform1f(uPointOn, 0.0);
    }
        // ---- LUZES DE TIRO: cada tiro acende o caminho ao redor ----
    enviarLuzesDeTiro(cam.eye);

    gl.uniform3fv(uAmbient, lights.ambient);
    gl.uniform1f(uFogOn,    lights.fog ? 1.0 : 0.0);

    // ---- rolagem da textura do chão/pista (sensação de movimento) ----
    // V repete muitas vezes (chão uvScale=26, pista vRep=20); dividimos o
    // scroll do mundo por um fator proporcional para a velocidade parecer certa.
    const scrollV = -(Game.mundoScroll / 4.5);   // divisor menor = chão "corre" mais
    gl.uniform2f(uTexScroll, 0.0, scrollV);

    drawObject(ground);
    drawObject(road);

    drawObject(shadow);

    // decoração lateral (árvores, rochas, postes, casario) rolando
    desenharLateral();

    // riscos de velocidade (periferia) — reforçam a sensação de movimento
    desenharStreaks();

    // prédios (cenário + obstáculos) rolando com o mundo
    desenharPredios();

    // PORTÃO = muralha de picos: só existe durante a fase de abertura.
    // Rola com o mundo (igual aos prédios) vindo de longe até a nave.
    if (Game.portal) {
        let mp = m4.identity();
        mp = m4.translate(mp, 0, 0, Game.portal.z);
        portalObj.modelTransform = mp;
        drawObject(portalObj);
    }
    
    // prédios (cenário + obstáculos) rolando com o mundo
    desenharPredios();

    if (!piscando) drawObject(arwing);

    // ---- desenha as entidades de JOGO ----
    desenharEntidadesDeJogo();

    requestAnimationFrame(render);
}

// ==================================================
// DESENHO DA DECORAÇÃO LATERAL (árvores, rochas, postes, casario)
// Cada peça usa sua malha própria (lateralObjs[tipo]), escalada e
// posicionada por instância a partir de Game.lateral.
// ==================================================

function desenharLateral() {
    for (const l of Game.lateral) {
                const obj = lateralObjs[l.tipo];
        if (!obj) continue;
        obj.tint = l.cor;
        // postes acendem (emissão); demais peças ficam sem brilho próprio
        obj.emissive = (l.tipo === "poste") ? EMISSAO.poste : null;

        // ordem: escala -> giro (Y) -> translação (posição no mundo)
        let m = m4.identity();
        m = m4.scale(m, l.escala, l.escala, l.escala);
        m = m4.yRotate(m, l.giro);
        m = m4.translate(m, l.x, 0, l.z);
        obj.modelTransform = m;
        drawObject(obj);
        obj.tint = null;
        obj.emissive = null;
    }
}

// ==================================================
// SPEED STREAKS — riscos finos e brilhantes passando pela periferia.
// ==================================================
function desenharStreaks() {
    const brilho = 0.35 + 0.65 * (1 - lights.fatorDia);   // mais forte à noite
    streakObj.tint = [0.7, 0.85, 1.0];
    streakObj.emissive = [0.5 * brilho, 0.7 * brilho, 1.0 * brilho];
    for (const s of Game.streaks) {
        let m = m4.identity();
        m = m4.translate(m, s.x, s.y, s.z);
        streakObj.modelTransform = m;
        drawObject(streakObj);
    }
    streakObj.tint = null;
    streakObj.emissive = null;
}

function desenharPredios() {
    buildingObj.emissive = EMISSAO.janela;   // leve brilho de janelas acesas
    for (const p of Game.predios) {
        buildingObj.tint = p.cor;   // cor da construção (variação visual)

        // ordem: escala -> translação (translação por último = posição no mundo)
        let m = m4.identity();
        m = m4.scale(m, p.w, p.h, p.d);
        m = m4.translate(m, p.x, 0, p.z);
        buildingObj.modelTransform = m;
        drawObject(buildingObj);
    }
    buildingObj.tint = null;   // restaura para não afetar outros desenhos
    buildingObj.emissive = null;
}

// ==================================================
// DESENHO DAS ENTIDADES DE JOGO
// Reutiliza uma malha por tipo, mudando só a matriz de modelo.
// ==================================================

// Monta e envia ao shader as posições dos tiros que viram "luz pontual".
// Para não estourar os uniforms nem o custo por pixel, só enviamos os
// MAX_LASERS tiros mais próximos da câmera (ordenados por distância).
function desenharEntidadesDeJogo() {

    // tiros (lasers)
    for (const t of Game.tiros) {
        let m = m4.identity();
        m = m4.translate(m, t.x, t.y, t.z);
        laserObj.modelTransform = m;
        drawObject(laserObj);
    }

    // inimigos (giram no próprio eixo para dar vida). Cada inimigo tem tipo
    // com cor, tamanho e brilho (emissão) próprios — vindos de Game.inimigos.
    for (const e of Game.inimigos) {
        enemyObj.tint = e.cor || [1, 1, 1];
        enemyObj.emissive = e.emissive || null;
        const s = e.escala || 1.0;
        let m = m4.identity();
        m = m4.scale(m, s, s, s);                   // tamanho por tipo
        m = m4.yRotate(m, time * 1.5 + e.fase);     // rotação local
        m = m4.translate(m, e.x, e.y, e.z);         // posição no mundo (aplicada por último)
        enemyObj.modelTransform = m;
        drawObject(enemyObj);
    }
    enemyObj.tint = null;
    enemyObj.emissive = null;

    // anéis de bônus (coletáveis): deita o anel de frente e gira.
    // Brilham (emissão dourada) para serem bem visíveis no escuro.
    ringObj.emissive = EMISSAO.anel;
    for (const r of Game.aneis) {
        let m = m4.identity();
        m = m4.xRotate(m, Math.PI / 2);   // deixa o anel "de frente" para a nave
        m = m4.zRotate(m, r.girar);
        m = m4.translate(m, r.x, r.y, r.z);
        ringObj.modelTransform = m;
        drawObject(ringObj);
    }
    ringObj.emissive = null;


    // explosões (crescem e somem). Brilham e esmaecem conforme desaparecem.
    for (const ex of Game.explosoes) {
        const prog = ex.t / ex.duracao;          // 0 -> 1
        const escala = 0.5 + prog * 1.8;
        const fade = 1.0 - prog;                 // brilho some com o tempo
        explosionObj.emissive = [1.4 * fade, 0.7 * fade, 0.2 * fade];
        let m = m4.identity();
        m = m4.scale(m, escala, escala, escala);
        m = m4.yRotate(m, prog * 6.0);
        m = m4.translate(m, ex.x, ex.y, ex.z);
        explosionObj.modelTransform = m;
        drawObject(explosionObj);
    }
    explosionObj.emissive = null;
}

// ==================================================
// HUD E TELAS DE JOGO (pontuação, vidas, início/vitória/derrota)
// ==================================================

const elScore   = document.getElementById("scoreBox");
const elMeta    = document.getElementById("metaBox");
const elVidas   = document.getElementById("vidasBox");
const elBoost   = document.getElementById("boostBox");
const elOverlay = document.getElementById("overlay");
const elTitulo  = document.getElementById("overlayTitulo");
const elSub     = document.getElementById("overlaySub");
const elResumo  = document.getElementById("overlayResumo");
const elDica    = document.getElementById("overlayDica");
const elBanner  = document.getElementById("banner");
const elBanTit  = document.getElementById("bannerTitulo");
const elBanSub  = document.getElementById("bannerSub");
const elDanoFlash = document.getElementById("danoFlash");

function mostrarBanner(titulo, sub) {
    if (!elBanner) return;
    elBanTit.textContent = titulo;
    elBanSub.textContent = sub;
    elBanner.classList.remove("escondido");
}
function esconderBanner() {
    if (elBanner) elBanner.classList.add("escondido");
}

function atualizarGameHud() {
    // flash vermelho de dano: opacidade proporcional ao timer (pico ~0.5s)
    if (elDanoFlash) {
        const op = Math.min(1, Math.max(0, Game.danoFlash / 0.5));
        elDanoFlash.style.opacity = op.toFixed(2);
    }
    if (elScore) elScore.textContent = Game.pontuacao;
    if (elMeta) {
        const vel = Math.round(velocidadeMundoAtual() * 10);   // "km/h" fictício
        elMeta.innerHTML = "Meta: " + Game.config.pontuacaoVitoria +
            " &nbsp;|&nbsp; Vel: " + vel + (boostAtivo() ? " ▲" : "");
    }
    if (elVidas) elVidas.textContent = "♥".repeat(Math.max(0, Game.vidas));
    if (elBoost) {
        if (boostAtivo()) {
            elBoost.textContent = "BOOST!";
            elBoost.style.color = "#ffe066";
        } else if (boostDisponivel()) {
            elBoost.textContent = "BOOST pronto";
            elBoost.style.color = "#7fff9c";
        } else {
            elBoost.textContent = "BOOST recarregando";
            elBoost.style.color = "#888";
        }
    }
}

// mostra/esconde as telas conforme a fase muda
function aoMudarFase(fase) {
    if (!elOverlay) return;

    // fase de ABERTURA: esconde a tela cheia e mostra um banner de boas-vindas
    if (fase === Game.FASE.ABERTURA) {
        elOverlay.classList.add("escondido");
        mostrarBanner("APROXIMANDO-SE DE NOVA CÓRNEA",
                      "Atravesse o Portão de Nova Córnea para começar!");
        return;
    }

    if (fase === Game.FASE.JOGANDO) {
        elOverlay.classList.add("escondido");
        esconderBanner();
        return;
    }

    esconderBanner();
    elOverlay.classList.remove("escondido");

    if (fase === Game.FASE.PRONTO) {
        elTitulo.textContent = "STAR FOX";
        elTitulo.className = "";
        elSub.innerHTML = "Pilote rumo a <strong>Nova Córnea</strong> e atravesse o " +
            "<strong>Portão</strong> para iniciar a defesa. Destrua as naves inimigas " +
            "e cruze os anéis dourados para pontuar. <strong>Desvie dos prédios e do " +
            "portão</strong> — bater custa uma vida! Alcance <strong>" +
            Game.config.pontuacaoVitoria + "</strong> pontos antes de perder suas " +
            Game.config.vidasIniciais + " vidas.";
        elResumo.textContent = "";
        elDica.textContent = "Pressione ENTER para começar";
    }
    else if (fase === Game.FASE.VITORIA) {
        elTitulo.textContent = "VITÓRIA!";
        elTitulo.className = "vitoria";
        elSub.textContent = "Você defendeu Corneria e atingiu a meta de pontuação!";
        elResumo.innerHTML = resumoPartida();
        elDica.textContent = "Pressione R para jogar de novo";
    }
    else if (fase === Game.FASE.DERROTA) {
        elTitulo.textContent = "FIM DE JOGO";
        elTitulo.className = "derrota";
        elSub.textContent = "Sua Arwing foi abatida. Tente novamente!";
        elResumo.innerHTML = resumoPartida();
        elDica.textContent = "Pressione R para reiniciar";
    }
}

function resumoPartida() {
    const s = Game.stats;
    return `Pontuação: <strong>${Game.pontuacao}</strong> &nbsp;|&nbsp; Recorde: ${Game.recorde}<br>` +
           `Inimigos destruídos: ${s.destruidos} &nbsp;|&nbsp; Anéis coletados: ${s.coletados} &nbsp;|&nbsp; ` +
           `Inimigos que escaparam: ${s.escaparam}`;
}

// liga os controles de jogo e a troca de telas
registrarEntradasDeJogo();
Game.onFaseMudou = aoMudarFase;
aoMudarFase(Game.fase);   // desenha a tela inicial

updateHud();
render();
