(function(global) {
    'use strict';

    // Promoção de Fim de Ano 2026 (02/12/2026 a 31/12/2026 — 30 dias corridos no fuso de Brasília -03:00).
    // Regras do produto:
    // 1. Quem já possui licença anual ativa (status === 'ativo') NUNCA é afetado.
    // 2. Quem baixar e se cadastrar no período promocional pode usar todas as funções
    //    (Aulas, Frequência, Avaliações, Notas, sincronizações e Tablet) sem limites do teste até 31/12/2026.
    // 3. A geração de aulas por IA fica bloqueada durante o teste promocional (exclusiva da licença anual).
    // 4. A partir de 01/01/2027 00:00 (-03:00), a promoção encerra automaticamente e o teste promocional expira.

    const INICIO_ISO = '2026-12-02T00:00:00-03:00';
    const FIM_ISO = '2026-12-31T23:59:59.999-03:00';
    const INICIO_MS = Date.parse(INICIO_ISO);
    const FIM_MS = Date.parse(FIM_ISO);
    const DURACAO_DIAS = 30;
    const DIA_MS = 24 * 60 * 60 * 1000;

    const ROTULO_PERIODO = '02/12 a 31/12/2026';
    const MENSAGEM_IA_BLOQUEADA = 'A geração de aulas por IA não está incluída na promoção de fim de ano (02/12 a 31/12/2026). Adquira sua licença anual para liberar a IA agora e manter o acesso completo em 2027.';

    function paraTimestamp(valor) {
        if (typeof valor === 'number') return Number.isFinite(valor) ? valor : NaN;
        if (valor instanceof Date) return valor.getTime();
        if (typeof valor === 'string' && valor.trim()) return Date.parse(valor);
        return NaN;
    }

    function promocaoAtiva(agora = Date.now()) {
        const ts = paraTimestamp(agora);
        return Number.isFinite(ts) && ts >= INICIO_MS && ts <= FIM_MS;
    }

    function diasRestantesPromocao(agora = Date.now()) {
        const ts = paraTimestamp(agora);
        if (!Number.isFinite(ts) || ts > FIM_MS) return 0;
        if (ts < INICIO_MS) return DURACAO_DIAS;
        const restante = Math.ceil((FIM_MS - ts) / DIA_MS);
        return Math.max(1, Math.min(DURACAO_DIAS, restante));
    }

    function dataDentroDaPromocao(iso) {
        const ts = paraTimestamp(iso);
        return Number.isFinite(ts) && ts >= INICIO_MS && ts <= FIM_MS;
    }

    function licencaElegivelPromocao(licenca, { inicioTesteLocal = '', agora = Date.now() } = {}) {
        const info = licenca && typeof licenca === 'object' ? licenca : {};
        // Regra absoluta: quem já possui licença anual ativa não é afetado.
        if (info.status === 'ativo') return false;
        if (info.precisaConfirmarVinculo || info.limiteDispositivosAtingido) return false;
        if (!promocaoAtiva(agora)) return false;

        if (info.status === 'teste') return true;
        if (info.status === 'expirado') {
            // Cobre também o caso em que o servidor antigo (limite de 5 dias) marcou expirado
            // durante a janela promocional para um cadastro iniciado em 02/12–31/12/2026.
            return Boolean(
                info.promocaoFimDeAno === true
                || dataDentroDaPromocao(info.inicioTeste)
                || dataDentroDaPromocao(inicioTesteLocal)
                || dataDentroDaPromocao(info.inicioTesteLocal)
            );
        }
        return false;
    }

    function promocaoExpiradaParaConta(licenca, { inicioTesteLocal = '', agora = Date.now() } = {}) {
        const info = licenca && typeof licenca === 'object' ? licenca : {};
        if (info.status === 'ativo') return false;
        const ts = paraTimestamp(agora);
        if (!Number.isFinite(ts) || ts <= FIM_MS) return false;
        if (info.status !== 'teste') return false;
        return Boolean(
            info.promocaoFimDeAno === true
            || dataDentroDaPromocao(info.inicioTeste)
            || dataDentroDaPromocao(inicioTesteLocal)
            || dataDentroDaPromocao(info.inicioTesteLocal)
        );
    }

    const api = Object.freeze({
        INICIO_ISO,
        FIM_ISO,
        INICIO_MS,
        FIM_MS,
        DURACAO_DIAS,
        ROTULO_PERIODO,
        MENSAGEM_IA_BLOQUEADA,
        promocaoAtiva,
        diasRestantesPromocao,
        dataDentroDaPromocao,
        licencaElegivelPromocao,
        promocaoExpiradaParaConta
    });

    global.SiaepPromoFimDeAnoModel = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
