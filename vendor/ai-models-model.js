(function(global) {
    'use strict';

    const URL_AI_STUDIO_CHAVE = 'https://aistudio.google.com/apikey';
    const MODELO_PADRAO = 'gemini-2.5-flash';

    // Catálogo curado de modelos Gemini voltados à geração de planos de aula em texto/JSON.
    // Quando o professor testa a chave no app ou no tablet, os modelos realmente liberados
    // para a conta (inclusive novas gerações como Gemini 3.x) são descobertos via API e
    // mesclados automaticamente a esta lista.
    const MODELOS_PADRAO = Object.freeze([
        Object.freeze({
            id: 'gemini-2.5-flash',
            nome: 'Gemini 2.5 Flash',
            descricao: 'Recomendado — rápido e equilibrado'
        }),
        Object.freeze({
            id: 'gemini-2.5-flash-lite',
            nome: 'Gemini 2.5 Flash-Lite',
            descricao: 'Mais leve — ideal para cota gratuita'
        }),
        Object.freeze({
            id: 'gemini-2.5-pro',
            nome: 'Gemini 2.5 Pro',
            descricao: 'Mais detalhado — planos aprofundados'
        }),
        Object.freeze({
            id: 'gemini-2.0-flash',
            nome: 'Gemini 2.0 Flash',
            descricao: 'Alternativa estável'
        })
    ]);

    const PADRAO_MODELO_SEGURO = /^gemini-[a-z0-9._-]{1,72}$/i;
    const TERMOS_EXCLUIDOS = /(embedding|imagen|veo|tts|audio|live|robotics|computer-use|aqa|bisheng|vision|image|learnlm)/i;

    function normalizarModelo(valor) {
        const limpo = String(valor || '').replace(/^models\//i, '').trim().toLowerCase();
        return PADRAO_MODELO_SEGURO.test(limpo) ? limpo : MODELO_PADRAO;
    }

    function mapaCurado() {
        return new Map(MODELOS_PADRAO.map((item, indice) => [item.id, { ...item, prioridade: indice }]));
    }

    function pontuarModelo(id, curados) {
        if (curados.has(id)) return curados.get(id).prioridade;
        const m = id.match(/^gemini-(\d+)(?:\.(\d+))?/);
        const major = m ? Number(m[1]) : 0;
        const minor = m && m[2] ? Number(m[2]) : 0;
        const isExperimental = /(exp|preview|latest)/i.test(id) ? 1 : 0;
        const isFlash = /flash/i.test(id) ? 0 : 1;
        return 100 - (major * 10 + minor) + isExperimental * 3 + isFlash;
    }

    function normalizarItemModelo(item) {
        if (!item) return null;
        const brutoId = typeof item === 'string' ? item : (item.id || item.name || '');
        const limpo = String(brutoId).replace(/^models\//i, '').trim().toLowerCase();
        if (!PADRAO_MODELO_SEGURO.test(limpo) || TERMOS_EXCLUIDOS.test(limpo)) return null;
        const curado = MODELOS_PADRAO.find(base => base.id === limpo);
        const nome = String(item?.nome || item?.displayName || curado?.nome || limpo).trim().slice(0, 80);
        const descricao = String(item?.descricao || curado?.descricao || '').trim().slice(0, 120);
        return { id: limpo, nome, descricao };
    }

    // Filtra a resposta bruta de GET /v1beta/models para manter apenas modelos Gemini de texto
    // compatíveis com generateContent.
    function filtrarModelosDisponiveis(dadosApi) {
        const brutos = Array.isArray(dadosApi) ? dadosApi : (Array.isArray(dadosApi?.models) ? dadosApi.models : []);
        const curados = mapaCurado();
        const porId = new Map();

        for (const item of brutos) {
            const metodos = Array.isArray(item?.supportedGenerationMethods)
                ? item.supportedGenerationMethods
                : (Array.isArray(item?.supportedActions) ? item.supportedActions : null);
            if (metodos && !metodos.includes('generateContent')) continue;
            const normalizado = normalizarItemModelo(item);
            if (!normalizado || porId.has(normalizado.id)) continue;
            porId.set(normalizado.id, normalizado);
        }

        if (!porId.size) return MODELOS_PADRAO.map(item => ({ ...item }));
        return [...porId.values()].sort((a, b) => {
            const diff = pontuarModelo(a.id, curados) - pontuarModelo(b.id, curados);
            return diff !== 0 ? diff : a.id.localeCompare(b.id);
        });
    }

    function mesclarCatalogo(descobertos = [], selecionado = '') {
        const curados = mapaCurado();
        const porId = new Map();
        const listaDescobertos = Array.isArray(descobertos) ? descobertos : [];
        const base = listaDescobertos.length ? listaDescobertos : MODELOS_PADRAO;

        for (const item of base) {
            const normalizado = normalizarItemModelo(item);
            if (normalizado && !porId.has(normalizado.id)) porId.set(normalizado.id, normalizado);
        }
        // Garante que os modelos curados continuem disponíveis caso a lista venha parcial.
        for (const item of MODELOS_PADRAO) {
            if (!porId.has(item.id)) porId.set(item.id, { ...item });
        }
        if (selecionado) {
            const selNorm = normalizarItemModelo(selecionado);
            if (selNorm && !porId.has(selNorm.id)) porId.set(selNorm.id, selNorm);
        }

        return [...porId.values()].sort((a, b) => {
            const diff = pontuarModelo(a.id, curados) - pontuarModelo(b.id, curados);
            return diff !== 0 ? diff : a.id.localeCompare(b.id);
        });
    }

    function rotuloModelo(item) {
        if (!item) return '';
        return item.descricao ? `${item.nome} — ${item.descricao}` : item.nome;
    }

    function traduzirErroGemini(status, detalhe = '') {
        const codigo = Number(status);
        if (codigo === 400 || codigo === 401 || codigo === 403) {
            return 'Chave da API Gemini recusada. Clique em “Abrir Google AI Studio”, confira se copiou a chave completa e salve novamente.';
        }
        if (codigo === 404) {
            return 'O modelo selecionado não está disponível para esta chave. Clique em “Atualizar modelos” e escolha outro modelo.';
        }
        if (codigo === 429) {
            return 'Limite temporário do plano gratuito atingido neste modelo. Aguarde um instante ou troque para “Gemini 2.5 Flash-Lite”.';
        }
        if (codigo >= 500 && codigo < 600) {
            return 'Os servidores do Google Gemini estão temporariamente sobrecarregados. Tente novamente em alguns segundos.';
        }
        const texto = String(detalhe || '').trim();
        return texto || (Number.isFinite(codigo) && codigo > 0 ? `A API Gemini respondeu HTTP ${codigo}.` : 'Não foi possível comunicar com a API Gemini.');
    }

    const api = Object.freeze({
        URL_AI_STUDIO_CHAVE,
        MODELO_PADRAO,
        MODELOS_PADRAO,
        normalizarModelo,
        filtrarModelosDisponiveis,
        mesclarCatalogo,
        normalizarCatalogoModelos: mesclarCatalogo,
        rotuloModelo,
        rotuloOpcao: rotuloModelo,
        traduzirErroGemini
    });

    global.SiaepAiModelsModel = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
