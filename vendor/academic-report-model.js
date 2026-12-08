(function(global) {
    'use strict';

    const PERIODOS = Object.freeze(['1º PERIODO', '2º PERIODO', '3º PERIODO', '4º PERIODO']);
    const NOTA_MINIMA_RECUPERACAO = 6;
    const NOTA_MINIMA_APROVACAO = 6;
    const SITUACOES_FINAIS = Object.freeze({
        APROVADO: Object.freeze({ codigo: 'APROVADO', rotulo: 'Aprovado', nivel: 'safe' }),
        AVALIACAO_FINAL: Object.freeze({ codigo: 'AVALIACAO_FINAL', rotulo: 'Avaliação final', nivel: 'warning' }),
        APROVADO_AF: Object.freeze({ codigo: 'APROVADO_AF', rotulo: 'Aprovado (Av. Final)', nivel: 'safe' }),
        CONSELHO_CLASSE: Object.freeze({ codigo: 'CONSELHO_CLASSE', rotulo: 'Conselho de classe', nivel: 'warning' }),
        APROVADO_CC: Object.freeze({ codigo: 'APROVADO_CC', rotulo: 'Aprovado (Conselho)', nivel: 'safe' }),
        REPROVADO: Object.freeze({ codigo: 'REPROVADO', rotulo: 'Reprovado', nivel: 'danger' }),
        EM_ANDAMENTO: Object.freeze({ codigo: 'EM_ANDAMENTO', rotulo: 'Em andamento', nivel: 'neutral' })
    });

    function texto(valor) {
        return String(valor ?? '').trim().replace(/\s+/g, ' ');
    }

    function assinatura(valor) {
        if (global.SiaepGradeSyncModel?.assinatura) return global.SiaepGradeSyncModel.assinatura(valor);
        return texto(valor).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleUpperCase('pt-BR');
    }

    function canonizar(valor) {
        return assinatura(valor).replace(/[º°]/g, '').replace(/[^A-Z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
    }

    function normalizarPeriodo(valor) {
        const numero = canonizar(valor).match(/\b([1-4])\b/)?.[1];
        return numero ? `${numero}º PERIODO` : '';
    }

    function arredondar(valor) {
        return Number.isFinite(valor) ? Math.round((valor + Number.EPSILON) * 100) / 100 : null;
    }

    function formatarNota(valor) {
        return Number.isFinite(valor)
            ? Number(valor).toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })
            : '—';
    }

    function parseNotaValor(valor) {
        if (valor === null || valor === undefined) return { vazia: true, valida: true, numero: null };
        if (typeof valor === 'number') {
            if (!Number.isFinite(valor) || valor < 0 || valor > 10) return { vazia: false, valida: false, numero: null };
            return { vazia: false, valida: true, numero: valor };
        }
        const limpo = texto(valor);
        if (!limpo) return { vazia: true, valida: true, numero: null };
        if (!/^\d+(?:[.,]\d+)?$/.test(limpo)) return { vazia: false, valida: false, numero: null };
        const numero = Number(limpo.replace(',', '.'));
        if (!Number.isFinite(numero) || numero < 0 || numero > 10) return { vazia: false, valida: false, numero: null };
        return { vazia: false, valida: true, numero };
    }

    function podeRegistrarRecuperacao(valor) {
        const parsed = parseNotaValor(valor);
        return !parsed.vazia && parsed.valida && parsed.numero < NOTA_MINIMA_RECUPERACAO;
    }

    function valorNota(nota) {
        if (!nota?.possuiNota) return null;
        const numero = Number(nota.valor);
        return Number.isFinite(numero) && numero >= 0 && numero <= 10 ? numero : null;
    }

    // Fonte única de cálculo da média bimestral (Avaliação do Período + Recuperação Paralela),
    // compartilhada entre o Relatório Bimestral do Diário local, o Preview de Notas e o editor.
    function calcularMediaBimestralPares(paresValores = []) {
        const lista = Array.isArray(paresValores) ? paresValores : [];
        let possuiNotaInvalida = false;
        const resultados = lista.map((par, indice) => {
            const parId = texto(par?.id || par?.parId) || `av-${indice + 1}`;
            const apParsed = parseNotaValor(par?.ap);
            const rpParsed = parseNotaValor(par?.rp);
            if (!apParsed.valida || !rpParsed.valida) possuiNotaInvalida = true;
            const ap = apParsed.numero;
            const rp = rpParsed.numero;
            if (ap === null) {
                return { parId, ap, rp, efetiva: null, origem: '', pendente: true, memoria: 'AP ausente' };
            }
            const usarRecuperacao = rp !== null && rp > ap;
            const efetiva = usarRecuperacao ? rp : ap;
            return {
                parId,
                ap,
                rp,
                efetiva,
                origem: usarRecuperacao ? 'RP' : 'AP',
                pendente: false,
                memoria: rp === null ? `${ap}` : `máx(${ap}; ${rp}) = ${efetiva}`
            };
        });
        const validas = resultados.map(item => item.efetiva).filter(Number.isFinite);
        // App (2026-10-21, pedido do usuário): a média divide pela quantidade de avaliações
        // do período, não só pelas notas lançadas. Com 8 e 9 lançadas e uma terceira ausente,
        // a média parcial é 17 / 3 = 5,67, e não 17 / 2 = 8,5, que parecia nota já fechada.
        const media = lista.length > 0 && validas.length
            ? arredondar(validas.reduce((total, valor) => total + valor, 0) / lista.length)
            : null;
        const completo = lista.length > 0 && resultados.every(item => !item.pendente) && !possuiNotaInvalida;
        const ausentes = resultados.filter(item => item.pendente).length;
        let memoria = 'Sem notas efetivas';
        if (validas.length) {
            const sufixos = [];
            if (ausentes) sufixos.push(`${ausentes} nota(s) ausente(s)`);
            if (possuiNotaInvalida) sufixos.push('há nota inválida na linha');
            memoria = `(${validas.join(' + ')}) / ${lista.length} = ${media}${sufixos.length ? ` (${sufixos.join('; ')})` : ''}`;
        } else if (possuiNotaInvalida) {
            memoria = 'Há nota inválida na linha';
        }
        return {
            pares: resultados,
            totalAvaliacoes: lista.length,
            media,
            mediaOficial: completo ? media : null,
            mediaTexto: media === null ? '—' : `${formatarNota(media)}${completo ? '' : ' *'}`,
            completo,
            pendencias: ausentes,
            possuiNotaInvalida,
            memoria
        };
    }

    function calcularMediaBimestralValores(valores = [], totalAvaliacoes = null) {
        const lista = Array.isArray(valores) ? valores : [];
        const qtd = Number.isInteger(totalAvaliacoes) && totalAvaliacoes >= 0
            ? totalAvaliacoes
            : Math.ceil(lista.length / 2);
        const pares = Array.from({ length: qtd }, (_, indice) => ({
            id: `av-${indice + 1}`,
            ap: lista[indice * 2] ?? '',
            rp: lista[indice * 2 + 1] ?? ''
        }));
        return calcularMediaBimestralPares(pares);
    }

    function ordenarAlunos(alunos, notas) {
        const mapa = new Map();
        (Array.isArray(alunos) ? alunos : []).forEach(aluno => {
            if (aluno?.id) mapa.set(aluno.id, { ...aluno });
        });
        (Array.isArray(notas) ? notas : []).forEach(nota => {
            if (!nota?.alunoId || mapa.has(nota.alunoId)) return;
            mapa.set(nota.alunoId, {
                id: nota.alunoId,
                matricula: nota.matricula,
                nome: nota.nome,
                ordem: nota.ordem,
                situacao: nota.situacaoMatricula
            });
        });
        return [...mapa.values()].sort((a, b) =>
            (Number(a.ordem) || 99999) - (Number(b.ordem) || 99999)
            || texto(a.nome).localeCompare(texto(b.nome), 'pt-BR')
        );
    }

    function montarPares(avaliacoes, periodo) {
        const doPeriodo = (Array.isArray(avaliacoes) ? avaliacoes : [])
            .filter(item => normalizarPeriodo(item?.periodo) === periodo);
        const principais = doPeriodo
            .filter(item => canonizar(item?.tipo).includes('AVALIACAO DO PERIODO'))
            .sort((a, b) => Number(a.ordem) - Number(b.ordem) || texto(a.id).localeCompare(texto(b.id)));
        const recuperacoes = doPeriodo.filter(item => canonizar(item?.tipo).includes('RECUPERACAO PARALELA'));
        return principais.map((principal, indice) => {
            const chave = texto(principal.avaliacaoPrincipalId || principal.chavePar || principal.id);
            const recuperacao = recuperacoes
                .filter(item => texto(item.avaliacaoPrincipalId || item.chavePar) === chave)
                .sort((a, b) => Number(a.ordem) - Number(b.ordem))[0] || null;
            return {
                id: chave || texto(principal.id),
                indice: indice + 1,
                principal,
                recuperacao,
                rotulo: principal.descricao || principal.instrumento || `Avaliação ${indice + 1}`
            };
        });
    }

    function calcularRelatorioBimestral({ avaliacoes = [], notas = [], alunos = [], periodo = '' } = {}) {
        const periodoNormalizado = normalizarPeriodo(periodo);
        if (!periodoNormalizado) throw new Error('O relatório bimestral exige um período válido.');
        const pares = montarPares(avaliacoes, periodoNormalizado);
        const porAvaliacaoAluno = new Map(
            notas.filter(item => item?.avaliacaoId && item?.alunoId)
                .map(item => [`${item.avaliacaoId}|${item.alunoId}`, item])
        );
        const linhas = ordenarAlunos(alunos, notas).map(aluno => {
            const calculo = calcularMediaBimestralPares(pares.map(par => ({
                id: par.id,
                ap: valorNota(porAvaliacaoAluno.get(`${par.principal.id}|${aluno.id}`)),
                rp: par.recuperacao
                    ? valorNota(porAvaliacaoAluno.get(`${par.recuperacao.id}|${aluno.id}`))
                    : null
            })));
            return {
                alunoId: aluno.id,
                matricula: texto(aluno.matricula),
                nome: texto(aluno.nome),
                ordem: texto(aluno.ordem),
                situacao: texto(aluno.situacao || aluno.situacaoMatricula),
                pares: calculo.pares,
                media: calculo.media,
                mediaOficial: calculo.mediaOficial,
                completo: calculo.completo,
                pendencias: calculo.pendencias,
                memoria: calculo.memoria
            };
        });
        return {
            schemaVersion: 1,
            tipo: 'BIMESTRAL',
            periodo: periodoNormalizado,
            pares: pares.map(par => ({
                id: par.id,
                indice: par.indice,
                rotulo: par.rotulo,
                avaliacaoId: par.principal.id,
                recuperacaoId: par.recuperacao?.id || ''
            })),
            linhas,
            completo: pares.length > 0 && linhas.length > 0 && linhas.every(item => item.completo),
            aviso: 'Cálculo local para conferência. A média soma as notas lançadas e divide pela quantidade de avaliações do período; nota ausente fica pendente e não soma nada até ser lançada.'
        };
    }

    function calcularRelatorioAnual({ periodos = [], alunos = [] } = {}) {
        const porPeriodo = new Map();
        PERIODOS.forEach(periodo => {
            const origem = periodos.find(item => normalizarPeriodo(item?.periodo) === periodo) || {};
            porPeriodo.set(periodo, calcularRelatorioBimestral({
                periodo,
                avaliacoes: origem.avaliacoes || [],
                notas: origem.notas || [],
                alunos
            }));
        });
        const todosAlunos = ordenarAlunos(
            alunos,
            periodos.flatMap(item => Array.isArray(item?.notas) ? item.notas : [])
        );
        const linhas = todosAlunos.map(aluno => {
            const resultados = PERIODOS.map(periodo => {
                const linha = porPeriodo.get(periodo).linhas.find(item => item.alunoId === aluno.id);
                return {
                    periodo,
                    media: linha?.media ?? null,
                    completa: Boolean(linha?.completo && Number.isFinite(linha.mediaOficial)),
                    pendencias: linha?.pendencias ?? 0
                };
            });
            const completas = resultados.filter(item => item.completa).map(item => item.media);
            const completo = completas.length === PERIODOS.length;
            const mediaAnual = completo
                ? arredondar(completas.reduce((total, valor) => total + valor, 0) / PERIODOS.length)
                : null;
            const mediaParcial = completas.length
                ? arredondar(completas.reduce((total, valor) => total + valor, 0) / completas.length)
                : null;
            return {
                alunoId: aluno.id,
                matricula: texto(aluno.matricula),
                nome: texto(aluno.nome),
                periodos: resultados,
                mediaAnual,
                mediaParcial,
                completo,
                memoria: completo
                    ? `(${completas.join(' + ')}) / 4 = ${mediaAnual}`
                    : `${PERIODOS.length - completas.length} período(s) ausente(s) ou incompleto(s)`
            };
        });
        return {
            schemaVersion: 1,
            tipo: 'ANUAL',
            periodos: [...PERIODOS],
            linhas,
            completo: linhas.length > 0 && linhas.every(item => item.completo),
            aviso: 'A média anual somente é apresentada quando os quatro períodos estão completos. Resultado local, sem escrita no SIAEP.'
        };
    }

    // App (2026-12-07, pedido do usuário): regra oficial da SEDUC-MA para etapas finais.
    // - Média anual >= 6,0: aprovado direto.
    // - Média anual < 6,0: habilita Avaliação final (substitui a média anual; >= 6,0 aprova).
    // - Se ainda não aprovado após Média anual e Avaliação final: habilita Conselho de classe,
    //   que define a Nota Final (>= 6,0 aprova; < 6,0 reprova).
    function calcularEtapasFinaisAluno({
        mediaAnual = null,
        avaliacaoFinal = null,
        conselhoClasse = null,
        notaMinima = NOTA_MINIMA_APROVACAO
    } = {}) {
        const afParsed = parseNotaValor(avaliacaoFinal);
        const ccParsed = parseNotaValor(conselhoClasse);
        const af = afParsed.valida ? afParsed.numero : null;
        const cc = ccParsed.valida ? ccParsed.numero : null;
        const media = Number.isFinite(mediaAnual) ? arredondar(mediaAnual) : null;

        if (media === null) {
            return {
                mediaAnual: null,
                avaliacaoFinal: af,
                conselhoClasse: cc,
                notaFinal: null,
                etapa: 'BIMESTRES',
                situacao: SITUACOES_FINAIS.EM_ANDAMENTO.codigo,
                situacaoRotulo: SITUACOES_FINAIS.EM_ANDAMENTO.rotulo,
                situacaoNivel: SITUACOES_FINAIS.EM_ANDAMENTO.nivel,
                elegivelAvaliacaoFinal: false,
                elegivelConselhoClasse: false,
                avaliacaoFinalInvalida: !afParsed.valida,
                conselhoClasseInvalido: !ccParsed.valida,
                memoria: 'Aguardando notas dos 4 bimestres'
            };
        }

        if (media >= notaMinima) {
            return {
                mediaAnual: media,
                avaliacaoFinal: af,
                conselhoClasse: cc,
                notaFinal: media,
                etapa: 'MEDIA_ANUAL',
                situacao: SITUACOES_FINAIS.APROVADO.codigo,
                situacaoRotulo: SITUACOES_FINAIS.APROVADO.rotulo,
                situacaoNivel: SITUACOES_FINAIS.APROVADO.nivel,
                elegivelAvaliacaoFinal: false,
                elegivelConselhoClasse: false,
                avaliacaoFinalInvalida: !afParsed.valida,
                conselhoClasseInvalido: !ccParsed.valida,
                memoria: `Aprovado pela média anual (${formatarNota(media)} ≥ ${formatarNota(notaMinima)})`
            };
        }

        if (af !== null && af >= notaMinima) {
            const notaFinal = arredondar(af);
            return {
                mediaAnual: media,
                avaliacaoFinal: notaFinal,
                conselhoClasse: cc,
                notaFinal,
                etapa: 'AVALIACAO_FINAL',
                situacao: SITUACOES_FINAIS.APROVADO_AF.codigo,
                situacaoRotulo: SITUACOES_FINAIS.APROVADO_AF.rotulo,
                situacaoNivel: SITUACOES_FINAIS.APROVADO_AF.nivel,
                elegivelAvaliacaoFinal: true,
                elegivelConselhoClasse: false,
                avaliacaoFinalInvalida: !afParsed.valida,
                conselhoClasseInvalido: !ccParsed.valida,
                memoria: `Avaliação final (${formatarNota(notaFinal)}) substituiu a média anual (${formatarNota(media)})`
            };
        }

        if (cc !== null) {
            const notaFinal = arredondar(cc);
            const sit = notaFinal >= notaMinima ? SITUACOES_FINAIS.APROVADO_CC : SITUACOES_FINAIS.REPROVADO;
            return {
                mediaAnual: media,
                avaliacaoFinal: af,
                conselhoClasse: notaFinal,
                notaFinal,
                etapa: 'CONSELHO_CLASSE',
                situacao: sit.codigo,
                situacaoRotulo: sit.rotulo,
                situacaoNivel: sit.nivel,
                elegivelAvaliacaoFinal: true,
                elegivelConselhoClasse: true,
                avaliacaoFinalInvalida: !afParsed.valida,
                conselhoClasseInvalido: !ccParsed.valida,
                memoria: `Nota final definida pelo Conselho de classe (${formatarNota(notaFinal)})`
            };
        }

        if (af !== null) {
            const notaAf = arredondar(af);
            return {
                mediaAnual: media,
                avaliacaoFinal: notaAf,
                conselhoClasse: null,
                notaFinal: notaAf,
                etapa: 'AVALIACAO_FINAL',
                situacao: SITUACOES_FINAIS.CONSELHO_CLASSE.codigo,
                situacaoRotulo: SITUACOES_FINAIS.CONSELHO_CLASSE.rotulo,
                situacaoNivel: SITUACOES_FINAIS.CONSELHO_CLASSE.nivel,
                elegivelAvaliacaoFinal: true,
                elegivelConselhoClasse: true,
                avaliacaoFinalInvalida: !afParsed.valida,
                conselhoClasseInvalido: !ccParsed.valida,
                memoria: `Avaliação final (${formatarNota(notaAf)}) abaixo de ${formatarNota(notaMinima)} — encaminhado ao Conselho de classe`
            };
        }

        return {
            mediaAnual: media,
            avaliacaoFinal: null,
            conselhoClasse: null,
            notaFinal: media,
            etapa: 'MEDIA_ANUAL',
            situacao: SITUACOES_FINAIS.AVALIACAO_FINAL.codigo,
            situacaoRotulo: SITUACOES_FINAIS.AVALIACAO_FINAL.rotulo,
            situacaoNivel: SITUACOES_FINAIS.AVALIACAO_FINAL.nivel,
            elegivelAvaliacaoFinal: true,
            elegivelConselhoClasse: true,
            avaliacaoFinalInvalida: !afParsed.valida,
            conselhoClasseInvalido: !ccParsed.valida,
            memoria: `Média anual (${formatarNota(media)}) abaixo de ${formatarNota(notaMinima)} — encaminhado à Avaliação final`
        };
    }

    function extrairMediasDeFilaNotas(fila, { turmaRotulo = '' } = {}) {
        const mapa = new Map();
        if (!fila || String(fila.tipo || '').toUpperCase() !== 'NOTAS') return mapa;
        const turmasFila = Array.isArray(fila.turmas) ? fila.turmas : [];
        let indiceBloco = 0;
        if (turmaRotulo && turmasFila.length > 1) {
            const alvo = assinatura(turmaRotulo);
            const encontrado = turmasFila.findIndex(item => assinatura(item) === alvo);
            if (encontrado >= 0) indiceBloco = encontrado;
        }
        const matrizBruta = String(fila.matrizTexto || '').replace(/\r\n?/g, '\n');
        const blocos = matrizBruta
            .split(/\n\s*[#*]\s*\n/)
            .map(item => item.trim());
        const blocoTexto = blocos[indiceBloco] || blocos[0] || '';
        if (!blocoTexto) return mapa;
        const linhas = blocoTexto.split('\n').map(item => item.replace(/\r/g, '')).filter(item => texto(item));
        if (!linhas.length) return mapa;
        const linhasCols = linhas.map(linha => {
            const partes = linha.split('\t');
            return { matricula: texto(partes[0]), valores: partes.slice(1).map(v => texto(v)) };
        }).filter(item => item.matricula);
        const maiorCols = linhasCols.reduce((maior, item) => Math.max(maior, item.valores.length), 0);
        const totalAvaliacoes = Math.max(1, Math.ceil(maiorCols / 2));
        const filaNome = texto(fila.nome) || 'Fila de Notas';
        const filaId = texto(fila.id);
        linhasCols.forEach(item => {
            const calculo = calcularMediaBimestralValores(item.valores, totalAvaliacoes);
            if (calculo.media !== null) {
                mapa.set(item.matricula, {
                    media: calculo.media,
                    completo: calculo.completo,
                    pendencias: calculo.pendencias,
                    memoria: calculo.memoria,
                    totalAvaliacoes: calculo.totalAvaliacoes,
                    filaId,
                    filaNome
                });
            }
        });
        return mapa;
    }

    function ordenarAlunosComBoletim(alunos = [], notas = [], boletins = []) {
        const base = ordenarAlunos(alunos, notas);
        const mapa = new Map(base.map(item => [item.id, { ...item }]));
        const porMatricula = new Map(base.filter(item => item.matricula).map(item => [texto(item.matricula), item.id]));
        (Array.isArray(boletins) ? boletins : []).forEach(bol => {
            const mat = texto(bol?.matricula);
            const idExistente = (bol?.alunoId && mapa.has(bol.alunoId) ? bol.alunoId : '') || (mat ? porMatricula.get(mat) : '');
            if (idExistente) {
                const atual = mapa.get(idExistente);
                if (!atual.situacao && bol.situacaoAluno) atual.situacao = bol.situacaoAluno;
                if (!atual.ordem && bol.ordem) atual.ordem = bol.ordem;
                return;
            }
            const id = texto(bol?.alunoId) || (mat ? `matricula|${mat}` : '');
            if (!id) return;
            mapa.set(id, {
                id,
                matricula: mat,
                nome: texto(bol?.nome),
                ordem: texto(bol?.ordem),
                situacao: texto(bol?.situacaoAluno)
            });
            if (mat) porMatricula.set(mat, id);
        });
        return [...mapa.values()].sort((a, b) =>
            (Number(a.ordem) || 99999) - (Number(b.ordem) || 99999)
            || texto(a.nome).localeCompare(texto(b.nome), 'pt-BR')
        );
    }

    function calcularPreviewNotaFinal({
        periodos = [],
        boletins = [],
        etapasFinais = [],
        filasNotasPorPeriodo = {},
        turmaRotulo = '',
        alunos = [],
        usarMediasRegistradas = true,
        usarFilaNotasEmAberto = true
    } = {}) {
        const porPeriodo = new Map();
        const mapasFilas = new Map();
        PERIODOS.forEach(periodo => {
            const origem = (Array.isArray(periodos) ? periodos : []).find(item => normalizarPeriodo(item?.periodo) === periodo) || {};
            porPeriodo.set(periodo, calcularRelatorioBimestral({
                periodo,
                avaliacoes: origem.avaliacoes || [],
                notas: origem.notas || [],
                alunos
            }));
            const filaPeriodo = usarFilaNotasEmAberto ? filasNotasPorPeriodo?.[periodo] : null;
            mapasFilas.set(periodo, filaPeriodo ? extrairMediasDeFilaNotas(filaPeriodo, { turmaRotulo }) : new Map());
        });

        const listaBoletins = Array.isArray(boletins) ? boletins : [];
        const boletimPorAlunoId = new Map();
        const boletimPorMatricula = new Map();
        let ultimaImportacaoEm = '';
        listaBoletins.forEach(item => {
            if (item?.alunoId) boletimPorAlunoId.set(item.alunoId, item);
            const mat = texto(item?.matricula);
            if (mat) boletimPorMatricula.set(mat, item);
            const dataRef = texto(item?.coletadoEm || item?.atualizadoEm);
            if (dataRef && (!ultimaImportacaoEm || dataRef > ultimaImportacaoEm)) ultimaImportacaoEm = dataRef;
        });

        const etapaPorAlunoId = new Map();
        const etapaPorMatricula = new Map();
        (Array.isArray(etapasFinais) ? etapasFinais : []).forEach(item => {
            if (item?.alunoId) etapaPorAlunoId.set(item.alunoId, item);
            const mat = texto(item?.matricula);
            if (mat) etapaPorMatricula.set(mat, item);
        });

        const todosAlunos = ordenarAlunosComBoletim(
            alunos,
            (Array.isArray(periodos) ? periodos : []).flatMap(item => Array.isArray(item?.notas) ? item.notas : []),
            listaBoletins
        );

        const contagemOrigensPorPeriodo = Object.fromEntries(
            PERIODOS.map(p => [p, { REGISTRADA: 0, DIARIO_LOCAL: 0, FILA_NOTAS: 0, AUSENTE: 0 }])
        );

        const resumo = {
            total: todosAlunos.length,
            aprovados: 0,
            avaliacaoFinal: 0,
            aprovadosAf: 0,
            conselhoClasse: 0,
            aprovadosCc: 0,
            reprovados: 0,
            emAndamento: 0,
            comBimestreAberto: 0
        };

        const linhas = todosAlunos.map(aluno => {
            const mat = texto(aluno.matricula);
            const boletim = boletimPorAlunoId.get(aluno.id) || (mat ? boletimPorMatricula.get(mat) : null) || null;
            const etapaLocal = etapaPorAlunoId.get(aluno.id) || (mat ? etapaPorMatricula.get(mat) : null) || null;

            const resultados = PERIODOS.map(periodo => {
                const mediaReg = usarMediasRegistradas ? boletim?.mediasPeriodos?.[periodo] : null;
                if (Number.isFinite(mediaReg)) {
                    contagemOrigensPorPeriodo[periodo].REGISTRADA += 1;
                    return {
                        periodo,
                        media: arredondar(mediaReg),
                        origem: 'REGISTRADA',
                        fechada: true,
                        completa: true,
                        pendencias: 0,
                        filaNome: ''
                    };
                }
                const linhaBim = porPeriodo.get(periodo).linhas.find(item => item.alunoId === aluno.id || (mat && item.matricula === mat));
                if (linhaBim && Number.isFinite(linhaBim.media)) {
                    contagemOrigensPorPeriodo[periodo].DIARIO_LOCAL += 1;
                    return {
                        periodo,
                        media: linhaBim.media,
                        origem: 'DIARIO_LOCAL',
                        fechada: false,
                        completa: Boolean(linhaBim.completo),
                        pendencias: linhaBim.pendencias || 0,
                        filaNome: ''
                    };
                }
                const calcFila = mat ? mapasFilas.get(periodo).get(mat) : null;
                if (calcFila && Number.isFinite(calcFila.media)) {
                    contagemOrigensPorPeriodo[periodo].FILA_NOTAS += 1;
                    return {
                        periodo,
                        media: calcFila.media,
                        origem: 'FILA_NOTAS',
                        fechada: false,
                        completa: Boolean(calcFila.completo),
                        pendencias: calcFila.pendencias || 0,
                        filaNome: calcFila.filaNome || ''
                    };
                }
                contagemOrigensPorPeriodo[periodo].AUSENTE += 1;
                return {
                    periodo,
                    media: null,
                    origem: 'AUSENTE',
                    fechada: false,
                    completa: false,
                    pendencias: 0,
                    filaNome: ''
                };
            });

            const disponiveis = resultados.filter(item => Number.isFinite(item.media)).map(item => item.media);
            const todosComNota = disponiveis.length === PERIODOS.length;
            const somaDisponiveis = disponiveis.reduce((total, valor) => total + valor, 0);
            const mediaAnual = todosComNota ? arredondar(somaDisponiveis / PERIODOS.length) : null;
            const mediaParcial = disponiveis.length ? arredondar(somaDisponiveis / disponiveis.length) : null;
            const possuiBimestreAberto = resultados.some(item => Number.isFinite(item.media) && !item.fechada);
            const possuiBimestreParcial = resultados.some(item => Number.isFinite(item.media) && !item.completa);
            const pontosNecessarios = !todosComNota ? arredondar(Math.max(0, (NOTA_MINIMA_APROVACAO * PERIODOS.length) - somaDisponiveis)) : 0;

            const temLocalAf = etapaLocal && Object.prototype.hasOwnProperty.call(etapaLocal, 'avaliacaoFinal');
            const avaliacaoFinalValor = temLocalAf
                ? etapaLocal.avaliacaoFinal
                : (usarMediasRegistradas && Number.isFinite(boletim?.recuperacaoFinal) ? boletim.recuperacaoFinal : null);
            const origemAvaliacaoFinal = temLocalAf && etapaLocal.avaliacaoFinal !== null && etapaLocal.avaliacaoFinal !== ''
                ? 'LOCAL'
                : (usarMediasRegistradas && Number.isFinite(boletim?.recuperacaoFinal) && !temLocalAf ? 'SIAEP' : '');

            const temLocalCc = etapaLocal && Object.prototype.hasOwnProperty.call(etapaLocal, 'conselhoClasse');
            const conselhoClasseValor = temLocalCc
                ? etapaLocal.conselhoClasse
                : (usarMediasRegistradas && Number.isFinite(boletim?.conselhoClasse) ? boletim.conselhoClasse : null);
            const origemConselhoClasse = temLocalCc && etapaLocal.conselhoClasse !== null && etapaLocal.conselhoClasse !== ''
                ? 'LOCAL'
                : (usarMediasRegistradas && Number.isFinite(boletim?.conselhoClasse) && !temLocalCc ? 'SIAEP' : '');

            const calculoFinal = calcularEtapasFinaisAluno({
                mediaAnual,
                avaliacaoFinal: avaliacaoFinalValor,
                conselhoClasse: conselhoClasseValor
            });

            if (possuiBimestreAberto) resumo.comBimestreAberto += 1;
            if (calculoFinal.situacao === 'APROVADO') resumo.aprovados += 1;
            else if (calculoFinal.situacao === 'AVALIACAO_FINAL') resumo.avaliacaoFinal += 1;
            else if (calculoFinal.situacao === 'APROVADO_AF') resumo.aprovadosAf += 1;
            else if (calculoFinal.situacao === 'CONSELHO_CLASSE') resumo.conselhoClasse += 1;
            else if (calculoFinal.situacao === 'APROVADO_CC') resumo.aprovadosCc += 1;
            else if (calculoFinal.situacao === 'REPROVADO') resumo.reprovados += 1;
            else resumo.emAndamento += 1;

            const memoriaBimestres = todosComNota
                ? `(${disponiveis.map(formatarNota).join(' + ')}) / 4 = ${formatarNota(mediaAnual)}${possuiBimestreAberto ? ' (inclui bimestre em aberto)' : ''}`
                : `${PERIODOS.length - disponiveis.length} período(s) sem notas lançadas`;

            return {
                alunoId: aluno.id,
                matricula: mat,
                nome: texto(aluno.nome),
                ordem: texto(aluno.ordem),
                situacaoAluno: texto(boletim?.situacaoAluno || aluno.situacao || aluno.situacaoMatricula),
                situacaoDisciplinaSiaep: texto(boletim?.situacaoDisciplina),
                mediaRegistradaSiaep: boletim?.mediaRegistrada ?? null,
                notaFinalRegistradaSiaep: boletim?.notaFinalRegistrada ?? null,
                periodos: resultados,
                periodosComNota: disponiveis.length,
                mediaAnual,
                mediaParcial,
                pontosNecessarios,
                possuiBimestreAberto,
                possuiBimestreParcial,
                avaliacaoFinal: calculoFinal.avaliacaoFinal,
                origemAvaliacaoFinal,
                conselhoClasse: calculoFinal.conselhoClasse,
                origemConselhoClasse,
                notaFinal: calculoFinal.notaFinal,
                etapa: calculoFinal.etapa,
                situacao: calculoFinal.situacao,
                situacaoRotulo: calculoFinal.situacaoRotulo,
                situacaoNivel: calculoFinal.situacaoNivel,
                elegivelAvaliacaoFinal: calculoFinal.elegivelAvaliacaoFinal,
                elegivelConselhoClasse: calculoFinal.elegivelConselhoClasse,
                memoria: `${memoriaBimestres} • ${calculoFinal.memoria}`
            };
        });

        const origensPorPeriodo = Object.fromEntries(PERIODOS.map(p => {
            const c = contagemOrigensPorPeriodo[p];
            let predominante = 'AUSENTE';
            if (c.REGISTRADA > 0) predominante = 'REGISTRADA';
            else if (c.DIARIO_LOCAL > 0) predominante = 'DIARIO_LOCAL';
            else if (c.FILA_NOTAS > 0) predominante = 'FILA_NOTAS';
            return [p, { ...c, predominante }];
        }));

        return {
            schemaVersion: 1,
            tipo: 'NOTA_FINAL_PREVIEW',
            periodos: [...PERIODOS],
            linhas,
            resumo,
            possuiMediasRegistradas: listaBoletins.length > 0,
            usarMediasRegistradas: Boolean(usarMediasRegistradas),
            usarFilaNotasEmAberto: Boolean(usarFilaNotasEmAberto),
            ultimaImportacaoEm,
            origensPorPeriodo,
            aviso: 'Preview local da Nota Final (média dos bimestres fechados + bimestre em aberto com notas lançadas). Avaliação final substitui a média anual (mín. 6,0) e Conselho de classe define a nota final. Nenhuma alteração é enviada ao SIAEP.'
        };
    }

    global.SiaepAcademicReportModel = Object.freeze({
        PERIODOS,
        NOTA_MINIMA_RECUPERACAO,
        NOTA_MINIMA_APROVACAO,
        SITUACOES_FINAIS,
        assinatura,
        canonizar,
        normalizarPeriodo,
        formatarNota,
        parseNotaValor,
        podeRegistrarRecuperacao,
        calcularMediaBimestralPares,
        calcularMediaBimestralValores,
        calcularRelatorioBimestral,
        calcularRelatorioAnual,
        calcularEtapasFinaisAluno,
        extrairMediasDeFilaNotas,
        calcularPreviewNotaFinal
    });
})(globalThis);
