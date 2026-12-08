// Controladores da Fase 3 do PraxisBot Tablet:
// - Avaliações (1 a 5 instrumentos, intervalo, tentarNovamente, múltiplas turmas)
// - Notas (grade tátil com teclado numérico 0..10, referência do Diário local, tentarNovamente)
// - Gerador de aulas por IA (Gemini 2.5 Flash — chave guardada apenas neste tablet)
// - Consulta completa do Diário local offline (Aulas, Estudantes, Boletim bimestral e anual)
(function (global) {
    'use strict';

    const CHAVE_IA_LOCAL = 'ia_token_local';
    const MODELO_IA_LOCAL = 'ia_modelo_local';
    const MODELOS_IA_LOCAL = 'ia_modelos_lista_local';
    const CHAVE_ETAPAS_FINAIS_LOCAL = 'etapas_finais_local';

    function iniciarFase3({
        $,
        el,
        db,
        sync,
        domain,
        gemini,
        queueModel,
        catModel,
        reportModel,
        state,
        diarioBase,
        blocoAulas,
        blocoAvalNotas,
        recarregarDoBanco,
        renderizarTudo,
        trocarAba,
        mostrarToast
    }) {
        const agora = domain.hojeIso();

        const f3 = {
            subabaAval: 'avaliacoes',
            avaliacoes: {
                filaId: '',
                disciplina: '',
                periodo: '1º PERIODO',
                dataInicial: agora,
                intervaloAulas: 2,
                nome: '',
                feriados: '',
                turmasSelecionadas: [],
                tiposAvaliacao: ['PROVA OBJETIVA'],
                tentarNovamente: true,
                substituir: false
            },
            notas: {
                filaId: '',
                turmaId: '',
                turmaRotuloOriginal: '',
                disciplina: '',
                periodo: '1º PERIODO',
                nome: '',
                tentarNovamente: true,
                colAtiva: 0,
                totalColunas: 2,
                linhas: []
            },
            ia: {
                token: '',
                modelo: global.SiaepAiModelsModel?.MODELO_PADRAO || 'gemini-2.5-flash',
                modelos: global.SiaepAiModelsModel?.mesclarCatalogo() || [],
                modo: 'qtd',
                carregando: false,
                testando: false,
                resultado: null
            },
            diario: {
                turmaId: '',
                disciplina: '',
                periodo: '1º PERIODO',
                periodoBimestral: '4º PERIODO',
                subaba: 'aulas',
                busca: '',
                usarMediasRegistradas: true,
                usarFilaNotasEmAberto: true,
                etapasLocais: {}
            }
        };

        const aiModels = global.SiaepAiModelsModel || null;

        function preencherSeletoresModeloIa() {
            const atual = aiModels ? aiModels.normalizarModelo(f3.ia.modelo) : (f3.ia.modelo || 'gemini-2.5-flash');
            const lista = aiModels
                ? aiModels.mesclarCatalogo(f3.ia.modelos, atual)
                : [{ id: atual, nome: 'Gemini 2.5 Flash', descricao: '' }];
            ['cfg-ia-model', 'ia-modelo'].forEach(id => {
                const select = $(id);
                if (!select) return;
                select.replaceChildren();
                lista.forEach(item => {
                    select.append(el('option', {
                        value: item.id,
                        text: aiModels ? aiModels.rotuloModelo(item) : item.nome
                    }));
                });
                select.value = atual;
            });
        }

        async function carregarChaveIa() {
            f3.ia.token = String((await db.lerKv(CHAVE_IA_LOCAL, '')) || '');
            const modeloSalvo = await db.lerKv(MODELO_IA_LOCAL, '');
            f3.ia.modelo = aiModels ? aiModels.normalizarModelo(modeloSalvo) : (modeloSalvo || 'gemini-2.5-flash');
            const listaSalva = await db.lerKv(MODELOS_IA_LOCAL, null);
            f3.ia.modelos = aiModels ? aiModels.mesclarCatalogo(listaSalva, f3.ia.modelo) : [];
            const etapasSalvas = await db.lerKv(CHAVE_ETAPAS_FINAIS_LOCAL, {});
            f3.diario.etapasLocais = etapasSalvas && typeof etapasSalvas === 'object' ? etapasSalvas : {};
            atualizarUiChaveIa();
        }

        function atualizarUiChaveIa(mensagemPersonalizada = '') {
            const tem = Boolean(f3.ia.token);
            const status = $('cfg-ia-status');
            if (status) {
                status.textContent = mensagemPersonalizada || (tem
                    ? `Chave Gemini salva neste tablet (modelo: ${f3.ia.modelo}). Nunca sai para a nuvem.`
                    : 'Nenhuma chave salva neste tablet.');
            }
            $('cfg-ia-remove')?.classList.toggle('is-hidden', !tem);
            $('cfg-ia-refresh-models')?.classList.toggle('is-hidden', !tem);
            $('aulas-ia-no-key')?.classList.toggle('is-hidden', tem);
            preencherSeletoresModeloIa();
        }

        function sincronizarPadroesComDiario() {
            const dbBase = diarioBase();
            const turmas = domain.obterTurmas(dbBase);
            if (!turmas.length) return;
            if (!f3.avaliacoes.disciplina) {
                const discs = domain.disciplinasDaTurma(dbBase, turmas[0].id, queueModel);
                f3.avaliacoes.disciplina = discs[0] || queueModel.DISCIPLINAS[0];
            }
            if (!f3.avaliacoes.feriados && dbBase.calendario?.length) {
                f3.avaliacoes.feriados = domain.feriadosTextoDoCalendario(dbBase.calendario);
            }
            if (!f3.notas.turmaId && !f3.notas.filaId) selecionarTurmaNotas(turmas[0].id);
            if (!f3.diario.turmaId) {
                f3.diario.turmaId = turmas[0].id;
                const discs = domain.disciplinasDaTurma(dbBase, turmas[0].id, queueModel);
                f3.diario.disciplina = discs[0] || '';
            }
        }

        // ---- 1. Sub-abas Avaliações / Notas ----
        function selecionarSubaba(subaba) {
            f3.subabaAval = subaba === 'notas' ? 'notas' : 'avaliacoes';
            $('subtab-btn-avaliacoes').classList.toggle('is-active', f3.subabaAval === 'avaliacoes');
            $('subtab-btn-notas').classList.toggle('is-active', f3.subabaAval === 'notas');
            $('panel-avaliacoes').classList.toggle('is-hidden', f3.subabaAval !== 'avaliacoes');
            $('panel-notas').classList.toggle('is-hidden', f3.subabaAval !== 'notas');
            if (f3.subabaAval === 'notas') renderizarNotas();
            else renderizarAvaliacoes();
        }
        $('subtab-btn-avaliacoes').addEventListener('click', () => selecionarSubaba('avaliacoes'));
        $('subtab-btn-notas').addEventListener('click', () => selecionarSubaba('notas'));

        // ---- 2. Avaliações ----
        function sugerirNomeAvaliacoes() {
            const codigos = f3.avaliacoes.turmasSelecionadas
                .map(r => (String(r).match(/\b\d{2}[A-Z0-9-]{2,}\b/i) || [r])[0])
                .slice(0, 2)
                .join('/');
            return `Avaliações ${codigos || 'Turma'} - ${f3.avaliacoes.periodo}`.slice(0, 100);
        }

        function montarFilaAvaliacoes() {
            const existente = state.filas.find(r => r.filaId === f3.avaliacoes.filaId)?.fila;
            const base = existente ? JSON.parse(JSON.stringify(existente)) : queueModel.criar('AVALIACOES');
            base.nome = f3.avaliacoes.nome.trim() || sugerirNomeAvaliacoes();
            base.tipo = 'AVALIACOES';
            base.turmas = [...f3.avaliacoes.turmasSelecionadas];
            base.configuracao.disciplina = f3.avaliacoes.disciplina;
            base.configuracao.periodo = f3.avaliacoes.periodo;
            base.configuracao.dataInicial = f3.avaliacoes.dataInicial;
            base.configuracao.intervaloAulas = Math.max(0, Number.parseInt(f3.avaliacoes.intervaloAulas, 10) || 0);
            base.configuracao.feriados = f3.avaliacoes.feriados;
            base.configuracao.tiposAvaliacao = [...f3.avaliacoes.tiposAvaliacao];
            base.configuracao.tentarNovamente = Boolean(f3.avaliacoes.tentarNovamente);
            base.configuracao.substituirRegistrados = Boolean(f3.avaliacoes.substituir);
            return base;
        }

        function abrirAvaliacoesParaEdicao(registro) {
            const fila = registro.fila;
            f3.avaliacoes = {
                filaId: fila.id,
                disciplina: fila.configuracao?.disciplina || '',
                periodo: fila.configuracao?.periodo || '1º PERIODO',
                dataInicial: fila.configuracao?.dataInicial || domain.hojeIso(),
                intervaloAulas: Number(fila.configuracao?.intervaloAulas) || 0,
                nome: fila.nome || '',
                feriados: fila.configuracao?.feriados || '',
                turmasSelecionadas: [...(fila.turmas || [])],
                tiposAvaliacao: [...(fila.configuracao?.tiposAvaliacao || [])],
                tentarNovamente: Boolean(fila.configuracao?.tentarNovamente),
                substituir: Boolean(fila.configuracao?.substituirRegistrados)
            };
            f3.subabaAval = 'avaliacoes';
            trocarAba('avaliacoes');
        }

        function renderizarAvaliacoes() {
            const dbBase = diarioBase();
            const turmas = domain.obterTurmas(dbBase);
            $('aval-heading').textContent = f3.avaliacoes.filaId ? 'Editando fila de Avaliações' : 'Nova fila de Avaliações';

            const todasDiscs = new Set(queueModel.DISCIPLINAS);
            for (const d of dbBase.disciplinas || []) if (d?.nome) todasDiscs.add(d.nome);
            if (f3.avaliacoes.disciplina) todasDiscs.add(f3.avaliacoes.disciplina);
            const selDisc = $('aval-disciplina');
            selDisc.replaceChildren();
            for (const d of [...todasDiscs].sort((a, b) => a.localeCompare(b, 'pt-BR'))) selDisc.append(el('option', { value: d, text: d }));
            selDisc.value = f3.avaliacoes.disciplina;

            $('aval-periodo').value = f3.avaliacoes.periodo;
            $('aval-data').value = f3.avaliacoes.dataInicial;
            if (document.activeElement !== $('aval-intervalo')) $('aval-intervalo').value = String(f3.avaliacoes.intervaloAulas);
            if (document.activeElement !== $('aval-nome')) $('aval-nome').value = f3.avaliacoes.nome;
            if (document.activeElement !== $('aval-feriados')) $('aval-feriados').value = f3.avaliacoes.feriados;
            $('aval-tentar-novamente').checked = Boolean(f3.avaliacoes.tentarNovamente);
            $('aval-substituir').checked = Boolean(f3.avaliacoes.substituir);

            const boxTurmas = $('aval-turmas-chips');
            boxTurmas.replaceChildren();
            if (!turmas.length) {
                boxTurmas.append(el('span', { class: 'muted-text', text: 'Sincronize o Diário no computador para escolher turmas.' }));
            } else {
                for (const t of turmas) {
                    const sel = f3.avaliacoes.turmasSelecionadas.includes(t.rotulo);
                    boxTurmas.append(el('button', {
                        type: 'button',
                        class: `turma-chip ${sel ? 'is-selected' : ''}`,
                        text: catModel.criarRotuloCompacto(t),
                        onclick: () => {
                            if (sel) f3.avaliacoes.turmasSelecionadas = f3.avaliacoes.turmasSelecionadas.filter(r => r !== t.rotulo);
                            else f3.avaliacoes.turmasSelecionadas.push(t.rotulo);
                            renderizarAvaliacoes();
                        }
                    }));
                }
            }

            const boxTipos = $('aval-tipos-chips');
            boxTipos.replaceChildren();
            for (const tipo of queueModel.TIPOS_AVALIACAO) {
                const pos = f3.avaliacoes.tiposAvaliacao.indexOf(tipo);
                const sel = pos >= 0;
                boxTipos.append(el('button', {
                    type: 'button',
                    class: `turma-chip ${sel ? 'is-selected' : ''}`,
                    text: sel ? `${pos + 1}º · ${tipo}` : tipo,
                    onclick: () => {
                        if (sel) {
                            f3.avaliacoes.tiposAvaliacao.splice(pos, 1);
                        } else {
                            if (f3.avaliacoes.tiposAvaliacao.length >= 5) {
                                mostrarToast('Uma fila aceita no máximo 5 instrumentos avaliativos.', true);
                                return;
                            }
                            f3.avaliacoes.tiposAvaliacao.push(tipo);
                        }
                        renderizarAvaliacoes();
                    }
                }));
            }

            const erros = queueModel.validar(montarFilaAvaliacoes());
            const val = $('aval-validation');
            val.textContent = erros.length
                ? erros[0].mensagem
                : `${f3.avaliacoes.tiposAvaliacao.length} avaliação(ões) para ${f3.avaliacoes.turmasSelecionadas.length} turma(s).`;
            val.className = `validation-hint ${erros.length ? 'is-error' : 'is-ok'}`;
            $('aval-save-run').disabled = erros.length > 0;
        }

        $('aval-disciplina').addEventListener('change', ev => { f3.avaliacoes.disciplina = ev.target.value; renderizarAvaliacoes(); });
        $('aval-periodo').addEventListener('change', ev => { f3.avaliacoes.periodo = ev.target.value; renderizarAvaliacoes(); });
        $('aval-data').addEventListener('change', ev => { f3.avaliacoes.dataInicial = ev.target.value; renderizarAvaliacoes(); });
        $('aval-intervalo').addEventListener('input', ev => { f3.avaliacoes.intervaloAulas = Number.parseInt(ev.target.value, 10) || 0; renderizarAvaliacoes(); });
        $('aval-nome').addEventListener('input', ev => { f3.avaliacoes.nome = ev.target.value; renderizarAvaliacoes(); });
        $('aval-feriados').addEventListener('input', ev => { f3.avaliacoes.feriados = ev.target.value; });
        $('aval-tentar-novamente').addEventListener('change', ev => { f3.avaliacoes.tentarNovamente = ev.target.checked; });
        $('aval-substituir').addEventListener('change', ev => { f3.avaliacoes.substituir = ev.target.checked; });
        $('aval-reset').addEventListener('click', () => {
            f3.avaliacoes.filaId = '';
            f3.avaliacoes.nome = '';
            f3.avaliacoes.turmasSelecionadas = [];
            f3.avaliacoes.tiposAvaliacao = ['PROVA OBJETIVA'];
            f3.avaliacoes.dataInicial = domain.hojeIso();
            renderizarAvaliacoes();
        });

        async function salvarAvaliacoes(executarNoPc) {
            const fila = montarFilaAvaliacoes();
            if (executarNoPc && !window.confirm(`Salvar a fila “${fila.nome}” e solicitar execução automática assim que o computador sincronizar?`)) return;
            const res = await sync.salvarFilaLocal(fila, { executarNoPc });
            if (!res.sucesso) return mostrarToast(res.erro || 'Revise os campos das avaliações.', true);
            f3.avaliacoes.filaId = res.fila.id;
            await recarregarDoBanco();
            renderizarTudo();
            mostrarToast(executarNoPc ? 'Avaliações salvas! O computador executará ao sincronizar.' : 'Fila de avaliações salva e marcada para sincronizar.');
        }
        $('aval-save').addEventListener('click', () => salvarAvaliacoes(false));
        $('aval-save-run').addEventListener('click', () => salvarAvaliacoes(true));

        // ---- 3. Notas ----
        function sugerirNomeNotas(turma, periodo) {
            const cod = turma?.numero || turma?.rotulo || 'Turma';
            return `Notas ${cod} - ${periodo}`.slice(0, 100);
        }

        function selecionarTurmaNotas(turmaId, disciplinaPreferida = '', periodoPreferido = '') {
            const dbBase = diarioBase();
            const turmas = domain.obterTurmas(dbBase);
            const turma = turmas.find(t => t.id === turmaId) || turmas[0] || null;
            f3.notas.turmaId = turma?.id || '';
            const discs = turma ? domain.disciplinasDaTurma(dbBase, turma.id, queueModel) : [...queueModel.DISCIPLINAS];
            f3.notas.disciplina = disciplinaPreferida && discs.includes(disciplinaPreferida) ? disciplinaPreferida : (disciplinaPreferida || discs[0] || '');
            if (periodoPreferido) f3.notas.periodo = periodoPreferido;
            const alunos = turma ? domain.alunosDaTurma(dbBase, turma.id, queueModel) : [];
            const lido = domain.lerMatrizNotas('', alunos, 2);
            f3.notas.totalColunas = lido.totalColunas;
            f3.notas.colAtiva = 0;
            f3.notas.linhas = lido.linhas;
            if (!f3.notas.filaId) f3.notas.nome = sugerirNomeNotas(turma, f3.notas.periodo);
        }

        function abrirNotasParaEdicao(registro) {
            const fila = registro.fila;
            const dbBase = diarioBase();
            const turmas = domain.obterTurmas(dbBase);
            const alvoRotulo = fila.turmas?.[0] || '';
            const turma = domain.encontrarTurmaPorRotulo(turmas, alvoRotulo);
            const alunos = turma ? domain.alunosDaTurma(dbBase, turma.id, queueModel) : [];
            const lido = domain.lerMatrizNotas(fila.matrizTexto, alunos, 2);
            f3.notas = {
                filaId: fila.id,
                turmaId: turma?.id || '',
                turmaRotuloOriginal: alvoRotulo,
                disciplina: fila.configuracao?.disciplina || '',
                periodo: fila.configuracao?.periodo || '1º PERIODO',
                nome: fila.nome || '',
                tentarNovamente: Boolean(fila.configuracao?.tentarNovamente),
                colAtiva: 0,
                totalColunas: lido.totalColunas,
                linhas: lido.linhas
            };
            f3.subabaAval = 'notas';
            trocarAba('avaliacoes');
        }

        function notasTemAlteracoesNaoSalvas() {
            if (!f3.notas.filaId) return false;
            const existente = state.filas.find(r => r.filaId === f3.notas.filaId)?.fila;
            if (!existente) return false;
            const atual = montarFilaNotas();
            return (
                String(atual.nome || '').trim() !== String(existente.nome || '').trim()
                || String(atual.configuracao?.disciplina || '') !== String(existente.configuracao?.disciplina || '')
                || String(atual.configuracao?.periodo || '') !== String(existente.configuracao?.periodo || '')
                || Boolean(atual.configuracao?.tentarNovamente) !== Boolean(existente.configuracao?.tentarNovamente)
                || String(atual.matrizTexto || '').trim() !== String(existente.matrizTexto || '').trim()
            );
        }

        function montarFilaNotas() {
            const dbBase = diarioBase();
            const turma = domain.obterTurmas(dbBase).find(t => t.id === f3.notas.turmaId);
            const existente = state.filas.find(r => r.filaId === f3.notas.filaId)?.fila;
            const base = existente ? JSON.parse(JSON.stringify(existente)) : queueModel.criar('NOTAS');
            base.nome = f3.notas.nome.trim() || sugerirNomeNotas(turma, f3.notas.periodo);
            base.tipo = 'NOTAS';
            base.turmas = turma ? [turma.rotulo] : (existente?.turmas || []);
            base.configuracao.disciplina = f3.notas.disciplina;
            base.configuracao.periodo = f3.notas.periodo;
            base.configuracao.tentarNovamente = Boolean(f3.notas.tentarNovamente);
            base.matrizTexto = domain.montarMatrizNotas(f3.notas.linhas);
            return base;
        }

        function totalAvaliacoesNotasTablet() {
            return Math.max(1, Math.floor((Number(f3.notas.totalColunas) || 2) / 2));
        }

        function atualizarContadoresEValidacaoNotas() {
            const totalAval = totalAvaliacoesNotasTablet();
            const resumo = domain.resumirAvaliacaoNotas(f3.notas.linhas, f3.notas.colAtiva, totalAval);
            $('notas-counters').replaceChildren(
                el('span', { class: 'badge badge-safe', text: `Preenchidas: ${resumo.preenchidas}/${resumo.total}` }),
                resumo.emRecuperacao > 0 ? el('span', { class: 'badge badge-warning', text: `Em rec. (< 6): ${resumo.emRecuperacao}` }) : null,
                resumo.recPreenchidas > 0 ? el('span', { class: 'badge badge-safe', text: `Rec. lançadas: ${resumo.recPreenchidas}` }) : null,
                el('span', { class: 'badge badge-info', text: resumo.mediaTurma !== null ? `Média bimestral: ${String(resumo.mediaTurma).replace('.', ',')}` : 'Média bimestral: —' }),
                resumo.invalidas > 0 ? el('span', { class: 'badge badge-danger', text: `${resumo.invalidas} inválida(s)` }) : null
            );
            const erros = queueModel.validar(montarFilaNotas());
            const val = $('notas-validation');
            val.textContent = erros.length ? erros[0].mensagem : 'Notas prontas para sincronizar ou executar no computador.';
            val.className = `validation-hint ${erros.length ? 'is-error' : 'is-ok'}`;
            $('notas-save-run').disabled = erros.length > 0;
        }

        function renderizarNotas() {
            const dbBase = diarioBase();
            const turmas = domain.obterTurmas(dbBase);
            const existente = f3.notas.filaId ? state.filas.find(r => r.filaId === f3.notas.filaId)?.fila : null;
            $('notas-heading').textContent = f3.notas.filaId
                ? `Editando: ${existente?.nome || f3.notas.nome || 'fila de Notas'}`
                : 'Nova fila de Notas';

            const selTurma = $('notas-turma');
            selTurma.replaceChildren();
            if (!turmas.length && !(f3.notas.filaId && f3.notas.turmaRotuloOriginal)) {
                selTurma.append(el('option', { value: '', text: 'Sincronize o Diário no PC primeiro' }));
            }
            if (f3.notas.filaId && !f3.notas.turmaId && f3.notas.turmaRotuloOriginal) {
                selTurma.append(el('option', { value: '', text: f3.notas.turmaRotuloOriginal }));
            }
            for (const t of turmas) selTurma.append(el('option', { value: t.id, text: catModel.criarRotuloCompacto(t) }));
            selTurma.value = f3.notas.turmaId;

            const discs = f3.notas.turmaId ? domain.disciplinasDaTurma(dbBase, f3.notas.turmaId, queueModel) : [...queueModel.DISCIPLINAS];
            if (f3.notas.disciplina && !discs.includes(f3.notas.disciplina)) discs.unshift(f3.notas.disciplina);
            const selDisc = $('notas-disciplina');
            selDisc.replaceChildren();
            for (const d of discs) selDisc.append(el('option', { value: d, text: d }));
            selDisc.value = f3.notas.disciplina;

            $('notas-periodo').value = f3.notas.periodo;
            if (document.activeElement !== $('notas-nome')) $('notas-nome').value = f3.notas.nome;
            $('notas-tentar-novamente').checked = Boolean(f3.notas.tentarNovamente);

            // Referência das avaliações sincronizadas no Diário para orientar as colunas.
            const avalsRef = domain.avaliacoesDaTurmaDisciplinaPeriodo(blocoAvalNotas(), f3.notas.turmaId, f3.notas.disciplina, f3.notas.periodo);
            const avalsPrincipais = avalsRef.filter(a => !String(a.tipo || '').toUpperCase().includes('RECUPERACAO'));
            const refBar = $('notas-ref-bar');
            if (avalsRef.length) {
                const nomes = avalsRef.map((a, idx) => `${idx + 1}: ${a.instrumento || a.descricao || a.tipo}${a.tipo?.toUpperCase().includes('RECUPERACAO') ? ' (RP)' : ''}`).join(' · ');
                refBar.textContent = `Avaliações no Diário (${f3.notas.periodo}): ${nomes}`;
                refBar.classList.remove('is-hidden');
            } else {
                refBar.textContent = 'Cada avaliação cria automaticamente sua recuperação paralela ao lado (liberada para nota inferior a 6,0).';
                refBar.classList.remove('is-hidden');
            }

            const totalAval = totalAvaliacoesNotasTablet();
            f3.notas.colAtiva = Math.max(0, Math.min(f3.notas.colAtiva, totalAval - 1));
            const colNotaAtiva = f3.notas.colAtiva * 2;
            const colRecAtiva = colNotaAtiva + 1;

            const tabs = $('notas-col-tabs');
            tabs.replaceChildren();
            for (let i = 0; i < totalAval; i++) {
                const ref = avalsPrincipais[i];
                const rotulo = ref ? `Av. ${i + 1} (${ref.instrumento || ref.descricao})` : `Avaliação ${i + 1}`;
                tabs.append(el('button', {
                    type: 'button',
                    class: `col-tab ${i === f3.notas.colAtiva ? 'is-active' : ''}`,
                    text: rotulo,
                    onclick: () => { f3.notas.colAtiva = i; renderizarNotas(); }
                }));
            }
            $('notas-del-col').classList.toggle('is-hidden', totalAval <= 1);

            const list = $('notas-list');
            const empty = $('notas-empty');
            list.replaceChildren();
            if (!f3.notas.linhas.length) {
                empty.textContent = 'Nenhum estudante carregado para esta turma. Sincronize o diretório de alunos no computador.';
                empty.classList.remove('is-hidden');
            } else {
                empty.classList.add('is-hidden');
                list.append(el('div', { class: 'notas-list-head' }, [
                    el('span', { class: 'notas-head-student', text: 'Estudante' }),
                    el('div', { class: 'notas-row-cols' }, [
                        el('span', { class: 'notas-head-col', text: `Nota ${f3.notas.colAtiva + 1}` }),
                        el('span', { class: 'notas-head-col is-rec', text: `Rec. ${f3.notas.colAtiva + 1}` }),
                        el('span', { class: 'notas-head-col is-avg', text: 'Média' })
                    ])
                ]));
                f3.notas.linhas.forEach((aluno, indice) => {
                    const notaAtual = aluno.colunas[colNotaAtiva] || '';
                    const recAtual = aluno.colunas[colRecAtiva] || '';
                    const inputNota = el('input', {
                        type: 'text',
                        inputmode: 'decimal',
                        class: 'grade-input',
                        value: notaAtual,
                        placeholder: '0,0',
                        'aria-label': `Nota ${f3.notas.colAtiva + 1} de ${aluno.nome}`
                    });
                    const inputRec = el('input', {
                        type: 'text',
                        inputmode: 'decimal',
                        class: 'grade-input is-rec',
                        value: recAtual,
                        placeholder: '—',
                        'aria-label': `Recuperação ${f3.notas.colAtiva + 1} de ${aluno.nome}`
                    });
                    const mediaPill = el('span', { class: 'grade-avg-pill' });

                    const sincronizarLinha = () => {
                        const valNota = String(aluno.colunas[colNotaAtiva] || '').trim();
                        const valRec = String(aluno.colunas[colRecAtiva] || '').trim();
                        const checkNota = domain.validarCelulaNota(valNota);
                        const checkRec = domain.validarCelulaNota(valRec);
                        const elegivel = domain.podeRegistrarRecuperacao(valNota);

                        inputNota.classList.toggle('is-invalid', !checkNota.valida);
                        if (elegivel) {
                            inputRec.disabled = false;
                            inputRec.placeholder = 'Rec.';
                            inputRec.classList.remove('is-rec-locked');
                            inputRec.classList.toggle('is-rec-eligible', !valRec);
                            inputRec.classList.toggle('is-invalid', !checkRec.valida);
                        } else if (!valRec) {
                            inputRec.disabled = true;
                            inputRec.placeholder = '—';
                            inputRec.classList.add('is-rec-locked');
                            inputRec.classList.remove('is-rec-eligible', 'is-invalid');
                        } else {
                            inputRec.disabled = false;
                            inputRec.placeholder = '—';
                            inputRec.classList.remove('is-rec-locked', 'is-rec-eligible');
                            inputRec.classList.add('is-invalid');
                        }

                        const calculo = domain.calcularMediaBimestralAluno(aluno.colunas, totalAval);
                        mediaPill.textContent = calculo.mediaTexto;
                        mediaPill.title = calculo.memoria || '';
                        mediaPill.classList.toggle('is-pass', calculo.media !== null && calculo.media >= domain.NOTA_MINIMA_RECUPERACAO);
                        mediaPill.classList.toggle('is-low', calculo.media !== null && calculo.media < domain.NOTA_MINIMA_RECUPERACAO);
                        mediaPill.classList.toggle('is-empty', calculo.media === null);
                    };

                    sincronizarLinha();

                    inputNota.addEventListener('input', ev => {
                        aluno.colunas[colNotaAtiva] = ev.target.value;
                        if (!domain.podeRegistrarRecuperacao(ev.target.value) && aluno.colunas[colRecAtiva]) {
                            aluno.colunas[colRecAtiva] = '';
                            inputRec.value = '';
                        }
                        sincronizarLinha();
                        atualizarContadoresEValidacaoNotas();
                    });
                    inputRec.addEventListener('input', ev => {
                        aluno.colunas[colRecAtiva] = ev.target.value;
                        sincronizarLinha();
                        atualizarContadoresEValidacaoNotas();
                    });

                    list.append(el('div', { class: 'student-row is-notas-row' }, [
                        el('span', { class: 'student-num', text: String(indice + 1) }),
                        el('div', { class: 'student-info', style: 'flex:1;' }, [
                            el('span', { class: 'student-name', text: aluno.nome }),
                            el('span', { class: 'student-mat', text: `Mat. ${aluno.matricula}` })
                        ]),
                        el('div', { class: 'notas-row-cols' }, [inputNota, inputRec, mediaPill])
                    ]));
                });
            }
            atualizarContadoresEValidacaoNotas();
        }

        $('notas-turma').addEventListener('change', ev => {
            const novaTurmaId = ev.target.value;
            const existente = f3.notas.filaId ? state.filas.find(r => r.filaId === f3.notas.filaId)?.fila : null;
            const decisao = domain.avaliarMudancaTurmaEditor({
                filaIdAtual: f3.notas.filaId,
                turmaIdAtual: f3.notas.turmaId,
                novaTurmaId,
                nomeAtual: existente?.nome || f3.notas.nome,
                alterado: notasTemAlteracoesNaoSalvas()
            });
            if (decisao.pedirConfirmacao && !window.confirm(decisao.mensagemConfirmacao)) {
                ev.target.value = f3.notas.turmaId;
                return;
            }
            if (decisao.desvincularFila) {
                f3.notas.filaId = '';
                f3.notas.turmaRotuloOriginal = '';
            }
            selecionarTurmaNotas(novaTurmaId);
            renderizarNotas();
            if (decisao.desvincularFila) {
                mostrarToast(`Nova fila iniciada para a turma selecionada. A fila “${decisao.filaPreservadaNome}” foi mantida intacta.`);
            }
        });
        $('notas-disciplina').addEventListener('change', ev => { f3.notas.disciplina = ev.target.value; renderizarNotas(); });
        $('notas-periodo').addEventListener('change', ev => {
            f3.notas.periodo = ev.target.value;
            if (!f3.notas.filaId) {
                const turma = domain.obterTurmas(diarioBase()).find(t => t.id === f3.notas.turmaId);
                f3.notas.nome = sugerirNomeNotas(turma, f3.notas.periodo);
            }
            renderizarNotas();
        });
        $('notas-nome').addEventListener('input', ev => { f3.notas.nome = ev.target.value; atualizarContadoresEValidacaoNotas(); });
        $('notas-tentar-novamente').addEventListener('change', ev => { f3.notas.tentarNovamente = ev.target.checked; });
        $('notas-add-col').addEventListener('click', () => {
            f3.notas.totalColunas = Math.max(2, Math.ceil((Number(f3.notas.totalColunas) || 2) / 2) * 2) + 2;
            f3.notas.linhas.forEach(a => {
                while (a.colunas.length < f3.notas.totalColunas) a.colunas.push('');
            });
            f3.notas.colAtiva = totalAvaliacoesNotasTablet() - 1;
            renderizarNotas();
        });
        $('notas-del-col').addEventListener('click', () => {
            const totalAval = totalAvaliacoesNotasTablet();
            if (totalAval <= 1) return;
            const idxAval = f3.notas.colAtiva;
            const colInicio = idxAval * 2;
            f3.notas.linhas.forEach(a => a.colunas.splice(colInicio, 2));
            f3.notas.totalColunas = Math.max(2, (totalAval - 1) * 2);
            f3.notas.colAtiva = Math.max(0, Math.min(idxAval, totalAvaliacoesNotasTablet() - 1));
            renderizarNotas();
        });
        $('notas-reset').addEventListener('click', () => {
            f3.notas.filaId = '';
            f3.notas.turmaRotuloOriginal = '';
            selecionarTurmaNotas(f3.notas.turmaId, f3.notas.disciplina, f3.notas.periodo);
            renderizarNotas();
        });

        async function salvarNotas(executarNoPc) {
            const fila = montarFilaNotas();
            if (executarNoPc && !window.confirm(`Salvar a fila “${fila.nome}” e solicitar execução automática assim que o computador sincronizar?`)) return;
            const res = await sync.salvarFilaLocal(fila, { executarNoPc });
            if (!res.sucesso) return mostrarToast(res.erro || 'Revise as notas informadas.', true);
            f3.notas.filaId = res.fila.id;
            f3.notas.turmaRotuloOriginal = res.fila.turmas?.[0] || '';
            await recarregarDoBanco();
            renderizarTudo();
            if (res.novaFilaPorTrocaDeTurma) {
                const orig = res.filaOriginalPreservada?.nome || 'anterior';
                mostrarToast(`Salva como nova fila para proteger “${orig}” (outra turma).`);
            } else {
                mostrarToast(executarNoPc ? 'Notas salvas! O computador executará ao sincronizar.' : 'Fila de notas salva e marcada para sincronizar.');
            }
        }
        $('notas-save').addEventListener('click', () => salvarNotas(false));
        $('notas-save-run').addEventListener('click', () => salvarNotas(true));

        // ---- 4. Gerador de aulas por IA (Gemini — na aba Aulas + chave em Ajustes) ----
        async function atualizarModelosComChave(chave) {
            if (!navigator.onLine || typeof gemini.listarModelos !== 'function') return null;
            const encontrados = await gemini.listarModelos({ token: chave });
            if (Array.isArray(encontrados) && encontrados.length) {
                f3.ia.modelos = encontrados;
                await db.gravarKv(MODELOS_IA_LOCAL, encontrados);
                if (!encontrados.some(item => item.id === f3.ia.modelo)) {
                    f3.ia.modelo = encontrados[0].id;
                    await db.gravarKv(MODELO_IA_LOCAL, f3.ia.modelo);
                }
            }
            return encontrados;
        }

        async function definirModeloIa(novoModelo) {
            f3.ia.modelo = aiModels ? aiModels.normalizarModelo(novoModelo) : (novoModelo || 'gemini-2.5-flash');
            await db.gravarKv(MODELO_IA_LOCAL, f3.ia.modelo);
            atualizarUiChaveIa();
        }

        $('cfg-ia-model')?.addEventListener('change', ev => definirModeloIa(ev.target.value));
        $('ia-modelo')?.addEventListener('change', ev => definirModeloIa(ev.target.value));
        $('aulas-ia-go-settings')?.addEventListener('click', () => trocarAba('ajustes'));

        $('cfg-ia-save').addEventListener('click', async () => {
            const digitada = String($('cfg-ia-token').value || '').trim();
            const chave = digitada || f3.ia.token;
            if (!chave) return mostrarToast('Digite sua chave da API Gemini.', true);
            const modeloEscolhido = $('cfg-ia-model')?.value || f3.ia.modelo;
            f3.ia.token = chave;
            f3.ia.modelo = aiModels ? aiModels.normalizarModelo(modeloEscolhido) : modeloEscolhido;
            await db.gravarKv(CHAVE_IA_LOCAL, chave);
            await db.gravarKv(MODELO_IA_LOCAL, f3.ia.modelo);
            $('cfg-ia-token').value = '';
            const botao = $('cfg-ia-save');
            if (botao) {
                botao.disabled = true;
                botao.textContent = 'Testando chave…';
            }
            try {
                if (navigator.onLine) {
                    const encontrados = await atualizarModelosComChave(chave);
                    const total = encontrados?.length || f3.ia.modelos.length;
                    atualizarUiChaveIa(`Chave válida! ${total} modelo(s) disponíveis neste tablet.`);
                    mostrarToast(`Chave Gemini salva e validada (${total} modelos disponíveis).`);
                } else {
                    atualizarUiChaveIa();
                    mostrarToast('Chave Gemini salva localmente (será testada quando houver internet).');
                }
            } catch (erro) {
                atualizarUiChaveIa(`Chave salva, mas o teste falhou: ${erro.message}`);
                mostrarToast(erro.message || 'Chave salva, mas falhou ao testar.', true);
            } finally {
                if (botao) {
                    botao.disabled = false;
                    botao.textContent = 'Salvar e testar chave';
                }
            }
        });
        $('cfg-ia-refresh-models')?.addEventListener('click', async () => {
            if (!f3.ia.token) return mostrarToast('Salve sua chave da API Gemini primeiro.', true);
            if (!navigator.onLine) return mostrarToast('Conectar à internet é necessário para consultar os modelos.', true);
            const botao = $('cfg-ia-refresh-models');
            botao.disabled = true;
            botao.textContent = 'Consultando…';
            try {
                const encontrados = await atualizarModelosComChave(f3.ia.token);
                const total = encontrados?.length || 0;
                atualizarUiChaveIa(`Lista atualizada: ${total} modelo(s) disponíveis.`);
                mostrarToast(`${total} modelo(s) Gemini carregado(s) da sua conta.`);
            } catch (erro) {
                mostrarToast(erro.message || 'Não foi possível consultar os modelos.', true);
            } finally {
                botao.disabled = false;
                botao.textContent = 'Atualizar modelos';
            }
        });
        $('cfg-ia-remove').addEventListener('click', async () => {
            if (!window.confirm('Remover a chave da API Gemini deste tablet?')) return;
            f3.ia.token = '';
            await db.removerKv(CHAVE_IA_LOCAL);
            atualizarUiChaveIa();
            mostrarToast('Chave Gemini removida deste tablet.');
        });

        $('aulas-ia-toggle').addEventListener('click', () => {
            const painel = $('aulas-ia-panel');
            painel.classList.toggle('is-hidden');
            atualizarUiChaveIa();
            if (!$('ia-data-inicio').value) $('ia-data-inicio').value = state.aulas.dataInicial || domain.hojeIso();
        });
        $('aulas-ia-close').addEventListener('click', () => $('aulas-ia-panel').classList.add('is-hidden'));

        $('ia-modo-qtd').addEventListener('click', () => {
            f3.ia.modo = 'qtd';
            $('ia-modo-qtd').classList.add('is-active');
            $('ia-modo-periodo').classList.remove('is-active');
            $('ia-campos-qtd').classList.remove('is-hidden');
            $('ia-campos-periodo').classList.add('is-hidden');
        });
        $('ia-modo-periodo').addEventListener('click', () => {
            f3.ia.modo = 'periodo';
            $('ia-modo-periodo').classList.add('is-active');
            $('ia-modo-qtd').classList.remove('is-active');
            $('ia-campos-periodo').classList.remove('is-hidden');
            $('ia-campos-qtd').classList.add('is-hidden');
        });

        function iaBloqueadaPorPromocao() {
            const st = state.contexto?.statusPc;
            if (!st || st.licencaStatus === 'ativo') return false;
            const promoModel = global.SiaepPromoFimDeAnoModel;
            if (st.licencaPromocaoFimDeAno) return true;
            return Boolean(promoModel && st.licencaStatus === 'teste' && promoModel.promocaoAtiva());
        }

        $('ia-gerar-btn').addEventListener('click', async () => {
            if (f3.ia.carregando) return;
            if (iaBloqueadaPorPromocao()) {
                const msg = global.SiaepPromoFimDeAnoModel?.MENSAGEM_IA_BLOQUEADA
                    || 'A geração de aulas por IA não está incluída na promoção de fim de ano (02/12 a 31/12/2026). Adquira sua licença anual para liberar a IA.';
                $('ia-status').textContent = msg;
                return mostrarToast(msg, true);
            }
            if (!navigator.onLine) return mostrarToast('A geração por IA exige conexão com a internet.', true);
            f3.ia.carregando = true;
            $('ia-gerar-btn').disabled = true;
            $('ia-status').textContent = 'Gerando cronograma de aulas com o Gemini…';
            $('ia-inserir-btn').classList.add('is-hidden');
            $('ia-preview').classList.add('is-hidden');
            try {
                const payload = {
                    token: f3.ia.token,
                    modelo: $('ia-modelo')?.value || f3.ia.modelo,
                    disciplina: state.aulas.disciplina,
                    tema: $('ia-tema').value,
                    prompt: $('ia-diretrizes').value,
                    ...(f3.ia.modo === 'periodo'
                        ? { dataInicio: $('ia-data-inicio').value, dataFim: $('ia-data-fim').value, aulasSemana: Number($('ia-aulas-semana').value) || 2 }
                        : { qtd: Number($('ia-qtd').value) || 4 })
                };
                const geradas = await gemini.gerarAulas(payload);
                f3.ia.resultado = geradas;
                $('ia-status').textContent = `${geradas.length} aula(s) geradas. Revise abaixo e clique em “Inserir aulas na fila”.`;
                const prev = $('ia-preview');
                prev.replaceChildren();
                geradas.forEach((a, i) => {
                    prev.append(el('div', { class: 'ia-preview-item' }, [
                        el('strong', { text: `${i + 1}. ${a.tema}` }),
                        el('p', { text: a.descricao })
                    ]));
                });
                prev.classList.remove('is-hidden');
                $('ia-inserir-btn').classList.remove('is-hidden');
            } catch (erro) {
                $('ia-status').textContent = erro.message || 'Falha ao gerar aulas.';
                mostrarToast(erro.message || 'Falha ao gerar aulas.', true);
            } finally {
                f3.ia.carregando = false;
                $('ia-gerar-btn').disabled = false;
            }
        });

        $('ia-inserir-btn').addEventListener('click', () => {
            if (!Array.isArray(f3.ia.resultado) || !f3.ia.resultado.length) return;
            const temPreenchidas = state.aulas.itens.some(i => i.tema.trim() || i.descricao.trim());
            if (temPreenchidas && !window.confirm('Substituir as aulas já digitadas nesta fila pelas aulas geradas pela IA?')) return;
            state.aulas.itens = f3.ia.resultado.map(item => ({ tema: item.tema, descricao: item.descricao }));
            f3.ia.resultado = null;
            $('aulas-ia-panel').classList.add('is-hidden');
            renderizarTudo();
            mostrarToast(`${state.aulas.itens.length} aula(s) inseridas na fila.`);
        });

        // ---- 5. Consulta completa do Diário local (offline) ----
        function renderizarDiario() {
            const dbBase = diarioBase();
            const turmas = domain.obterTurmas(dbBase);
            const selTurma = $('diario-turma');
            selTurma.replaceChildren();
            if (!turmas.length) {
                selTurma.append(el('option', { value: '', text: 'Sem turmas sincronizadas' }));
                $('diario-metrics').replaceChildren();
                $('diario-content').replaceChildren(el('div', { class: 'empty-box', text: 'Sincronize o Diário no computador para consultar alunos, aulas e boletins offline.' }));
                return;
            }
            for (const t of turmas) selTurma.append(el('option', { value: t.id, text: catModel.criarRotuloCompacto(t) }));
            if (!turmas.some(t => t.id === f3.diario.turmaId)) f3.diario.turmaId = turmas[0].id;
            selTurma.value = f3.diario.turmaId;

            const discs = domain.disciplinasDaTurma(dbBase, f3.diario.turmaId, queueModel);
            const selDisc = $('diario-disciplina');
            selDisc.replaceChildren(el('option', { value: '', text: 'Todas as disciplinas' }));
            for (const d of discs) selDisc.append(el('option', { value: d, text: d }));
            if (f3.diario.disciplina && !discs.includes(f3.diario.disciplina)) f3.diario.disciplina = discs[0] || '';
            selDisc.value = f3.diario.disciplina;
            $('diario-periodo').value = f3.diario.periodo;

            const resumo = domain.resumoDiarioTurma({
                turmaId: f3.diario.turmaId,
                disciplinaNome: f3.diario.disciplina,
                diarioBase: dbBase,
                blocoAulas: blocoAulas(),
                blocoAvalNotas: blocoAvalNotas(),
                queueModel
            });
            $('diario-metrics').replaceChildren(
                el('div', { class: 'metric-box' }, [el('span', { text: 'Estudantes' }), el('strong', { text: String(resumo.totalAlunos) })]),
                el('div', { class: 'metric-box' }, [el('span', { text: 'Aulas registradas' }), el('strong', { text: String(resumo.totalAulas) })]),
                el('div', { class: `metric-box ${resumo.aulasSemFrequencia ? 'is-warn' : ''}` }, [el('span', { text: 'Sem frequência' }), el('strong', { text: String(resumo.aulasSemFrequencia) })]),
                el('div', { class: 'metric-box' }, [el('span', { text: 'Avaliações / Notas' }), el('strong', { text: `${resumo.totalAvaliacoes} / ${resumo.totalNotas}` })])
            );

            document.querySelectorAll('[data-diario-tab]').forEach(btn => {
                btn.classList.toggle('is-active', btn.dataset.diarioTab === f3.diario.subaba);
            });

            const busca = domain.assinatura(f3.diario.busca);
            const content = $('diario-content');
            content.replaceChildren();

            if (f3.diario.subaba === 'aulas') {
                const aulas = domain.aulasDaTurmaDisciplina(blocoAulas(), f3.diario.turmaId, f3.diario.disciplina)
                    .filter(a => !busca || domain.assinatura(`${a.descricao} ${a.componente} ${a.data}`).includes(busca))
                    .sort((a, b) => `${b.data} ${b.hora || ''}`.localeCompare(`${a.data} ${a.hora || ''}`));
                if (!aulas.length) {
                    content.append(el('div', { class: 'empty-box', text: 'Nenhuma aula registrada encontrada para este filtro.' }));
                    return;
                }
                const lista = el('div', { class: 'diary-list' });
                for (const a of aulas.slice(0, 150)) {
                    const badgeFreq = a.frequenciaLancada === true
                        ? el('span', { class: 'badge badge-success', text: 'Frequência OK' })
                        : a.frequenciaLancada === false
                            ? el('span', { class: 'badge badge-warning', text: 'Sem frequência' })
                            : el('span', { class: 'badge badge-neutral', text: 'Frequência n/d' });
                    lista.append(el('div', { class: 'diary-item' }, [
                        el('div', {}, [
                            el('strong', { text: `${domain.formatarDataBr(a.data)}${a.hora ? ` (${a.hora})` : ''} · ${a.componente || ''}` }),
                            el('p', { class: 'muted-text', text: a.descricao || 'Sem descrição' })
                        ]),
                        badgeFreq
                    ]));
                }
                content.append(lista);
                return;
            }

            if (f3.diario.subaba === 'alunos') {
                const alunos = domain.alunosDaTurma(dbBase, f3.diario.turmaId, queueModel)
                    .filter(a => !busca || domain.assinatura(`${a.nome} ${a.matricula}`).includes(busca));
                if (!alunos.length) {
                    content.append(el('div', { class: 'empty-box', text: 'Nenhum estudante encontrado.' }));
                    return;
                }
                const grade = el('div', { class: 'student-grid' });
                alunos.forEach((a, i) => {
                    grade.append(el('div', { class: 'student-row' }, [
                        el('span', { class: 'student-num', text: String(i + 1) }),
                        el('div', { class: 'student-info' }, [
                            el('span', { class: 'student-name', text: a.nome }),
                            el('span', { class: 'student-mat', text: `Mat. ${a.matricula}${a.situacao ? ` · ${a.situacao}` : ''}` })
                        ])
                    ]));
                });
                content.append(grade);
                return;
            }

            if (!f3.diario.disciplina) {
                content.append(el('div', { class: 'empty-box', text: 'Escolha uma disciplina acima para consultar o boletim bimestral ou anual.' }));
                return;
            }

            const alunos = domain.alunosDaTurma(dbBase, f3.diario.turmaId, queueModel);

            if (f3.diario.subaba === 'bimestral') {
                const avaliacoes = domain.avaliacoesDaTurmaDisciplinaPeriodo(blocoAvalNotas(), f3.diario.turmaId, f3.diario.disciplina, f3.diario.periodo);
                const notas = domain.notasDaTurmaDisciplinaPeriodo(blocoAvalNotas(), f3.diario.turmaId, f3.diario.disciplina, f3.diario.periodo);
                if (!avaliacoes.length) {
                    content.append(el('div', { class: 'empty-box', text: `Nenhuma avaliação/nota sincronizada para ${f3.diario.disciplina} (${f3.diario.periodo}). Sincronize Avaliações e Notas no computador.` }));
                    return;
                }
                const rel = reportModel.calcularRelatorioBimestral({ avaliacoes, notas, alunos, periodo: f3.diario.periodo });
                const linhas = rel.linhas.filter(l => !busca || domain.assinatura(`${l.nome} ${l.matricula}`).includes(busca));
                content.append(el('p', { class: 'muted-text', text: rel.aviso }));
                const wrap = el('div', { class: 'table-wrap' });
                const headRow = el('tr', {}, [
                    el('th', { text: 'Estudante' }),
                    ...rel.pares.map(p => el('th', { text: `Av ${p.indice}` })),
                    el('th', { text: 'Média' })
                ]);
                const tbody = el('tbody');
                for (const l of linhas) {
                    const mediaTexto = l.media === null ? '—' : `${String(l.media).replace('.', ',')}${l.completo ? '' : '*'}`;
                    tbody.append(el('tr', {}, [
                        el('td', { text: l.nome }),
                        ...l.pares.map(p => el('td', {
                            class: p.pendente ? 'cell-pending' : (p.origem === 'RP' ? 'cell-rp' : ''),
                            text: p.pendente ? '—' : `${String(p.efetiva).replace('.', ',')}${p.origem === 'RP' ? ' (RP)' : ''}`
                        })),
                        el('td', { class: 'cell-bold', text: mediaTexto })
                    ]));
                }
                wrap.append(el('table', { class: 'diary-table' }, [el('thead', {}, [headRow]), tbody]));
                content.append(wrap);
                return;
            }

            // Boletim anual / Preview da Nota Final (fechados do RESUMO + em aberto + Av. final + Conselho).
            const turmaAtual = turmas.find(t => t.id === f3.diario.turmaId) || null;
            const periodos = reportModel.PERIODOS.map(periodo => ({
                periodo,
                avaliacoes: domain.avaliacoesDaTurmaDisciplinaPeriodo(blocoAvalNotas(), f3.diario.turmaId, f3.diario.disciplina, periodo),
                notas: domain.notasDaTurmaDisciplinaPeriodo(blocoAvalNotas(), f3.diario.turmaId, f3.diario.disciplina, periodo)
            }));
            const boletins = domain.boletinsDaTurmaDisciplina(blocoAvalNotas(), f3.diario.turmaId, f3.diario.disciplina);
            const etapasFinais = domain.etapasFinaisDaTurmaDisciplina(
                blocoAvalNotas(),
                f3.diario.etapasLocais,
                f3.diario.turmaId,
                f3.diario.disciplina
            );
            const filasNotasPorPeriodo = domain.localizarFilasNotasPorPeriodo(
                state.filas,
                turmaAtual?.rotulo || '',
                f3.diario.disciplina,
                reportModel
            );

            const anual = typeof reportModel.calcularPreviewNotaFinal === 'function'
                ? reportModel.calcularPreviewNotaFinal({
                    periodos,
                    boletins,
                    etapasFinais,
                    filasNotasPorPeriodo,
                    turmaRotulo: turmaAtual?.rotulo || '',
                    alunos,
                    usarMediasRegistradas: f3.diario.usarMediasRegistradas,
                    usarFilaNotasEmAberto: f3.diario.usarFilaNotasEmAberto
                })
                : reportModel.calcularRelatorioAnual({ periodos, alunos });

            const temImportadas = Boolean(anual.possuiMediasRegistradas);
            const dataImport = anual.ultimaImportacaoEm ? domain.formatarDataHoraBr(anual.ultimaImportacaoEm) : '';

            const btnAtualizar = el('button', {
                type: 'button',
                class: 'btn btn-primary btn-sm',
                text: temImportadas ? 'Atualizar média' : 'Importar / atualizar do PC',
                onclick: async () => {
                    if (!navigator.onLine) {
                        return mostrarToast('Sem internet no momento. Reconecte para puxar as médias registradas do computador.', true);
                    }
                    btnAtualizar.disabled = true;
                    btnAtualizar.textContent = 'Sincronizando…';
                    try {
                        const res = await sync.sincronizarAgora();
                        await recarregarDoBanco();
                        renderizarTudo();
                        if (res?.sucesso) {
                            const atualizados = domain.boletinsDaTurmaDisciplina(blocoAvalNotas(), f3.diario.turmaId, f3.diario.disciplina);
                            mostrarToast(atualizados.length
                                ? 'Médias registradas atualizadas a partir do computador.'
                                : 'Sincronizado! Importe o RESUMO no computador (Diário local → Anual) se ainda não importou esta turma.');
                        } else {
                            mostrarToast(res?.erro || 'Não foi possível sincronizar agora.', true);
                        }
                    } finally {
                        btnAtualizar.disabled = false;
                    }
                }
            });

            const btnExportCsv = el('button', {
                type: 'button',
                class: 'btn btn-secondary btn-sm',
                text: 'Exportar CSV',
                onclick: () => {
                    if (!anual.linhas?.length) return mostrarToast('Nenhum dado anual para exportar.', true);
                    const cab = ['Estudante', 'Matrícula', '1º Per', '2º Per', '3º Per', '4º Per', 'Média anual', 'Avaliação final', 'Conselho de classe', 'Nota Final', 'Situação'];
                    const esc = v => {
                        const s = String(v ?? '');
                        return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
                    };
                    const linhasCsv = anual.linhas.map(l => [
                        l.nome || '',
                        l.matricula || '',
                        ...l.periodos.map(p => p.media === null ? '' : reportModel.formatarNota(p.media)),
                        l.mediaAnual === null ? '' : reportModel.formatarNota(l.mediaAnual),
                        l.avaliacaoFinal === null ? '' : reportModel.formatarNota(l.avaliacaoFinal),
                        l.conselhoClasse === null ? '' : reportModel.formatarNota(l.conselhoClasse),
                        l.notaFinal === null ? '' : reportModel.formatarNota(l.notaFinal),
                        l.situacaoRotulo || ''
                    ]);
                    const csv = [cab, ...linhasCsv].map(r => r.map(esc).join(';')).join('\r\n');
                    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `nota-final-${String(f3.diario.turmaId || 'anual').replace(/[^A-Za-z0-9_-]+/g, '-')}.csv`;
                    a.click();
                    URL.revokeObjectURL(url);
                }
            });

            content.append(el('div', { class: `annual-banner${temImportadas ? '' : ' is-missing'}` }, [
                el('div', { class: 'annual-banner-text' }, [
                    el('strong', {
                        text: temImportadas
                            ? `Médias registradas do SIAEP (RESUMO de ${dataImport})`
                            : 'Médias registradas (RESUMO do SIAEP) ainda não recebidas'
                    }),
                    el('p', {
                        text: temImportadas
                            ? 'Bimestres fechados usam a média registrada do SIAEP e o bimestre em aberto usa as notas lançadas (Diário ou Fila de Notas).'
                            : 'Para usar as médias dos bimestres fechados do SIAEP, importe em Diário local → Anual no computador e toque em "Importar / atualizar do PC".'
                    })
                ]),
                el('div', { class: 'annual-banner-actions' }, [btnAtualizar, btnExportCsv])
            ]));

            const chkReg = el('input', { type: 'checkbox' });
            chkReg.checked = Boolean(f3.diario.usarMediasRegistradas);
            chkReg.addEventListener('change', ev => {
                f3.diario.usarMediasRegistradas = ev.target.checked;
                renderizarDiario();
            });
            const chkFila = el('input', { type: 'checkbox' });
            chkFila.checked = Boolean(f3.diario.usarFilaNotasEmAberto);
            chkFila.addEventListener('change', ev => {
                f3.diario.usarFilaNotasEmAberto = ev.target.checked;
                renderizarDiario();
            });
            content.append(el('div', { class: 'annual-options' }, [
                el('label', { class: 'check-inline' }, [chkReg, el('span', { text: 'Usar médias registradas do SIAEP (bimestres fechados)' })]),
                el('label', { class: 'check-inline' }, [chkFila, el('span', { text: 'Aproveitar Fila de Notas no bimestre em aberto' })])
            ]));

            const kpiBox = el('div', { class: 'annual-kpis' });
            const atualizarKpis = () => {
                kpiBox.replaceChildren();
                const r = { total: anual.linhas.length, aprovados: 0, af: 0, cc: 0, reprovados: 0, andamento: 0 };
                for (const item of anual.linhas) {
                    if (['APROVADO', 'APROVADO_AF', 'APROVADO_CC'].includes(item.situacao)) r.aprovados++;
                    else if (item.situacao === 'AVALIACAO_FINAL') r.af++;
                    else if (item.situacao === 'CONSELHO_CLASSE') r.cc++;
                    else if (item.situacao === 'REPROVADO') r.reprovados++;
                    else r.andamento++;
                }
                const itens = [
                    { t: 'Total', v: r.total, c: '' },
                    { t: 'Aprovados', v: r.aprovados, c: 'is-safe' },
                    { t: 'Av. final', v: r.af, c: r.af ? 'is-warning' : '' },
                    { t: 'Conselho', v: r.cc, c: r.cc ? 'is-warning' : '' },
                    { t: 'Reprovados', v: r.reprovados, c: r.reprovados ? 'is-danger' : '' },
                    { t: 'Em andamento', v: r.andamento, c: '' }
                ];
                itens.forEach(it => {
                    kpiBox.append(el('span', { class: `annual-kpi${it.c ? ` ${it.c}` : ''}` }, [
                        document.createTextNode(`${it.t}: `),
                        el('strong', { text: String(it.v) })
                    ]));
                });
            };
            atualizarKpis();
            content.append(kpiBox);

            const linhas = anual.linhas.filter(l => !busca || domain.assinatura(`${l.nome} ${l.matricula}`).includes(busca));
            if (!linhas.length) {
                content.append(el('div', { class: 'empty-box', text: `Nenhum estudante encontrado para ${f3.diario.disciplina}.` }));
                return;
            }

            content.append(el('p', { class: 'muted-text', text: anual.aviso }));

            const disciplinaIdAtual = `disciplina-${domain.assinatura(f3.diario.disciplina)}`;
            const salvarEtapaLocal = linha => {
                const chave = `${f3.diario.turmaId}|${disciplinaIdAtual}|${linha.matricula || linha.alunoId}`;
                f3.diario.etapasLocais[chave] = {
                    id: chave,
                    turmaId: f3.diario.turmaId,
                    disciplinaId: disciplinaIdAtual,
                    alunoId: linha.alunoId,
                    matricula: linha.matricula,
                    avaliacaoFinal: linha.avaliacaoFinal,
                    conselhoClasse: linha.conselhoClasse,
                    atualizadoEm: new Date().toISOString()
                };
                db.gravarKv(CHAVE_ETAPAS_FINAIS_LOCAL, f3.diario.etapasLocais).catch(() => {});
            };

            const rotuloOrigem = origem => {
                if (origem === 'REGISTRADA') return { texto: 'Fechado', classe: '' };
                if (origem === 'DIARIO_LOCAL') return { texto: 'Em aberto', classe: 'is-open' };
                if (origem === 'FILA_NOTAS') return { texto: 'Fila', classe: 'is-queue' };
                return { texto: '', classe: '' };
            };

            const wrap = el('div', { class: 'table-wrap' });
            const headRow = el('tr', {}, [
                el('th', { text: 'Estudante' }),
                el('th', { text: '1º Per.' }),
                el('th', { text: '2º Per.' }),
                el('th', { text: '3º Per.' }),
                el('th', { text: '4º Per.' }),
                el('th', { text: 'Média anual' }),
                el('th', { text: 'Av. final' }),
                el('th', { text: 'Conselho' }),
                el('th', { text: 'Nota Final' }),
                el('th', { text: 'Situação' })
            ]);
            const tbody = el('tbody');
            for (const l of linhas) {
                const mediaAnualTxt = l.mediaAnual !== null
                    ? `${reportModel.formatarNota(l.mediaAnual)}${l.possuiBimestreParcial ? ' *' : ''}`
                    : (l.mediaParcial !== null ? `${reportModel.formatarNota(l.mediaParcial)} *` : '—');

                const inputAf = el('input', {
                    type: 'text',
                    inputmode: 'decimal',
                    class: 'annual-input',
                    maxlength: '5',
                    placeholder: '—',
                    value: l.avaliacaoFinal === null ? '' : reportModel.formatarNota(l.avaliacaoFinal),
                    'aria-label': `Avaliação final de ${l.nome}`
                });
                const inputCc = el('input', {
                    type: 'text',
                    inputmode: 'decimal',
                    class: 'annual-input',
                    maxlength: '5',
                    placeholder: '—',
                    value: l.conselhoClasse === null ? '' : reportModel.formatarNota(l.conselhoClasse),
                    'aria-label': `Conselho de classe de ${l.nome}`
                });
                const pillFinal = el('span', { class: 'annual-final-pill' });
                const pillSit = el('span', { class: 'badge badge-neutral' });

                const sincronizarLinhaAnual = persistir => {
                    const pAf = reportModel.parseNotaValor(inputAf.value.trim());
                    const pCc = reportModel.parseNotaValor(inputCc.value.trim());
                    inputAf.classList.toggle('is-invalid', !pAf.valida);
                    inputCc.classList.toggle('is-invalid', !pCc.valida);
                    const calc = reportModel.calcularEtapasFinaisAluno({
                        mediaAnual: l.mediaAnual,
                        avaliacaoFinal: pAf.valida ? pAf.numero : null,
                        conselhoClasse: pCc.valida ? pCc.numero : null
                    });
                    l.avaliacaoFinal = pAf.valida ? pAf.numero : null;
                    l.conselhoClasse = pCc.valida ? pCc.numero : null;
                    l.notaFinal = calc.notaFinal;
                    l.situacao = calc.situacao;
                    l.situacaoRotulo = calc.situacaoRotulo;
                    l.situacaoNivel = calc.situacaoNivel;
                    inputAf.disabled = !calc.elegivelAvaliacaoFinal;
                    inputCc.disabled = !calc.elegivelConselhoClasse;
                    pillFinal.className = `annual-final-pill${calc.situacaoNivel !== 'neutral' ? ` is-${calc.situacaoNivel}` : ''}`;
                    pillFinal.textContent = calc.notaFinal === null ? '—' : reportModel.formatarNota(calc.notaFinal);
                    const badgeClass = calc.situacaoNivel === 'safe' ? 'badge-success'
                        : calc.situacaoNivel === 'warning' ? 'badge-warning'
                            : calc.situacaoNivel === 'danger' ? 'badge-danger' : 'badge-neutral';
                    pillSit.className = `badge ${badgeClass}`;
                    pillSit.textContent = calc.situacaoRotulo;
                    if (persistir && pAf.valida && pCc.valida) {
                        atualizarKpis();
                        salvarEtapaLocal(l);
                    }
                };
                inputAf.addEventListener('input', () => sincronizarLinhaAnual(true));
                inputCc.addEventListener('input', () => sincronizarLinhaAnual(true));
                sincronizarLinhaAnual(false);

                tbody.append(el('tr', {}, [
                    el('td', {}, [
                        el('strong', { text: l.nome }),
                        l.situacaoAluno ? el('span', { class: 'annual-source-tag', text: l.situacaoAluno }) : null
                    ]),
                    ...l.periodos.map(p => {
                        const tag = rotuloOrigem(p.origem);
                        const cls = p.media === null ? 'cell-pending' : (p.media < 6 ? 'cell-low' : '');
                        return el('td', { class: cls }, [
                            el('span', { text: p.media === null ? '—' : `${reportModel.formatarNota(p.media)}${p.completa ? '' : ' *'}` }),
                            tag.texto ? el('span', { class: `annual-source-tag${tag.classe ? ` ${tag.classe}` : ''}`, text: tag.texto }) : null
                        ]);
                    }),
                    el('td', { class: `cell-bold${l.mediaAnual !== null && l.mediaAnual < 6 ? ' cell-low' : ''}` }, [
                        el('span', { text: mediaAnualTxt }),
                        l.mediaAnual === null && l.periodosComNota > 0
                            ? el('span', { class: 'annual-source-tag', text: `${l.periodosComNota}/4 bim.` })
                            : (l.possuiBimestreAberto ? el('span', { class: 'annual-source-tag is-open', text: 'Preview' }) : null)
                    ]),
                    el('td', {}, [inputAf]),
                    el('td', {}, [inputCc]),
                    el('td', {}, [pillFinal]),
                    el('td', {}, [pillSit])
                ]));
            }
            wrap.append(el('table', { class: 'diary-table' }, [el('thead', {}, [headRow]), tbody]));
            content.append(wrap);
        }

        $('diario-turma').addEventListener('change', ev => {
            f3.diario.turmaId = ev.target.value;
            const discs = domain.disciplinasDaTurma(diarioBase(), f3.diario.turmaId, queueModel);
            if (f3.diario.disciplina && !discs.includes(f3.diario.disciplina)) f3.diario.disciplina = discs[0] || '';
            renderizarDiario();
        });
        $('diario-disciplina').addEventListener('change', ev => { f3.diario.disciplina = ev.target.value; renderizarDiario(); });
        $('diario-periodo').addEventListener('change', ev => {
            const valor = ev.target.value;
            f3.diario.periodo = valor;
            if (valor === 'ANUAL') {
                f3.diario.subaba = 'anual';
            } else {
                f3.diario.periodoBimestral = valor;
                if (f3.diario.subaba === 'anual') f3.diario.subaba = 'bimestral';
            }
            renderizarDiario();
        });
        $('diario-search').addEventListener('input', ev => { f3.diario.busca = ev.target.value; renderizarDiario(); });
        document.querySelectorAll('[data-diario-tab]').forEach(btn => {
            btn.addEventListener('click', () => {
                const tab = btn.dataset.diarioTab;
                f3.diario.subaba = tab;
                if (tab === 'anual') {
                    if (f3.diario.periodo !== 'ANUAL') f3.diario.periodoBimestral = f3.diario.periodo;
                    f3.diario.periodo = 'ANUAL';
                } else if (f3.diario.periodo === 'ANUAL') {
                    f3.diario.periodo = f3.diario.periodoBimestral || '4º PERIODO';
                }
                renderizarDiario();
            });
        });

        return {
            carregarChaveIa,
            sincronizarPadroesComDiario,
            renderizarAvaliacoesOuNotas: () => selecionarSubaba(f3.subabaAval),
            renderizarDiario,
            abrirAvaliacoesParaEdicao,
            abrirNotasParaEdicao,
            atualizarUiChaveIa
        };
    }

    global.PraxisTabletFase3 = Object.freeze({ iniciarFase3, CHAVE_IA_LOCAL });
})(globalThis);
