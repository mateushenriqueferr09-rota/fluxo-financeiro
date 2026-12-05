# Fluxo — entregas

## Dashboard e navegação
- [x] Painel responsivo com saldo, totais a pagar e receber, valores pagos e recebidos, pendências, vencimentos e visualizações de entradas e saídas.
- [x] Menu lateral no computador e navegação adaptada para celular, com feedback visual e animações leves.
- [x] Indicadores e gráficos recalculados a partir dos lançamentos da conta atual.
- [x] Resumo ampliado com saldo atual, saldo previsto, total a receber, total a pagar, total de dívidas, pagamentos pendentes, vencidos e próximos compromissos.
- [x] Seção “Atenção financeira” com próximos vencimentos, itens vencidos e indicação de dias restantes ou atrasados, usando estados visuais distintos.
- [x] Saldo atual preserva valores negativos e saldo previsto considera somente receitas a receber e despesas pendentes, sem duplicar valores já realizados.
- [x] Seção “Gastos por mês” com cartões do mês atual e dos dois próximos meses, total de despesas, barra de progresso e valor pendente abaixo.

## Lançamentos financeiros
- [x] Cadastro, edição, exclusão e mudança de status para contas a pagar e a receber.
- [x] Identificação automática de pendentes, pagos, recebidos, vencidos e atrasados conforme status e datas.
- [x] Filtros e pesquisa por situação, tipo, nome ou descrição.
- [x] Valores em formato brasileiro, validação de valor positivo e proteção de texto exibido.
- [x] Recorrências semanais, mensais e anuais com quantidade de ocorrências ou data final, geração futura automática e índice único para impedir duplicação.
- [x] Cancelamento de recorrência mantém lançamentos já gerados e impede novas ocorrências.
- [x] Edição do lançamento raiz atualiza descrição, valor e classificação das próximas ocorrências pendentes, sem alterar ocorrências já concluídas.

## Relatórios
- [x] Resumo mensal com receitas, despesas, resultado e comparação entre meses, com exportação direta em PDF.

## Persistência e contas
- [x] Cadastro e login com senha, sessão persistente e avatar do usuário.
- [x] Dados financeiros e indicadores recalculados no servidor a partir da conta autenticada.
- [x] Isolamento dos lançamentos entre contas por `user_id`, preservando os dados existentes.

## Banco de dados
- [x] Banco MySQL gerenciado habilitado no projeto.
- [x] Contas, autenticação, sessões e lançamentos persistidos no servidor com isolamento por usuário.
- [x] Migração compatível dos dados locais existentes para o banco no primeiro login.

## Detalhes e tendências
- [x] Cartões “A receber” e “A pagar” clicáveis, com abertura de uma página detalhada mantendo o isolamento da conta autenticada.
- [x] Página detalhada com valor em aberto, quantidade de pendências, seleção de ano, estado vazio e gráfico de linha mensal calculado a partir dos lançamentos reais do banco.

## Validação da atualização financeira
- [x] API validada com recorrência mensal de três ocorrências: geração correta, segunda consulta sem duplicação, cancelamento e preservação dos lançamentos gerados.
- [x] Preview validado em desktop e mobile, incluindo cadastro, dashboard, formulário de recorrência, saldo previsto negativo, cards financeiros e alertas.
- [x] Cartão mensal validado com despesa pendente real de teste, exibindo total e pendência no mês correto.
- [x] Arquivos temporários de QA removidos do banco após os testes; artefatos de vídeo permanecem fora do commit.
